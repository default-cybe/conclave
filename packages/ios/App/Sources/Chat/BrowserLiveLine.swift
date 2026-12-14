import ConclaveKit
import SwiftUI
import UIKit

/// "Browser, working on example.com" above the composer while a browser call runs or the session's
/// tab is open on the hub (web BrowserLive). Watch opens the page live; Take over hands it to you.
/// `live` is read by ChatView (`poll`): a hidden line has no view to run a task on.
struct BrowserLiveLine: View {
    let sessionId: String
    let transcript: Transcript
    let client: ConclaveClient
    @Binding var live: BrowserLive?
    @State private var open = false
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let compact = Metrics(sizeClass).compact
        let calls = LiveBrowser.calls(transcript.messages, running: transcript.runningTools)
        let tint = live?.held == true ? Tone.warn : calls.running ? Tone.signal : Tone.fg3
        if LiveBrowser.show(used: calls.used, running: calls.running, live: live) || open {
                Button { open = true } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "globe").font(.system(size: compact ? 13 : 11.5)).foregroundStyle(tint)
                        Text(LiveBrowser.words(live, running: calls.running)).lineLimit(1)
                            .foregroundStyle(live?.held == true ? Tone.warn : Tone.fg2)
                        Text("Watch").foregroundStyle(Tone.fg3)
                    }
                    .font(.sans(compact ? 14 : 12.5))
                    .padding(.horizontal, compact ? 14 : 10)
                    .frame(height: compact ? 36 : 28)
                    .background(Capsule().fill(Tone.raise))
                    .overlay(Capsule().stroke(Tone.rule2, lineWidth: 1))
                }
                .buttonStyle(.plain)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("browser-live")
                .sheet(isPresented: $open, onDismiss: close) {
                    BrowserLiveSheet(sessionId: sessionId, client: client, live: $live)
                }
                #if DEBUG
                .task { if ProcessInfo.processInfo.arguments.contains("-openBrowser") { try? await Task.sleep(for: .seconds(1)); open = true } }
                #endif
        }
    }

    /// The hub is asked every 3 s, once the session has used the browser.
    static func poll(_ client: ConclaveClient, _ sessionId: String, used: Bool, into live: Binding<BrowserLive?>) async {
        guard used else { return }
        while !Task.isCancelled {
            if let l = try? await client.browserLive(sessionId) { live.wrappedValue = l }
            try? await Task.sleep(for: .seconds(3))
        }
    }

    /// Closing the view stops the frames and gives a held browser back.
    private func close() {
        if live?.held == true { live?.held = false }
        Task { try? await client.closeBrowserLive(sessionId) }
    }
}

