import Foundation

/// GET /api/memory/connections/presets: a store type the Add form offers (core registry.ts CONNECTION_PRESETS).
public struct MemoryConnectionPreset: Sendable, Hashable, Decodable, Identifiable {
    public var key = ""
    public var type = ""
    public var label = ""
    public var description = ""
    /// name, mode, search, timeoutMs and options the form starts from.
    public var template: JSONObject = [:]
    /// Option keys the form shows, in order; a trailing ? marks optional ones.
    public var fields: [String] = []
    public var id: String { key }

    public init(key: String, type: String, label: String, template: JSONObject = [:], fields: [String] = []) {
        self.key = key
        self.type = type
        self.label = label
        self.template = template
        self.fields = fields
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        key = try c.decode(String.self, forKey: .key)
        type = (try? c.or(.type, "")) ?? ""
        label = (try? c.or(.label, key)) ?? key
        description = (try? c.or(.description, "")) ?? ""
        template = (try? c.or(.template, JSONObject())) ?? [:]
        fields = (try? c.or(.fields, [String]())) ?? []
    }
    private enum K: String, CodingKey { case key, type, label, description, template, fields }
}

/// The Add a connection form (web ConnectionForm.tsx and words.ts FIELD): fields, their kinds and the
/// connection built from what was typed.
public enum MemoryConnectionForm {
    public enum Kind: Sendable { case text, secret, headers, env, json }

    public struct Field: Sendable, Hashable {
        public var key: String
        public var optional: Bool
    }

    public struct Info: Sendable {
        public var label: String
        public var help: String
        public var kind: Kind
        public var placeholder: String
    }

    static let info: [String: Info] = [
        "project": Info(label: "Project", help: "A Basic Memory project. Empty uses its default project.", kind: .text, placeholder: "main"),
        "folder": Info(label: "Folder", help: "Folder in the project for notes Conclave writes.", kind: .text, placeholder: "conclave"),
        "server": Info(label: "MCP server", help: "The name of a server in MCP servers. Agents keep its tools too.", kind: .text, placeholder: "basic-memory"),
        "url": Info(label: "URL", help: "Where the store listens. A Tailscale name works.", kind: .text, placeholder: "http://notes-box:8000/mcp"),
        "headers": Info(label: "Headers", help: "One per line, Name: value. Authorization and X-API-Key values move to the secrets store.", kind: .headers, placeholder: "Authorization: Bearer …"),
        "env": Info(label: "Environment", help: "One per line, NAME=value. Set MEMORY_FILE_PATH, or the graph lands in the npx cache and is lost on update.", kind: .env, placeholder: "MEMORY_FILE_PATH=/srv/memory-graph.jsonl"),
        "entity": Info(label: "Entity", help: "The entity new facts are added to as observations.", kind: .text, placeholder: "user"),
        "searchTool": Info(label: "Search tool", help: "The tool that takes a query and returns notes.", kind: .text, placeholder: "search"),
        "searchArgs": Info(label: "Search arguments", help: "JSON. Placeholders: {{query}} and {{limit}}.", kind: .json, placeholder: ""),
        "writeTool": Info(label: "Write tool", help: "Leave empty for a store you only read. Then the mode must be Read.", kind: .text, placeholder: "add_memory"),
        "writeArgs": Info(label: "Write arguments", help: "JSON. Placeholders: {{title}}, {{content}}, {{text}}, {{kind}}, {{tags}}.", kind: .json, placeholder: ""),
        "resultPath": Info(label: "Result path", help: "Where the rows are in the tool result. Empty finds them on its own.", kind: .text, placeholder: "results"),
        "apiKey": Info(label: "API key", help: "Moved to the secrets store when you save. It is never shown again.", kind: .secret, placeholder: "m0-…"),
        "userId": Info(label: "User id", help: "Every note is filed under this user.", kind: .text, placeholder: "conclave"),
        "dataset": Info(label: "Dataset", help: "The Cognee dataset notes go into.", kind: .text, placeholder: "conclave"),
        "searchType": Info(label: "Search type", help: "CHUNKS returns stored text without an LLM call. GRAPH_COMPLETION costs an LLM call per turn.", kind: .text, placeholder: "CHUNKS"),
        "listPath": Info(label: "List path", help: "A GET route that lists every note. Needed to import.", kind: .text, placeholder: "/all"),
    ]

    /// Example URLs per store type, for an empty URL field.
    static let urlHint = ["basic-memory": "http://notes-box:8000/mcp", "mcp": "http://memory.lan:8000/mcp", "mem0": "http://mem0:8888", "cognee": "http://cognee:8000", "http": "http://notes.lan:8080"]

