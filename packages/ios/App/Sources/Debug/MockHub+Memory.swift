#if DEBUG
import Foundation

/// Memory and Usage fixtures for `-mockHub`: notes, two plans with resets ahead of now, a month of spend.
extension MockHub {
    /// Status and JSON for the memory, usage and limits routes; nil for every other route.
    static func memoryReply(_ method: String, _ url: URL, _ body: Data?) -> (Int, String)? {
        let path = url.path
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let q = { (name: String) in query.first { $0.name == name }?.value }
        let input = body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        let notes = memoryNotes()
        switch (method, path) {
        case ("GET", "/api/memory"):
            return (200, memoryJSON(notes.filter { n in q("kind").map { n["kind"] as? String == $0 } ?? true }))
        case ("GET", "/api/memory/search"):
            let words = (q("q") ?? "").lowercased()
            return (200, memoryJSON(words.isEmpty ? [] : notes.filter { ($0["content"] as? String ?? "").lowercased().contains(words) }))
        case ("POST", "/api/memory"):
            var n: [String: Any] = ["id": "mem-\(UUID().uuidString.prefix(6))", "scope": "global", "kind": "fact", "tags": [String](), "createdAt": memoryNow, "updatedAt": memoryNow, "useCount": 0]
            for (k, v) in input { n[k] = v }
            return (200, memoryJSON(n))
        case ("GET", "/api/usage"): return (200, memoryUsage)
        case ("GET", "/api/usage/recent"): return (200, memoryRecent)
        case ("GET", "/api/memory/connections"): return (200, memoryConnections)
        case ("POST", "/api/memory/connections/bm/test"):
            return (200, #"{"ok":true,"latencyMs":212,"steps":[{"step":"start","ok":true},{"step":"search","ok":true,"detail":"3 hits"}]}"#)
        case ("POST", "/api/memory/connections/bm/sync"):
            return (200, #"{"added":2,"updated":1,"removed":0,"unchanged":41,"total":44,"skipped":0}"#)
        case ("GET", "/api/memory/connections/presets"):
            return (200, #"[{"key":"basic-memory-local","type":"basic-memory","label":"Basic Memory on the hub","description":"Markdown notes on the hub disk, started with uvx. Needs uv installed on the hub.","template":{"type":"basic-memory","name":"Basic Memory","mode":"mirror","options":{"project":""}},"fields":["project?","folder?"]},{"key":"mem0-self-hosted","type":"mem0","label":"mem0 self-hosted","description":"Your own mem0 server.","template":{"type":"mem0","name":"mem0","mode":"mirror","options":{"variant":"self-hosted","url":"http://mem0:8888","apiKey":"","userId":"conclave"}},"fields":["url","apiKey?","userId?"]},{"key":"http","type":"http","label":"Plain HTTP","description":"Any server with search and add routes.","template":{"type":"http","name":"HTTP memory","mode":"mirror","options":{"url":""}},"fields":["url","headers?","listPath?"]}]"#)
        case ("POST", "/api/memory/connections/test"):
            return (200, #"{"ok":true,"latencyMs":148,"steps":[{"step":"connect","ok":true},{"step":"search","ok":true,"detail":"0 hits"}]}"#)
        case ("POST", "/api/memory/connections"):
            return (200, #"{"id":"mem0","name":"mem0","type":"mem0","enabled":true,"mode":"mirror","search":true,"options":{"url":"http://mem0:8888"},"status":{"state":"unknown","imported":0},"capabilities":{"search":true,"write":true}}"#)
        case ("GET", "/api/mcp-server/snippets"): return (200, memorySnippets)
        case ("POST", "/api/memory/import"):
            if input["dryRun"] as? Bool == false {
                return (200, #"{"files":[],"added":[{},{}],"updated":[{}],"proposed":[],"proposedUpdates":[],"dropped":1}"#)
            }
            return (200, #"{"files":[{"path":"/home/kai/.claude/CLAUDE.md","source":"claude-code","scope":"global","status":"preview","added":2,"updated":1},{"path":"/home/kai/.codex/AGENTS.md","source":"codex","scope":"global","status":"unchanged","added":0,"updated":0},{"path":"/home/kai/.gemini/GEMINI.md","source":"gemini","scope":"global","status":"missing","added":0,"updated":0}],"added":[],"updated":[],"proposed":[{"content":"The owner reviews every diff before a commit.","kind":"fact","tags":[],"scope":"global","file":"/home/kai/.claude/CLAUDE.md"},{"content":"Run bun run test before pushing.","kind":"procedure","tags":[],"scope":"global","file":"/home/kai/.claude/CLAUDE.md"}],"proposedUpdates":[{"id":"m1","content":"The owner prefers pnpm over npm in every repo.","file":"/home/kai/.claude/CLAUDE.md"}],"dropped":1}"#)
        case ("GET", "/api/memory/export"):
            // ## delimiters: the markdown has "# inside
            return (200, ##"{"layout":"single","files":[{"path":"conclave-memory.md","content":"# Conclave memory\n\n## Profile\n\n- The owner prefers pnpm.\n\n## Facts\n\n- Staging is staging.dymnitguys.com.\n"}],"count":2,"generatedAt":"2026-12-06T12:00:00Z"}"##)
        case ("POST", "/api/memory/export"):
            return (200, #"{"dir":"/home/kai/notes/conclave-export","files":["conclave-memory.md"],"count":2}"#)
        case ("POST", "/api/import/upload"):
            return (200, #"{"uploadId":"up1","source":"claude-ai","items":812,"unknownContentTypes":{}}"#)
        case ("GET", "/api/limits"), ("POST", "/api/limits/refresh"): return (200, memoryLimits)
        default: break
        }
        let p = path.split(separator: "/").map(String.init)
        // /api/memory/graph and /digest are MockHub's, not item ids
        guard p.count == 3, p[0] == "api", p[1] == "memory", p[2] != "graph", p[2] != "digest" else { return nil }
        guard var n = notes.first(where: { $0["id"] as? String == p[2] }) else { return (404, #"{"error":"unknown memory"}"#) }
        if method == "DELETE" { return (200, #"{"ok":true}"#) }
        if method == "PATCH" {
            for (k, v) in input { n[k] = v }
            n["updatedAt"] = memoryNow
        }
        return (200, memoryJSON(n))
    }

    private static var memoryNow: Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
    private static func memoryAgo(_ h: Double) -> Int64 { memoryNow - Int64(h * 3_600_000) }
    private static func memoryAhead(_ min: Double) -> Int64 { memoryNow + Int64(min * 60_000) }

    private static func memoryJSON(_ v: Any) -> String {
        String(decoding: (try? JSONSerialization.data(withJSONObject: v)) ?? Data("null".utf8), as: UTF8.self)
    }

    private static func memoryNotes() -> [[String: Any]] {
        func note(_ id: String, _ kind: String, _ content: String, _ tags: [String], _ h: Double, _ used: Int, scope: String = "global", key: String? = nil, from: String? = nil) -> [String: Any] {
            var n: [String: Any] = ["id": id, "scope": scope, "kind": kind, "content": content, "tags": tags, "importance": 0.6,
                                    "createdAt": memoryAgo(h + 200), "updatedAt": memoryAgo(h), "useCount": used]
            if let key { n["scopeKey"] = key }
            if let from { n["sourceSessionId"] = from }
            return n
        }
        return [
            note("mem1", "profile", "The owner prefers pnpm", ["tools"], 2, 14),
            note("mem2", "fact", "Hub runs on Proxmox CT conclave", ["homelab", "proxmox", "imported", "source:bm"], 5, 9),
            note("mem3", "profile", "The owner prefers short answers that include the technical details and the best evidence.", ["style"], 26, 31),
            note("mem4", "procedure", "Deploys run with make release on the server, then the hub reloads by itself.", ["deploy"], 50, 3, scope: "project", key: "conclave", from: "s7"),
            note("mem5", "fact", "The owner's daily reminders are in the America/Los_Angeles timezone.", ["reminders"], 72, 6),
            note("mem6", "episode", "Moved auth middleware to jose on 2026-11-20; the old token check was removed.", ["auth"], 190, 1, scope: "project", key: "conclave"),
        ]
    }

    // Basic Memory working and mirrored, a mem0 store resting after failures
    private static var memoryConnections: String {
        """
        [{"id":"bm","name":"Basic Memory","type":"basic-memory","enabled":true,"mode":"mirror","search":true,"timeoutMs":4000,
          "options":{"project":"main"},"capabilities":{"search":true,"write":true,"pull":true},
          "status":{"state":"ok","failures":0,"imported":44,"lastSync":{"at":\(memoryAgo(3)),"added":2,"updated":1,"removed":0,"unchanged":41,"total":44,"skipped":0}}},
         {"id":"mem0","name":"mem0 cloud","type":"mem0","enabled":true,"mode":"read","search":true,"timeoutMs":4000,
          "options":{"userId":"kai","apiKey":"********"},"capabilities":{"search":true,"write":false,"pull":false},
          "status":{"state":"backoff","failures":3,"retryAt":\(memoryAhead(25)),"lastError":"401 Unauthorized: the API key was revoked.","imported":0}}]
        """
    }

    private static let memorySnippets = ##"""
        {"url":"https://hub.example.ts.net/mcp","tokenEnv":"CONCLAVE_TOKEN",
         "tools":[{"name":"memory_search","description":"Search Conclave memory and its connections.","readOnly":true},
                  {"name":"memory_save","description":"Save a fact, preference or procedure.","readOnly":false}],
         "http":[{"cli":"claude","command":"claude mcp add --transport http conclave https://hub.example.ts.net/mcp --header \"Authorization: Bearer $CONCLAVE_TOKEN\"","file":"~/.claude.json","snippet":"{ \"mcpServers\": { \"conclave\": { \"type\": \"http\", \"url\": \"https://hub.example.ts.net/mcp\" } } }"},
                 {"cli":"codex","file":"~/.codex/config.toml","snippet":"[mcp_servers.conclave]\nurl = \"https://hub.example.ts.net/mcp\""}],
         "stdio":[{"cli":"claude","command":"claude mcp add conclave -- conclave mcp","file":"~/.claude.json","snippet":"{ \"mcpServers\": { \"conclave\": { \"command\": \"conclave\", \"args\": [\"mcp\"] } } }"},
                  {"cli":"codex","file":"~/.codex/config.toml","snippet":"[mcp_servers.conclave]\ncommand = \"conclave\"\nargs = [\"mcp\"]"}],
         "notes":["Each tool gets its own key, so you can revoke one without the others."]}
        """##

    // Claude Max 5-hour at 42% and weekly at 71%, ChatGPT Pro well under; both read a few minutes ago
    private static var memoryLimits: String {
        """
        [{"provider":"anthropic","label":"Claude Max 20x","source":"oauth","updatedAt":\(memoryAgo(0.05)),"windows":[
           {"name":"5h","usedPercent":42,"resetsAt":\(memoryAhead(130))},
           {"name":"7d","usedPercent":71,"resetsAt":\(memoryAhead(3 * 1440 + 260))}]},
         {"provider":"openai","label":"ChatGPT Pro","source":"oauth","updatedAt":\(memoryAgo(0.1)),"windows":[
           {"name":"5h","usedPercent":18,"resetsAt":\(memoryAhead(212))},
           {"name":"7d","usedPercent":9,"resetsAt":\(memoryAhead(5 * 1440 + 90))}]}]
        """
    }

    private static var memoryUsage: String {
        let day: TimeInterval = 86_400
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.locale = Locale(identifier: "en_US_POSIX")
        let days = (0..<30).map { i -> [String: Any] in
            let cost = [0.0, 0.42, 0.18, 1.2, 0.0, 0.66, 0.31][i % 7]
            let worth = 9.0 + Double((i * 37) % 23)
            return ["key": f.string(from: Date().addingTimeInterval(-Double(29 - i) * day)), "costUsd": cost, "apiValueUsd": worth + cost,
                    "calls": 30 + (i * 13) % 40, "inputTokens": 900_000 + i * 41_000, "outputTokens": 60_000 + i * 2_300]
        }
        let summary: [String: Any] = [
            "from": memoryAgo(720), "to": memoryNow,
            "totals": ["key": "total", "costUsd": 12.4, "apiValueUsd": 486.2, "calls": 1240, "inputTokens": 38_400_000, "outputTokens": 2_150_000],
            "byDay": days,
            "byModel": [
                ["key": "anthropic/claude-opus-5-5", "costUsd": 0, "apiValueUsd": 352.8, "calls": 610, "inputTokens": 24_100_000, "outputTokens": 1_320_000],
                ["key": "openai/gpt-5.5", "costUsd": 0, "apiValueUsd": 121.0, "calls": 402, "inputTokens": 11_800_000, "outputTokens": 690_000],
                ["key": "zai/glm-5", "costUsd": 12.4, "apiValueUsd": 12.4, "calls": 228, "inputTokens": 2_500_000, "outputTokens": 140_000],
            ],
            "byAccount": [
                ["key": "claude-max", "costUsd": 0, "apiValueUsd": 352.8, "calls": 610],
                ["key": "chatgpt-pro", "costUsd": 0, "apiValueUsd": 121.0, "calls": 402],
                ["key": "zai-key", "costUsd": 12.4, "apiValueUsd": 12.4, "calls": 228],
            ],
            "bySource": [
                ["key": "api", "costUsd": 9.1, "apiValueUsd": 301.5, "calls": 702, "inputTokens": 21_000_000, "outputTokens": 1_200_000],
                ["key": "chat", "costUsd": 3.3, "apiValueUsd": 118.0, "calls": 380, "inputTokens": 9_600_000, "outputTokens": 610_000],
                ["key": "claude-code", "costUsd": 0, "apiValueUsd": 64.2, "calls": 140, "inputTokens": 7_600_000, "outputTokens": 330_000],
                ["key": "starter", "costUsd": 0, "apiValueUsd": 2.5, "calls": 18, "inputTokens": 200_000, "outputTokens": 10_000],
            ],
            "byPurpose": [
                ["key": "turn", "costUsd": 10.2, "apiValueUsd": 420.0, "calls": 980, "inputTokens": 33_000_000, "outputTokens": 1_900_000],
                ["key": "jury", "costUsd": 1.4, "apiValueUsd": 38.0, "calls": 90, "inputTokens": 3_100_000, "outputTokens": 160_000],
                ["key": "debate", "costUsd": 0.5, "apiValueUsd": 14.0, "calls": 30, "inputTokens": 1_100_000, "outputTokens": 50_000],
                ["key": "title", "costUsd": 0.1, "apiValueUsd": 3.2, "calls": 120, "inputTokens": 150_000, "outputTokens": 9_000],
                ["key": "compaction", "costUsd": 0.2, "apiValueUsd": 11.0, "calls": 20, "inputTokens": 1_050_000, "outputTokens": 31_000],
            ],
            "cacheHitRate": 0.82, "cacheSavingsUsd": 96.4,
        ]
        return memoryJSON(summary)
    }

    /// 14 days of calls from three providers, newest first, for the Recap.
    private static var memoryRecent: String {
        var rows: [[String: Any]] = []
        for h in stride(from: 0.0, to: 14 * 24, by: 1.5) {
            let i = Int(h)
            let provider = ["anthropic", "anthropic", "openai", "zai"][i % 4]
            let worth = provider == "zai" ? 0.05 : 0.2 + Double(i % 9) * 0.11
            rows.append(["id": "u\(i)", "ts": memoryAgo(h), "source": "api", "provider": provider, "model": "m",
                         "costUsd": provider == "zai" ? worth : 0, "apiValueUsd": worth])
        }
        return memoryJSON(rows)
    }
}
#endif
