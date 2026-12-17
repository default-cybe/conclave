import Foundation

/// Canvas's file list: programs read through each folder's newest Code session, then workflows and
/// recent runs. The Canvas page and the sidebar share one read in flight, folders are read `width`
/// at a time, and a folder that does not answer keeps the rows it last had (never an error).
public actor CanvasInventory {
    private var last: [String: [FlowSummary]] = [:]
    private var running: (key: [String], task: Task<[CanvasWords.File], Error>)?

    public init() {}

    /// One per folder session with where it reads: a session moved to another folder keeps its id, so
    /// its last rows and a read in flight count only for the folder they came from.
    public static func keys(_ folders: [Session]) -> [String] { folders.map { $0.id + "\u{0}" + $0.device + "\u{0}" + $0.cwd } }

    /// After a create or rename: the next call reads again instead of joining a read started before it.
    public func invalidate() { running = nil }

    public func files(_ client: ConclaveClient, folders: [Session], width: Int = 4) async throws -> [CanvasWords.File] {
        let key = Self.keys(folders)
        if let r = running, r.key == key { return try await r.task.value }
        let task = Task { try await self.read(client, folders, width) }
        running = (key, task)
        defer { if running?.task == task { running = nil } }
        return try await task.value
    }

    private func read(_ client: ConclaveClient, _ folders: [Session], _ width: Int) async throws -> [CanvasWords.File] {
        async let lib = client.workflows()
        async let runs = client.workflowRuns()
        let got = await Self.each(folders.map(\.id), width: width) { try await client.flows($0) }
        var programs: [CanvasWords.File] = []
        for (s, k) in zip(folders, Self.keys(folders)) {
            guard let flows = got[s.id] ?? last[k] else { continue }
            last[k] = flows
            programs += flows.map { CanvasWords.program($0.name, in: s) }
        }
        // one row per id: the lists' ForEach traps on a repeated one (a workflow id from two sources)
        var seen = Set<String>()
        return (programs + CanvasWords.files(try await lib, runs: try await runs)).filter { seen.insert($0.id).inserted }
    }

    /// `read` for each id, at most `width` at once; an id whose read throws is left out.
    static func each<T: Sendable>(_ ids: [String], width: Int, _ read: @escaping @Sendable (String) async throws -> T) async -> [String: T] {
        await withTaskGroup(of: (String, T?).self) { g in
            var next = ids.makeIterator()
            for _ in 0..<max(1, width) {
                guard let id = next.next() else { break }
                g.addTask { (id, try? await read(id)) }
            }
            var out: [String: T] = [:]
            for await (id, v) in g {
                if let v { out[id] = v }
                if let id = next.next() { g.addTask { (id, try? await read(id)) } }
            }
            return out
        }
    }
}