    public static func info(_ key: String, type: String = "") -> Info {
        if var i = info[key] {
            if key == "url", let hint = urlHint[type] { i.placeholder = hint }
            return i
        }
        let secret = key.range(of: "key|token|secret|password", options: [.regularExpression, .caseInsensitive]) != nil
        return Info(label: key, help: "", kind: secret ? .secret : .text, placeholder: "")
    }

    public static func fields(_ p: MemoryConnectionPreset) -> [Field] {
        p.fields.map { $0.hasSuffix("?") ? Field(key: String($0.dropLast()), optional: true) : Field(key: $0, optional: false) }
    }

    /// The template's value of a field as editable text: lines for headers and env, pretty JSON for json.
    public static func text(_ key: String, _ v: JSONValue?) -> String {
        guard let v else { return "" }
        switch info(key).kind {
        case .headers, .env:
            let sep = info(key).kind == .headers ? ": " : "="
            return (v.object ?? [:]).sorted { $0.key < $1.key }.map { $0.key + sep + ($0.value.string ?? "") }.joined(separator: "\n")
        case .json:
            let enc = JSONEncoder()
            enc.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
            return (try? enc.encode(v)).flatMap { String(data: $0, encoding: .utf8) } ?? ""
        default:
            return v.string ?? v.number.map { String(Int($0)) } ?? ""
        }
    }

    /// The input POST /api/memory/connections and /test take, and an error per field that cannot be read.
    public static func build(preset p: MemoryConnectionPreset, name: String, mode: String, search: Bool, timeout: String, values: [String: String]) -> (input: JSONObject, errors: [String: String]) {
        var errors: [String: String] = [:]
        var options = p.template["options"]?.object ?? [:]
        for f in fields(p) {
            let raw = values[f.key] ?? ""
            let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            switch info(f.key).kind {
            case .headers, .env:
                let headers = info(f.key).kind == .headers
                var rec: JSONObject = [:]
                for (i, line) in raw.split(separator: "\n", omittingEmptySubsequences: false).enumerated() {
                    let l = line.trimmingCharacters(in: .whitespaces)
                    if l.isEmpty { continue }
                    let parts = l.split(separator: headers ? ":" : "=", maxSplits: 1, omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
                    let nameOK = parts.count == 2 && !parts[0].isEmpty && (headers ? !parts[0].contains(" ") : parts[0].range(of: "^[A-Za-z_][A-Za-z0-9_]*$", options: .regularExpression) != nil)
                    guard nameOK else {
                        errors[f.key] = "Line \(i + 1) should look like \(headers ? "Name: value" : "NAME=value")."
                        break
                    }
                    if !parts[1].isEmpty { rec[parts[0]] = .string(parts[1]) }
                }
                if rec.isEmpty { options[f.key] = nil } else { options[f.key] = .object(rec) }
            case .json:
                if text.isEmpty { options[f.key] = nil } else if let v = try? JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)) { options[f.key] = v } else {
                    errors[f.key] = "This is not valid JSON. Check the quotes and commas."
                }
            case .text, .secret:
                if !text.isEmpty {
                    options[f.key] = .string(text)
                } else if f.optional {
                    options[f.key] = nil
                } else {
                    options[f.key] = .string("")
                    let label = info(f.key).label
                    errors[f.key] = "Fill in the \(label.range(of: "^[A-Z]{2,}\\b", options: .regularExpression) != nil ? label : label.lowercased())."
                }
            }
        }
        var input: JSONObject = ["type": .string(p.type), "mode": .string(mode), "search": .bool(search), "options": .object(options)]
        let n = name.trimmingCharacters(in: .whitespaces)
        if !n.isEmpty { input["name"] = .string(n) }
        let t = timeout.trimmingCharacters(in: .whitespaces)
        if !t.isEmpty {
            if let ms = Int(t), ms >= 200, ms <= 60_000 { input["timeoutMs"] = .number(Double(ms)) } else {
                errors["timeoutMs"] = "Use a number of milliseconds between 200 and 60000."
            }
        }
        return (input, errors)
    }

    /// A custom MCP store with no write tool can only be read.
    public static func readOnly(_ input: JSONObject) -> Bool {
        let o = input["options"]?.object ?? [:]
        return input["type"]?.string == "mcp" && o["preset"]?.string == "custom" && (o["writeTool"]?.string ?? "").trimmingCharacters(in: .whitespaces).isEmpty
    }
}

extension ConclaveClient {
    public func memoryConnectionPresets() async throws -> [MemoryConnectionPreset] { try await get(["api", "memory", "connections", "presets"]) }

    public func addMemoryConnection(_ input: JSONObject) async throws -> MemoryConnection {
        try await send("POST", ["api", "memory", "connections"], JSONValue.object(input))
    }

    /// Tests the unsaved form; nothing is saved.
    public func testMemoryConnectionConfig(_ input: JSONObject) async throws -> MemoryConnectionTest {
        try await send("POST", ["api", "memory", "connections", "test"], JSONValue.object(input))
    }
}