/// The page, live (web LiveDialog and RemotePage): a frame about twice a second. Held, a tap clicks
/// the page, a swipe scrolls it, and the address, text box and keys go to it.
private struct BrowserLiveSheet: View {
    let sessionId: String
    let client: ConclaveClient
    @Binding var live: BrowserLive?
    @State private var frame: BrowserFrame?
    @State private var picture: UIImage?
    @State private var problem: String?
    @State private var text = ""
    @State private var address = ""
    @State private var busy = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let held = live?.held == true
        let compact = Metrics(sizeClass).compact
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Text(held ? "The assistant waits until you give it back." : "Live. Take over to click and type yourself; the assistant waits meanwhile.")
                        .font(.sans(compact ? 15 : 13.5)).foregroundStyle(Tone.fg2)
                    if held { addressRow(compact) }
                    page
                    if held { typeRow(compact) }
                    Text(problem ?? (held ? "Tap the page to click, swipe to scroll, or type in the box and press Send. Give back when you are done." : "Watching. The picture follows the page about twice a second."))
                        .font(.sans(compact ? 13 : 12)).foregroundStyle(problem == nil ? Tone.fg3 : Tone.fault)
                }
                .padding(compact ? 16 : 20)
            }
            .background(Tone.bg.ignoresSafeArea())
            .navigationTitle(held ? "You have the browser" : "The assistant\u{2019}s browser").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(held ? "Give back" : "Take over") { Task { await control(!held) } }
                        .disabled(busy || (!held && live?.open == false))
                        .accessibilityIdentifier("browser-control")
                }
            }
        }
        .presentationDetents([.large])
        .task(id: sessionId) { await poll() }
        .onChange(of: frame?.url) { _, u in if let u { address = u } }
    }

    @ViewBuilder private var page: some View {
        if let picture, let frame {
            Image(uiImage: picture).resizable().aspectRatio(CGFloat(frame.width / max(frame.height, 1)), contentMode: .fit)
                .overlay { GeometryReader { g in Color.clear.contentShape(Rectangle()).gesture(touch(g.size, frame)) } }
                .clipShape(RoundedRectangle(cornerRadius: Radius.r2))
                .overlay(RoundedRectangle(cornerRadius: Radius.r2).stroke(Tone.rule2, lineWidth: 1))
                .accessibilityLabel(live?.held == true ? "The page on the hub. Tap to click." : "The page on the hub, live")
        } else {
            Text("Opening the page").font(.sans(13)).foregroundStyle(Tone.fg3)
                .frame(maxWidth: .infinity, minHeight: 220)
                .background(RoundedRectangle(cornerRadius: Radius.r2).fill(Tone.sunk))
        }
    }

    /// A short touch clicks where it lands; a longer drag scrolls the page.
    private func touch(_ box: CGSize, _ frame: BrowserFrame) -> some Gesture {
        DragGesture(minimumDistance: 0).onEnded { v in
            guard live?.held == true else { return }
            let t = v.translation
            if abs(t.width) < 8, abs(t.height) < 8 {
                send(LiveBrowser.click(x: v.location.x, y: v.location.y, box: (Double(box.width), Double(box.height)), frame: frame))
            } else if let s = LiveBrowser.scroll(dy: -t.height, boxHeight: box.height, frame: frame) {
                send(s)
            }
        }
    }

    private func addressRow(_ compact: Bool) -> some View {
        HStack(spacing: 8) {
            TextField("Address", text: $address).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                .keyboardType(.URL).submitLabel(.go).onSubmit { send(LiveBrowser.navigate(address)) }
                .padding(.horizontal, 10).frame(height: compact ? 44 : 32)
                .background(RoundedRectangle(cornerRadius: Radius.r2).fill(Tone.sunk))
            Button("Go") { send(LiveBrowser.navigate(address)) }.buttonStyle(CVButton(look: .outline, height: compact ? 44 : 32))
        }
    }

    private func typeRow(_ compact: Bool) -> some View {
        let h: CGFloat = compact ? 44 : 32
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                TextField("Type here, then Send", text: $text).font(.sans(14)).autocorrectionDisabled()
                    .submitLabel(.send).onSubmit(typeText)
                    .padding(.horizontal, 10).frame(height: h)
                    .background(RoundedRectangle(cornerRadius: Radius.r2).fill(Tone.sunk))
                Button("Send", action: typeText).buttonStyle(CVButton(look: .solid, height: h)).disabled(text.isEmpty)
            }
            HStack(spacing: 8) {
                ForEach([("Enter", "Enter"), ("Tab", "Tab"), ("Delete", "Backspace")], id: \.0) { k in
                    Button(k.0) { send(LiveBrowser.press(k.1)) }.buttonStyle(CVButton(look: .quiet, height: h))
                }
            }
        }
    }

    private func typeText() {
        guard !text.isEmpty else { return }
        send(LiveBrowser.type(text))
        text = ""
    }

    private func send(_ events: [JSONValue]) {
        guard live?.held == true else { return }
        Task {
            do { try await client.browserLiveInput(sessionId, events) } catch { problem = error.localizedDescription }
        }
    }

    private func control(_ take: Bool) async {
        busy = true
        do { live = try await client.browserControl(sessionId, take: take); problem = nil } catch { problem = error.localizedDescription }
        busy = false
    }

    private func poll() async {
        var seq = 0
        while !Task.isCancelled {
            do {
                if let f = try await client.browserLiveFrame(sessionId, after: seq) {
                    seq = f.seq
                    frame = f
                    picture = Data(base64Encoded: f.data).flatMap(UIImage.init(data:))
                    problem = nil
                }
            } catch {
                if Task.isCancelled { return }
                problem = error.localizedDescription
            }
            try? await Task.sleep(for: .milliseconds(450))
        }
    }
}
