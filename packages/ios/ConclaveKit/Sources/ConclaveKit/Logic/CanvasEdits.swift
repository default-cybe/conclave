import Foundation

/// One step Undo takes back on the canvas (web CanvasPage useEditor history).
public enum CanvasUndo: Sendable, Hashable {
    /// A write to the file: back to version `sha`. `layout` is the map from before the write when the
    /// hub moved positions (an insert or a remove renumbers them), else nil.
    case edit(sha: String, layout: [String: GraphPoint]?)
    /// A drag: the map from before it.
    case move(layout: [String: GraphPoint])
}

/// The free canvas's positions with its Undo history (web CanvasPage positions and useEditor), kept
/// together so a hub answer, a drag and an Undo all work on the same map.
public struct CanvasEdits: Sendable, Hashable {
    /// The map shown and saved: the file's layout, with each drag over it.
    public var positions: [String: GraphPoint]?
    public var undo: [CanvasUndo] = []

    public init(positions: [String: GraphPoint]? = nil) { self.positions = positions }

    /// A file as the hub sent it (a load, an edit, an undo): its layout, when it has one, is the map now.
    /// An insert or a remove renumbers the saved positions (hub shiftLayout, dropLayout).
    public mutating func took(_ layout: [String: GraphPoint]?) {
        if let layout { positions = layout }
    }

    /// A write made on version `base`, with `before` the map when it began: one Undo goes back to `base`,
    /// and puts `before` back when the write moved positions.
    public mutating func wrote(base: String, before: [String: GraphPoint]?) {
        undo.append(.edit(sha: base, layout: positions == before ? nil : before ?? [:]))
    }

    /// A block dropped at `p`: the new map, to save. One Undo puts the old map back.
    public mutating func moved(_ id: String, to p: GraphPoint) -> [String: GraphPoint] {
        let before = positions ?? [:]
        var m = before
        m[id] = p
        undo.append(.move(layout: before))
        positions = m
        return m
    }
}

/// Writes one value at a time, and of the values that wait only the newest (a drag's whole-map PUT):
/// an older answer can never land after a newer map.
public actor SerialSave<Value: Sendable> {
    public typealias Write = @Sendable (Value) async throws -> Void
    private var next: (Value, Write)?
    private var busy = false

    public init() {}

    /// Queues `v`. The caller that finds no write running makes every write; the others return at once.
    /// It throws the error of the last write it made, when that one failed.
    public func save(_ v: Value, _ write: @escaping Write) async throws {
        next = (v, write)
        guard !busy else { return }
        busy = true
        defer { busy = false }
        var failure: (any Error)?
        while let n = next {
            next = nil
            do {
                try await n.1(n.0)
                failure = nil
            } catch {
                failure = error
            }
        }
        if let failure { throw failure }
    }
}

/// GET /api/workflows/:id, the parts Canvas reads: the script's path (Ask the agent works in its
/// folder) and the last run (its calls light the steps, so a failed step shows its card and Ask).
public struct WorkflowFileInfo: Sendable, Hashable, Decodable {
    public var path: String?
    public var lastRunId: String?

    private struct Ref: Decodable { var id: String? }
    private enum K: String, CodingKey { case path, lastRun }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        path = try? c.decodeIfPresent(String.self, forKey: .path)
        lastRunId = (try? c.decodeIfPresent(Ref.self, forKey: .lastRun))?.id
    }
}

extension CanvasWords {
    /// Ask the agent can send: a program works in its session's folder; a workflow needs its script's
    /// folder, read for the file as it is now (after Duplicate, the copy's, not the library's).
    public static func askReady(program: Bool, path: String?) -> Bool { program || folderOf(path) != nil }
}

extension ConclaveClient {
    public func workflowInfo(_ id: String) async throws -> WorkflowFileInfo { try await get(["api", "workflows", id]) }
}
