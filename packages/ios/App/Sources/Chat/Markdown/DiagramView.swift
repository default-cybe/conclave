import ConclaveKit
import SwiftUI
import UIKit
import WebKit

/// A closed ```mermaid or ```svg fence drawn as a picture (web conversation/Diagram.tsx): as wide as
/// the reply, never larger than drawn; a tap opens it full screen. Under it, Code shows the source as
/// the code block, and Copy. A mermaid block that does not draw stays code with one quiet line.
struct DiagramView: View {
    let kind: Diagrams.Kind
    let language: String?
    let text: String
    @Environment(\.colorScheme) private var scheme
    @State private var svg: String?
    @State private var failed = false
    @State private var showCode = false
    @State private var full = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if failed {
                CodeBlockView(language: language, text: text)
                Text("Could not draw this diagram").font(.sans(12.5)).foregroundStyle(Tone.fg3)
            } else {
                if showCode {
                    CodeBlockView(language: language, text: text)
                } else if let svg {
                    picture(svg)
                } else {
                    RoundedRectangle(cornerRadius: Radius.r2).fill(Tone.sunk).frame(height: 120)
                        .overlay { ProgressView() }
                        .accessibilityLabel("Drawing the diagram")
                }
                HStack(spacing: 0) {
                    Button(showCode ? "Diagram" : "Code") { showCode.toggle() }
                        .font(.sans(12.5, .medium)).foregroundStyle(Tone.fg2).buttonStyle(.plain)
                        .frame(minHeight: 32).padding(.horizontal, 6)
                        .accessibilityIdentifier("diagram-code")
                    CopyCodeButton(text: text)
                }
            }
        }
        // drawn again in the other theme's colors when the appearance changes
        .task(id: [text, scheme == .dark ? "dark" : "light"]) { await draw() }
    }

    private func picture(_ svg: String) -> some View {
        let size = Diagrams.size(svg)
        return Button { full = true } label: {
            // the page never takes a touch: the button opens it full screen, the chat scrolls over it
            Color.clear
                .aspectRatio(size.map { CGFloat($0.width / $0.height) } ?? 1.6, contentMode: .fit)
                .frame(maxWidth: size.map { CGFloat($0.width) } ?? .infinity)
                .overlay { SandboxPage(html: Diagrams.imageDocument(svg), scripts: false).id(svg).allowsHitTesting(false) }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityLabel("Diagram, opens full screen")
        .accessibilityIdentifier("diagram")
        .fullScreenCover(isPresented: $full) { DiagramFull(svg: svg) }
    }

    private func draw() async {
        switch kind {
        case .svg: svg = text
        case .mermaid:
            let out = await MermaidRenderer.shared.render(text, dark: scheme == .dark)
            svg = out
            failed = out == nil
        }
    }
}

/// A diagram full screen, pinch to zoom, in the same inert page as in the reply.
private struct DiagramFull: View {
    let svg: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            SandboxPage(html: Diagrams.imageDocument(svg), scripts: false)
                .padding(16)
                .background(Tone.bg.ignoresSafeArea())
                .navigationTitle("Diagram").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
        }
    }
}

/// Mermaid source to SVG (web overlay/mermaid.ts) in one offscreen WebKit view that is never shown
/// and takes no input: the only view in the app with scripts on, running only the bundled mermaid.
/// Its page has a CSP that blocks the network, a throwaway store and no navigation after the first
/// load. One diagram at a time, cached by source and theme; 8 s without an answer is a failure.
@MainActor
final class MermaidRenderer: NSObject, WKNavigationDelegate {
    static let shared = MermaidRenderer()

    private struct Key: Hashable {
        let source: String
        let dark: Bool
    }

    /// nil for a diagram that did not draw, so it is not tried again
    private var done: [Key: String?] = [:]
    private var last: Task<String?, Never>?
    private var web: WKWebView?
    private var loaded = false
    private var navigated = false
    private var ready: CheckedContinuation<Void, Never>?
    private var count = 0
    /// set when the last draw failed for the page's sake (timeout, load failure, crash), not the source's: it is not cached
    private var transient = false

    private static let page = #"<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data:; font-src data:"><meta charset="utf-8"></head><body></body></html>"#

