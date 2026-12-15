import ConclaveKit
import SwiftUI
import UIKit
import WebKit

/// An html or svg code block, previewed (web conversation/Preview.tsx): Preview or Code, Allow scripts
/// (off by default), Copy and Download. The page runs in a WebKit view with its own throwaway store,
/// a CSP that blocks the network, and no navigation away from it.
struct PreviewSheet: View {
    let code: String
    let lang: String
    @State private var view = "preview"
    @State private var scripts = "off"
    @State private var copied = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                HStack(spacing: 12) {
                    Segmented(options: [("preview", "Preview"), ("code", "Code")], selection: $view).fixedSize()
                    Spacer(minLength: 0)
                    Text("Allow scripts").font(.sans(13)).foregroundStyle(Tone.fg3)
                    Segmented(options: [("on", "On"), ("off", "Off")], selection: $scripts).fixedSize()
                        .accessibilityIdentifier("preview-scripts")
                }
                .padding(.horizontal, 16).padding(.vertical, 10)
                Rectangle().fill(Tone.rule).frame(height: 1)
                if view == "preview" {
                    SandboxPage(html: CodePreview.document(code, lang: lang, scripts: scripts == "on"), scripts: scripts == "on")
                        .id(scripts)
                        .background(Color.white)
                } else {
                    ScrollView([.vertical, .horizontal]) {
                        Text(code).font(.mono(13)).lineSpacing(4).foregroundStyle(Tone.fg).textSelection(.enabled)
                            .fixedSize().padding(16)
                    }
                    .background(Tone.sunk)
                }
            }
            .background(Tone.bg.ignoresSafeArea())
            .navigationTitle(lang == "svg" ? "SVG preview" : "HTML preview").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                ToolbarItemGroup(placement: .primaryAction) {
                    Button(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc") {
                        UIPasteboard.general.string = code
                        copied = true
                    }
                    if let file = MediaBytes.file(Data(code.utf8), name: "preview.\(lang)", mediaType: lang == "svg" ? "image/svg+xml" : "text/html") {
                        ShareLink(item: file) { Label("Download", systemImage: "square.and.arrow.down") }
                    }
                }
            }
        }
    }
}

/// The page itself. Built again when scripts change (the setting is fixed per web view).
/// A diagram in a reply shows in one too, scripts off (DiagramView).
struct SandboxPage: UIViewRepresentable {
    let html: String
    let scripts: Bool

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = scripts
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        web.isOpaque = false
        web.accessibilityIdentifier = "preview-page"
        // the CSP at the top of the page blocks every load from the network (default-src 'none')
        web.loadHTMLString(html, baseURL: nil)
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate {
        private var loaded = false
        /// The first load is the page; nothing may navigate it away after that (links, forms, location).
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            let first = !loaded
            loaded = true
            return first ? .allow : .cancel
        }
    }
}
