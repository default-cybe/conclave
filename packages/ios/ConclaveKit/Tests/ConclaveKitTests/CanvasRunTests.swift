import Foundation
import Testing
@testable import ConclaveKit

// Canvas Run with the workflow's args and Queue on a busy program (web CanvasPage enqueue, Android
// CanvasFileModel.queueRun), and the file list read 4 folders at once, shared, keeping last good rows.
struct CanvasRunTests {
    @Test func queueSendsTheFormsArgs() async throws {
        let schema = [WorkflowArgField("question"), WorkflowArgField("votes", type: "number"), WorkflowArgField("fast", type: "boolean")]
        let args = try Launch.argsOf(schema, LaunchForm(texts: ["question": "why", "votes": "3"])).get()
        let hub = MockHub()
        hub.enqueue(#"{"id":"q1"}"#, status: 201)
        try await hub.client().queueWorkflowRun("triage", args: args)
        let req = try #require(hub.take())
        #expect(req.method == "POST")
        #expect(req.path == "/api/canvas/queue")
        #expect(req.json == .object(["workflow": .string("triage"), "args": .object(["question": .string("why"), "votes": .number(3), "fast": .bool(false)])]))

        // no args: only the workflow, as before
        hub.enqueue(#"{"id":"q2"}"#, status: 201)
        try await hub.client().queueWorkflowRun("triage")
        #expect(try #require(hub.take()).json == .object(["workflow": .string("triage")]))
    }

    @Test func queueABusyProgram() async throws {
        let hub = MockHub()
        hub.enqueue(#"{"id":"q1"}"#, status: 201)
        try await hub.client().queueFlowRun("s1", "digest")
        let req = try #require(hub.take())
        #expect(req.path == "/api/canvas/queue")
        #expect(req.json == .object(["sessionId": .string("s1"), "flow": .string("digest")]))
    }

    @Test func onlyAWorkflowWithDeclaredArgsAsksForThem() {
        #expect(CanvasWords.asksArgs(WorkflowSummary(id: "w", argsSchema: [WorkflowArgField("q")])))
        #expect(!CanvasWords.asksArgs(WorkflowSummary(id: "w")))
        #expect(!CanvasWords.asksArgs(WorkflowSummary(id: "w", argsSchema: [])))
        #expect(!CanvasWords.asksArgs(nil))
    }

    @Test func foldersAreReadAFewAtATime() async {
        let gauge = Gauge()
        let got = await CanvasInventory.each((1...10).map { "s\($0)" }, width: 4) { id in
            await gauge.enter()
            // hold each read until 4 are in at once (2 s at most): serial reads never get there
            let until = Date().addingTimeInterval(2)
            while await gauge.peak < 4, Date() < until { try await Task.sleep(for: .milliseconds(5)) }
            await gauge.leave()
            if id == "s3" { throw URLError(.badServerResponse) }
            return id
        }
        #expect(await gauge.peak == 4)
        #expect(got.count == 9)
        #expect(got["s3"] == nil)
    }

    private func folder(_ id: String) -> Session {
        var s = Session(id: id)
        s.cwd = "/code/" + id
        return s
    }

    @Test func aFolderThatFailsKeepsItsLastRows() async throws {
        let hub = MockHub()
        let fail = Flag()
        hub.dispatch { r in
            switch r.path {
            case "/api/sessions/s1/flows": return fail.on ? .init(status: 500, body: #"{"error":"down"}"#) : .init(body: #"[{"name":"digest"}]"#)
            case "/api/sessions/s2/flows": return .init(body: #"[{"name":"tidy"}]"#)
            case "/api/sessions/s9/flows": return .init(status: 500, body: #"{"error":"down"}"#)
            default: return .init(body: "[]")
            }
        }
        let inv = CanvasInventory()
        let client = hub.client()
        let first = try await inv.files(client, folders: [folder("s1"), folder("s2")])
        #expect(first.map(\.workflowId) == ["digest", "tidy"])
        fail.on = true
        let second = try await inv.files(client, folders: [folder("s1"), folder("s2")])
        #expect(second.map(\.workflowId) == ["digest", "tidy"])
        // a folder never read before that fails is left out, never an error
        let third = try await inv.files(client, folders: [folder("s1"), folder("s2"), folder("s9")])
        #expect(third.map(\.workflowId) == ["digest", "tidy"])
    }

    @Test func aMovedSessionDoesNotShowItsOldFoldersRows() async throws {
        let hub = MockHub()
        let fail = Flag()
        hub.dispatch { r in
            guard r.path == "/api/sessions/s1/flows" else { return .init(body: "[]") }
            return fail.on ? .init(status: 500, body: #"{"error":"down"}"#) : .init(body: #"[{"name":"digest"}]"#)
        }
        let inv = CanvasInventory()
        let client = hub.client()
        #expect(try await inv.files(client, folders: [folder("s1")]).map(\.workflowId) == ["digest"])
        // the same session now in another folder, whose read fails: nothing, not the old folder's programs
        var moved = folder("s1")
        moved.cwd = "/code/other"
        fail.on = true
        #expect(try await inv.files(client, folders: [moved]).isEmpty)
        #expect(CanvasInventory.keys([folder("s1")]) != CanvasInventory.keys([moved]))
    }

    @Test func aReadAfterInvalidateDoesNotJoinTheOlderOne() async throws {
        let hub = MockHub()
        let reads = Flag()
        hub.dispatch { r in
            guard r.path == "/api/sessions/s1/flows" else { return .init(body: "[]") }
            reads.count += 1
            // the read before the rename is slow; the hub answers one request at a time
            if reads.count == 1 { Thread.sleep(forTimeInterval: 0.5); return .init(body: #"[{"name":"old"}]"#) }
            return .init(body: #"[{"name":"renamed"}]"#)
        }
        let inv = CanvasInventory()
        let client = hub.client()
        let a = Task { try await inv.files(client, folders: [folder("s1")]) }
        while reads.count == 0 { try await Task.sleep(for: .milliseconds(5)) }
        await inv.invalidate()
        let b = try await inv.files(client, folders: [folder("s1")])
        _ = try await a.value
        #expect(b.map(\.workflowId) == ["renamed"])
        #expect(reads.count == 2)
    }

    @Test func thePageAndTheSidebarShareOneRead() async throws {
        let hub = MockHub()
        let reads = Flag()
        let release = DispatchSemaphore(value: 0)
        hub.dispatch { r in
            guard r.path == "/api/sessions/s1/flows" else { return .init(body: "[]") }
            reads.count += 1
            _ = release.wait(timeout: .now() + 2)
            return .init(body: #"[{"name":"digest"}]"#)
        }
        let inv = CanvasInventory()
        let client = hub.client()
        let a = Task { try await inv.files(client, folders: [folder("s1")]) }
        while reads.count == 0 { try await Task.sleep(for: .milliseconds(5)) }
        let b = Task { try await inv.files(client, folders: [folder("s1")]) }
        try await Task.sleep(for: .milliseconds(100))
        release.signal()
        let (ra, rb) = (try await a.value, try await b.value)
        #expect(ra.map(\.workflowId) == ["digest"])
        #expect(rb == ra)
        #expect(reads.count == 1)
    }
}

private actor Gauge {
    private var now = 0
    private(set) var peak = 0
    func enter() { now += 1; peak = max(peak, now) }
    func leave() { now -= 1 }
}

private final class Flag: @unchecked Sendable {
    private let lock = NSLock()
    private var _on = false
    private var _count = 0
    var on: Bool { get { lock.withLock { _on } } set { lock.withLock { _on = newValue } } }
    var count: Int { get { lock.withLock { _count } } set { lock.withLock { _count = newValue } } }
}