    // htmlLabels off: labels are SVG text, never HTML in a foreignObject;
    // secure: an %%{init}%% line in the fence cannot turn these back (as the web's lib/diagram.ts)
    private static let script = """
    mermaid.initialize({startOnLoad: false, securityLevel: 'strict', htmlLabels: false, flowchart: {htmlLabels: false},
      suppressErrorRendering: true, theme: dark ? 'dark' : 'neutral', fontFamily: '-apple-system, system-ui, Helvetica, Arial, sans-serif',
      secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'htmlLabels', 'flowchart', 'themeCSS', 'fontFamily']});
    const { svg } = await mermaid.render(id, src);
    return svg;
    """

    func render(_ source: String, dark: Bool) async -> String? {
        let key = Key(source: source, dark: dark)
        if let hit = done[key] { return hit }
        let prev = last
        let job = Task { () -> String? in
            _ = await prev?.value
            if let hit = self.done[key] { return hit }
            self.transient = false
            let svg = await self.draw(source, dark: dark)
            if self.done.count > 64 { self.done.removeAll() }
            if !self.transient { self.done[key] = .some(svg) }
            return svg
        }
        last = job
        return await job.value
    }

    private func draw(_ source: String, dark: Bool) async -> String? {
        // the first load (5 MB of script) is not timed: only a render can hang
        guard let web = await loadedPage() else { return nil }
        count += 1
        let id = "cv-mermaid-\(count)"
        let once = Once()
        let svg = await withCheckedContinuation { (c: CheckedContinuation<String?, Never>) in
            once.c = c
            Task { @MainActor in
                once.finish(try? await web.callAsyncJavaScript(Self.script, arguments: ["src": source, "dark": dark, "id": id], in: nil, contentWorld: .page) as? String)
            }
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(8))
                // stuck: the next diagram gets a fresh page
                if once.finish(nil) { self.reset() }
            }
        }
        guard let svg, Diagrams.safe(svg) else { return nil }
        return svg
    }

    /// The page with mermaid in it, loaded once; nil when the bundle has no mermaid or the load failed.
    private func loadedPage() async -> WKWebView? {
        if let web, loaded { return web }
        guard let url = Bundle.main.url(forResource: "mermaid.min", withExtension: "js") else { return nil }
        // 5 MB: read off the main thread
        guard let js = await Task.detached(operation: { try? String(contentsOf: url, encoding: .utf8) }).value else { return nil }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        // inline, from the app bundle: the page has no base URL and reads no file
        config.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 1024, height: 768), configuration: config)
        web.navigationDelegate = self
        // in a window, off its edge: WebKit throttles a view that is in none. It takes no touch and VoiceOver skips it.
        web.isUserInteractionEnabled = false
        web.accessibilityElementsHidden = true
        web.frame.origin.x = -20_000
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.windows.first }.first?.addSubview(web)
        self.web = web
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            ready = c
            web.loadHTMLString(Self.page, baseURL: nil)
        }
        guard loaded else {
            // a failed load is not kept: the next diagram tries a fresh page
            reset()
            return nil
        }
        return web
    }

    /// Drops the page; the next draw loads a new one.
    private func reset() {
        transient = true
        web?.navigationDelegate = nil
        web?.stopLoading()
        web?.removeFromSuperview()
        web = nil
        loaded = false
        navigated = false
        ready?.resume()
        ready = nil
    }

    private func finishLoad(_ ok: Bool) {
        loaded = ok
        ready?.resume()
        ready = nil
    }

    /// The first load is the page; nothing may navigate it after that.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        let first = !navigated
        navigated = true
        return first ? .allow : .cancel
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finishLoad(true) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finishLoad(false) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finishLoad(false) }
    /// WebKit's page process died (memory pressure): a draw waiting on it gets its timeout, the next one a fresh page.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { if webView === web { reset() } }

    /// Resumes once: the render or the timeout, whichever comes first.
    @MainActor private final class Once {
        var c: CheckedContinuation<String?, Never>?
        /// true for the call that resumed it
        @discardableResult func finish(_ s: String?) -> Bool {
            guard let c else { return false }
            c.resume(returning: s)
            self.c = nil
            return true
        }
    }
}
