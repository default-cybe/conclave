import ConclaveKit
import Foundation
import Testing
@testable import Conclave

// The app's wiring of live sync (HubModel, ChatModel) against a scripted hub: eviction while an edit
// waits, a failed reload stays owed, overlapping Inbox reads, the first hello and a resync.

/// A hub behind URLProtocol, one host per test. `reply` gets the method, the path and how many times
/// that path was asked before, and answers a status, a body and a delay in seconds.
private final class StubHub: @unchecked Sendable {
    typealias Reply = (status: Int, body: String, delay: Double)
    let base: String
    private let lock = NSLock()
    private var counts: [String: Int] = [:]
    private let reply: @Sendable (String, String, Int) -> Reply

    init(_ reply: @escaping @Sendable (String, String, Int) -> Reply) {
        self.reply = reply
        base = "http://app-\(UUID().uuidString.prefix(8).lowercased()).test"
        StubHub.registry.withLock { StubHub.hubs[URL(string: base)!.host!] = self }
    }

    func calls(_ path: String) -> Int { lock.withLock { counts[path] ?? 0 } }

    func client() -> ConclaveClient {
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [StubProtocol.self]
        return ConclaveClient(baseURL: base, token: "t", session: URLSession(configuration: c))
    }

    fileprivate func answer(_ method: String, _ path: String) -> Reply {
        let n = lock.withLock { () -> Int in
            let n = counts[path] ?? 0
            counts[path] = n + 1
            return n
        }
        return reply(method, path, n)
    }

    nonisolated(unsafe) fileprivate static var hubs: [String: StubHub] = [:]
    fileprivate static let registry = NSLock()
}

private final class StubProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let url = request.url!
        guard let hub = StubHub.registry.withLock({ StubHub.hubs[url.host ?? ""] }) else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
            return
        }
        let r = hub.answer(request.httpMethod ?? "GET", url.path)
        DispatchQueue.global().asyncAfter(deadline: .now() + r.delay) { [self] in
            let res = HTTPURLResponse(url: url, statusCode: r.status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            client?.urlProtocol(self, didReceive: res, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(r.body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
    }

    override func stopLoading() {}
}

/// One socket that plays `frames`, then stays open.
private struct FramesTransport: LiveTransport {
    let frames: [String]

    func connect(_ request: URLRequest) async throws -> any LiveConnection { Conn(frames: frames) }

    final class Conn: LiveConnection, @unchecked Sendable {
        private let lock = NSLock()
        private var frames: [String]
        init(frames: [String]) { self.frames = frames }
        func send(_ text: String) async throws {}
        func receive() async throws -> String {
            try await Task.sleep(for: .milliseconds(5))
            if let f = lock.withLock({ frames.isEmpty ? nil : frames.removeFirst() }) { return f }
            try await Task.sleep(for: .seconds(3600))
            throw URLError(.networkConnectionLost)
        }
        func close() {}
    }
}

@MainActor
struct SyncTests {
    /// Waits up to 5 s for `done`.
    private func until(_ done: () -> Bool) async {
        for _ in 0..<250 where !done() { try? await Task.sleep(for: .milliseconds(20)) }
    }

    @Test func aChatWaitingOnAnEditIsNotLetGo() async {
        // the hub takes the queued message off slowly
        let hub = StubHub { method, _, _ in method == "DELETE" ? (200, "{}", 0.4) : (200, "[]", 0) }
        let model = HubModel(client: hub.client(), transport: FramesTransport(frames: []))
        let chat = model.chat("a")
        let edit = Task { await chat.unqueue(QueuedMessage(id: "q1", text: "my words"), edit: true) }
        await until { hub.calls("/api/sessions/a/queue/q1") == 1 }
        #expect(!chat.clean)
        // enough other chats opened meanwhile to let clean ones go
        for i in 0..<(LiveSync.keepClean + 4) { _ = model.chat("c\(i)") }
        await edit.value
        #expect(chat.draft == "my words")
        #expect(model.chat("a") === chat)
    }

    @Test func aBtwAnswerKeepsItsChat() {
        let model = HubModel(client: StubHub { _, _, _ in (200, "[]", 0) }.client(), transport: FramesTransport(frames: []))
        let chat = model.chat("a")
        chat.btws.append(BtwCard(question: "why?", answer: "because"))
        for i in 0..<(LiveSync.keepClean + 4) { _ = model.chat("c\(i)") }
        #expect(model.chat("a") === chat)
        chat.btws.removeAll()
        for i in 0..<(LiveSync.keepClean + 4) { _ = model.chat("d\(i)") }
        #expect(model.chat("a") !== chat)
    }

    @Test func aReloadThatFailedStaysOwed() async {
        let hub = StubHub { _, path, _ in path.hasSuffix("/messages") ? (500, #"{"error":"down"}"#, 0) : (200, "[]", 0) }
        let chat = ChatModel(sessionId: "s1", client: hub.client())
        await chat.reload()
        // the next open reads everything again, not only the tail
        #expect(chat.owed == .reload)
    }

    @Test func aLateInboxReadDoesNotHideANewerAsk() async {
        // the first read left before the ask came and answers last
        let hub = StubHub { _, path, n in
            guard path == "/api/approvals" else { return (200, "[]", 0) }
            return n == 0 ? (200, "[]", 0.4) : (200, #"[{"id":"a2","sessionId":"s1"}]"#, 0)
        }
        let model = HubModel(client: hub.client(), transport: FramesTransport(frames: []))
        let first = Task { await model.loadAsks() }
        await until { hub.calls("/api/approvals") == 1 }
        model.apply(.approvalRequested(ApprovalRequest(id: "a2", sessionId: "s1")))
        await first.value
        #expect(model.approvals.map(\.id) == ["a2"])
    }

    @Test func theFirstHelloReadsTheInboxAgain() async {
        // an ask that came between the launch's read and the socket's hello
        let hub = StubHub { _, path, n in
            path == "/api/approvals" && n > 0 ? (200, #"[{"id":"a1","sessionId":"s1"}]"#, 0) : (200, "[]", 0)
        }
        let model = HubModel(client: hub.client(), transport: FramesTransport(frames: [#"{"type":"hello","seq":5}"#]))
        model.start()
        await until { !model.approvals.isEmpty }
        model.stop()
        #expect(model.approvals.map(\.id) == ["a1"])
    }

    @Test func aResyncReadsTheActivityListsAgain() async {
        let hub = StubHub { _, _, _ in (200, "[]", 0) }
        let model = HubModel(client: hub.client(), transport: FramesTransport(frames: [#"{"type":"hello","seq":5}"#, #"{"type":"resync","seq":5}"#]))
        model.start()
        await until { model.syncTick > 0 }
        model.stop()
        #expect(model.syncTick == 1)
    }
}
