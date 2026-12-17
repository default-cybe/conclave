#if DEBUG
import ConclaveKit
import Foundation
import os

/// `-mockHub`: a paired hub with fixed sessions and one transcript, served by URLProtocol, and a
/// socket that says hello and stays open. For CI screenshots only; never in a release build.
enum MockHub {
    @MainActor
    static func appModel() -> AppModel {
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [MockProtocol.self]
        return AppModel(store: Store(), session: URLSession(configuration: c), transport: Socket(), checksIdentity: false)
    }

    /// `-mockInvite`: nothing paired yet, the same scripted hub behind an invite link.
    @MainActor
    static func inviteModel() -> AppModel {
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [MockProtocol.self]
        return AppModel(store: PreviewStore(), session: URLSession(configuration: c), transport: Socket(), checksIdentity: false)
    }

    struct Store: PairingStore {
        func load() -> SavedPairing? { SavedPairing(addresses: ["https://conclave.tail4e2c.ts.net"], token: "mock", hubName: "conclave", publicKey: nil, clientId: "cli_mock") }
        func save(_ p: SavedPairing?) {}
        // two accounts, for the account menu's Switch account
        func loadAccounts() -> SavedAccounts {
            let sam = try? JSONDecoder().decode(AccountRef.self, from: Data(#"{"id":"sam","name":"sam","role":"member"}"#.utf8))
            return SavedAccounts(list: [load()!, SavedPairing(addresses: ["https://work.example.com"], token: "mock2", hubName: "work", account: sam)], active: 0)
        }
        func saveAccounts(_ a: SavedAccounts) {}
    }

    struct Socket: LiveTransport, LiveConnection {
        func connect(_ request: URLRequest) async throws -> any LiveConnection { self }
        func send(_ text: String) async throws {}
        func receive() async throws -> String {
            if await Gate.shared.first() { return #"{"type":"hello","seq":1}"# }
            try await Task.sleep(for: .seconds(3600))
            throw URLError(.networkConnectionLost)
        }
        func close() {}
    }

    actor Gate {
        static let shared = Gate()
        private var said = false
        func first() -> Bool { defer { said = true }; return !said }
    }

    /// Status and JSON body for a request, shaped as the hub answers it.
    static func reply(_ method: String, _ url: URL, _ body: Data?) -> (Int, String) {
        let path = url.path
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let p = path.split(separator: "/").map(String.init) // ["api", "sessions", id, ...]
        // each page's own routes (MockHub+*.swift) before the shared ones
        for r in [actionsReply, sharedReply, devicesReply, searchReply, memoryReply, boardReply, browserReply] {
            if let hit = r(method, url, body) { return hit }
        }
        if p.count >= 3, p[0] == "api", p[1] == "sessions" {
            let id = p[2]
            // the context ring, before any other session route: about a third of a 1M window
            if p.count == 4, p[3] == "context", method == "GET" {
                return (200, #"{"model":"anthropic/claude-opus-5-5","window":1000000,"compactAt":0.8,"compactTokens":800000,"parts":{"system":21000,"tools":34000,"messages":210000,"toolOutput":80000},"systemKnown":true,"total":345000,"toolCount":41,"mcpTools":12,"deferredTools":0,"messageCount":120,"summarized":false,"olderTokens":0}"#)
            }
            if p.count == 4, p[3] == "files" { return (200, files) }
            // PATCH and seen answer with the session, as GET does
            if p.count == 3 || (p.count == 4 && p[3] == "seen") { return session(id, patch: method == "PATCH" ? body : nil) }
            // a model switch answers with the session on its new model
            if p.count == 4, p[3] == "handoff" { return session(id, patch: body) }
            // every mock chat is big enough to show the switch's price first
            if p.count == 4, p[3] == "switch-estimate" {
                return (200, #"{"tokens":182000,"threshold":100000,"full":{"tokens":182000,"onceUsd":0.91,"paybackReplies":null},"brief":{"tokens":24000,"onceUsd":0.12,"paybackReplies":2},"askUsd":0.3,"confirm":true,"suggestBrief":true,"priced":true}"#)
            }
            if p.count == 4, p[3] == "second-opinion" { return (200, #"{"ok":true}"#) }
            // Move to hub: what it would copy
            if p.count == 4, p[3] == "hub-copy", method == "GET" {
                return (200, #"{"device":"d1","deviceName":"MacBook","path":"~/work/conclave","target":"/srv/conclave-projects/macbook/conclave","bytes":1288490188,"files":48113,"freeBytes":90000000000,"fits":true,"line":"1.2 GB, 48,113 files to /srv/conclave-projects/macbook/conclave"}"#)
            }
            // s3 (Side by side's second column) reads s1's transcript as its own; any other id stays empty
            if p.count == 4, p[3] == "messages", method == "GET", id == "s3" {
                return (200, messages.replacingOccurrences(of: #""sessionId":"s1""#, with: #""sessionId":"s3""#))
            }
            if p.count == 4, p[3] == "messages", method == "GET", id == "s4" { return (200, mapsMessages) }
            if p.count == 4, p[3] == "messages", method == "GET", id == "s18" { return (200, watchMessages) }
            if p.count == 4, p[3] == "messages", method == "GET", id == "s19" { return (200, reelMessages) }
            if p.count == 4, p[3] == "messages", method == "GET", id == "s8" { return (200, previewMessages) }
            if p.count == 4, p[3] == "messages", method == "GET", id == "sdg" { return (200, diagramMessages) }
            if p.count == 4, p[3] == "messages", method == "GET", id == "smt" { return (200, meetingMessages) }
            if p.count == 4, p[3] == "messages", method == "GET", id == "j1" { return (200, juryMessages) }
            if p.count == 4, p[3] == "messages" { return (200, method == "POST" ? #"{"messageId":"m-sent"}"# : id == "s2" ? fanoutMessages : messages) }
            // s2's plan: the strip above its composer
            if p.count == 4, p[3] == "todos" { return (200, id == "s2" ? todos : "[]") }
            // the session panel's Changes and Tasks: s2 changed two files and runs a dev server
            if p.count == 4, p[3] == "diff" { return (200, id == "s2" ? sessionDiff : #"{"diff":"","files":[]}"#) }
            if p.count == 4, p[3] == "shells" {
                return (200, id == "s2" ? #"[{"id":"bash_1","sessionId":"s2","command":"bun dev --port 5173","description":"Dev server","toolUseId":"tsh","cwd":"/home/conclave/work/conclave","status":"running","exitCode":null,"startedAt":\#(Int64(Date().timeIntervalSince1970 * 1000) - 1_080_000)}]"# : "[]")
            }
            // a block of the transcript (the Files tab's uploaded picture): every one is the picture
            if p.count == 7, p[3] == "messages", p[5] == "blocks" { return (200, #"{"type":"image","mediaType":"image/png","data":"\#(png)"}"#) }
        }
        if path == "/api/sessions", let parent = query.first(where: { $0.name == "parentId" })?.value, parent != "none" {
            return (200, parent == "s1" ? children : parent == "s2" ? fanoutChildren : "[]")
        }
        if path == "/api/sessions", method == "POST" {
            // a new session, as the hub makes it: the person's default model filled in
            let input = body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
            var s: [String: Any] = ["id": "new-\(UUID().uuidString.prefix(6))", "title": "", "model": "anthropic/claude-opus-5-5", "updatedAt": now]
            for k in ["kind", "agent", "cwd", "device"] { if let v = input[k] { s[k] = v } }
            return (200, json(s))
        }
        if path == "/api/sessions" {
            // ?tag=imported and ?tag=delegated read their groups, as the hub filters by tag
            let tag = query.first { $0.name == "tag" }?.value
            return (200, json(sessionList().filter { tag == nil || ($0["tags"] as? [String])?.contains(tag!) == true }))
        }
        // an invite link for Maya (Connect's Join sheet)
        if p.count == 3, p[0] == "api", p[1] == "invite" {
            return method == "GET" ? (200, #"{"name":"maya","displayName":"Maya","hub":"conclave","expiresAt":\#(now + 518_400_000)}"#) : (410, #"{"error":"This invite was used."}"#)
        }
        if path.hasPrefix("/api/maps/image/") { return (200, mapSVG) }
        if path == "/api/devices" { return (200, devices) }
        if path == "/api/devices/updates" {
            return (200, #"{"hubVersion":"0.4.116","devices":[{"deviceId":"d1","current":"0.4.101","target":"0.4.116","mode":"self","behind":true}]}"#)
        }
        if path.hasPrefix("/api/devices/"), path.hasSuffix("/update") { return (200, #"{"deviceId":"d1","target":"0.4.116","mode":"self","behind":true,"state":"sent","message":"Updating to 0.4.116."}"#) }
        // Choose folder: a device's folders, and how one compares with the old copy (-folderMissing)
        if path.hasPrefix("/api/devices/"), path.hasSuffix("/files") {
            // inside one of the folders: empty, so the chooser does not list /srv again
            if let at = query.first(where: { $0.name == "path" })?.value, at.hasPrefix("/srv/") { return (200, "[]") }
            return (200, #"[{"name":"scripts","path":"/srv/scripts","type":"dir"},{"name":"scripts-old","path":"/srv/scripts-old","type":"dir"},{"name":"media","path":"/srv/media","type":"dir"}]"#)
        }
        if path == "/api/projects/identify" {
            let at = body.map { String(decoding: $0, as: UTF8.self) } ?? ""
            return (200, at.contains("old") ? #"{"level":"mismatch","line":"Same name, another git history than the MacBook copy"}"# : #"{"level":"strong","line":"Same git history and remote as the MacBook copy"}"#)
        }
        if path.hasPrefix("/api/devices/"), path.hasSuffix("/folders") {
            return (200, #"{"device":"d1","deviceName":"MacBook Pro","online":true,"locations":[{"projectId":"p1","projectName":"capstone","device":"d1","path":"/Users/kai/code/capstone","via":"same-path","pinned":false},{"projectId":"p2","projectName":"fse-paper","device":"d1","path":"/Users/kai/papers/fse","via":"pinned","pinned":true}],"prefixes":[{"id":"pp1","fromDevice":"local","fromPrefix":"/home/kai/code","toDevice":"d1","toPrefix":"/Users/kai/code","confirmations":3,"createdAt":1}],"suggestions":[{"id":"sg1","projectId":"p3","projectName":"homelab","fromDevice":"local","fromPath":"/root/scripts","toDevice":"d1","toPath":"/Users/kai/homelab","reason":"From an imported Claude Code session"}],"syncthing":{"available":true,"folders":[],"line":"3 folders, all up to date"}}"#)
        }
        if path == "/api/import/offers" {
            return (200, #"[{"device":"d1","deviceName":"MacBook Pro","chats":12,"sources":{"claude-code":9,"codex":3},"text":"Found 12 chats from Claude Code and Codex on MacBook Pro. Import them?","createdAt":1}]"#)
        }
        if path == "/api/pairing" {
            return (200, #"{"code":"K7QM-4XPD","url":"https://hub.mock.test","deepLink":"conclave://pair?url=https%3A%2F%2Fhub.mock.test&code=K7QM-4XPD","expiresAt":\#(Int64(Date().timeIntervalSince1970 * 1000) + 582_000),"fingerprint":"9f3ac1e07b52d4e8"}"#)
        }
        // `-member`: Sam, a member, with the hub's Anthropic key
        if path == "/api/me", method == "GET", ProcessInfo.processInfo.arguments.contains("-member") {
            return (200, #"{"id":"m1","name":"sam","displayName":"Sam Lee","role":"member","preferences":{},"providers":[{"provider":"anthropic","name":"Anthropic","source":"hub","monthlyUsd":10,"spentUsd":3.2}]}"#)
        }
        // `-next`: the owner on a hub with ui.next, the Next look on (`-nextTheme <palette>`), three chat folders
        if ProcessInfo.processInfo.arguments.contains("-next") {
            if path == "/api/me", method == "GET" {
                let theme = UserDefaults.standard.string(forKey: "nextTheme") ?? "orbit"
                return (200, #"{"id":"owner","name":"owner","displayName":"Kai","role":"owner","email":"kai@dymnitguys.com","people":true,"next":true,"preferences":{"defaultModel":"anthropic/claude-opus-5-5","next":{"look":"next","theme":"\#(theme)","adaptive":false,"pet":"on","petHidden":[]}}}"#)
            }
            if path.hasPrefix("/api/chat-folders") {
                if method == "DELETE" { return (200, #"{"ok":true}"#) }
                if method == "POST" { return (201, #"{"id":"f9","name":"New","position":3,"sessions":[]}"#) }
                if method == "PATCH" { return (200, #"{"id":"f1","name":"FSE paper","color":"violet","icon":"book","position":0,"sessions":["s13","s11"]}"#) }
                return (200, #"[{"id":"f1","name":"FSE paper","color":"violet","icon":"book","position":0,"sessions":["s13","s11"]},{"id":"f2","name":"Homelab","color":"teal","icon":"home","position":1,"sessions":["s3","s12","s17"]},{"id":"f3","name":"Trips","color":"amber","icon":"star","position":2,"sessions":["s4","sh1"]}]"#)
            }
        }
        if path == "/api/assistant/home" { return session("a1", patch: nil) }
        // the owner's real shape: sign-in name "owner", the name to show set apart, several people
        if path == "/api/me" { return (200, method == "PATCH" ? #"{"ok":true}"# : #"{"id":"owner","name":"owner","displayName":"Kai","role":"owner","email":"kai@dymnitguys.com","people":true,"preferences":{"defaultModel":"anthropic/claude-opus-5-5","splitView":["s2","s3"]}}"#) }
        if path == "/api/me/usage" { return (200, #"{"week":{"from":1,"tokens":412000,"costUsd":3.4},"month":{"from":1,"tokens":1830000,"costUsd":14.2}}"#) }
        if path == "/api/info" { return (200, #"{"name":"conclave","version":"0.4.107","defaultModel":"anthropic/claude-sonnet-5-5"}"#) }
        if path == "/api/config" {
            if method == "PATCH" { return (200, #"{"ok":true}"#) }
            return (200, #"{"config":{"ui":{"name":"Kai","onboarded":true},"mcpServers":{"github":{"command":"npx","args":["-y","@modelcontextprotocol/server-github"],"env":{"GITHUB_TOKEN":"${secret:github}"}},"notion":{"type":"http","url":"https://mcp.notion.com/mcp","headers":{"Authorization":"Bearer ${secret:notion}"}}},"smallModel":"anthropic/claude-haiku-5","providers":{"anthropic":{"type":"anthropic"},"explabs":{"type":"openai","name":"Experiential Labs","baseUrl":"https://api.explabs.dev/v1","models":["exp-large"]}},"models":{"tiers":{"deep":"anthropic/claude-opus-5-5"},"sameModel":true,"limitFallback":{"enabled":true,"models":["openai/gpt-5.5","zai/glm-5"]},"refusalFallback":{"enabled":true,"entries":[{"model":"openai/gpt-5.5"},{"model":"cliproxy/claude-opus-5-5","account":"sub:claude-kai"}]}},"limits":{"autoResume":true,"maxSteps":250,"subagentMaxSteps":100,"stuck":{"minutes":5},"routine":{"tokens":1000000,"minutes":120},"session":{"costUsd":2.5}},"cache":{"ttl":"auto"},"permissions":{"onFileConflict":"warn"},"memory":{"enabled":true},"notifications":{"idleSeconds":300,"on":{"sessionDone":false}},"security":{"roles":{"sec-hunter":{"model":"anthropic/claude-opus-5-5","fallback":["anthropic/claude-sonnet-5-5"]}}}},"user":{},"secrets":{"providers":["anthropic","zai"],"keyed":["openrouter"]}}"#)
        }
        // a provider's keys: two, so a key can move while another's form is open
        if path.hasPrefix("/api/providers/"), path.hasSuffix("/keys") {
            return (200, #"{"keys":[{"label":"personal","last4":"a1b2","status":"working"},{"label":"lab","last4":"9f0c","status":"working"}]}"#)
        }
        if path.hasPrefix("/api/providers/"), path.hasSuffix("/test") {
            if path.contains("zai") { return (200, #"{"ok":false,"detail":"HTTP 401 Unauthorized"}"#) }
            return (200, #"{"ok":true,"detail":"Found 12 models","latencyMs":184}"#)
        }
        if path == "/api/secrets" {
            if method != "GET" { return (200, #"{"ok":true}"#) }
            let now = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"{"values":[{"name":"github-token","prefix":"ghp_","setAt":\#(now - 3 * 86_400_000)},{"name":"notion-key","prefix":"secr","setAt":\#(now - 7_200_000)},{"name":"telegram.bot","managedBy":"Settings > Notifications"}]}"#)
        }
        if path == "/api/canvas/queue" {
            if method != "GET" { return (200, #"{"id":"q2","kind":"workflow","workflow":"review-changes","createdAt":1}"#) }
            return (200, #"[{"id":"q1","kind":"workflow","workflow":"deep-research","createdAt":1}]"#)
        }
        if path.hasPrefix("/api/canvas/queue/") { return (204, "") }
        // the block catalog Canvas adds from (path only: the query ?use=program is not in it)
        if path == "/api/graph/nodes" {
            return (200, #"[{"block":"value","title":"Value","help":"A fixed value","family":"Inputs","inputs":[{"name":"value","widget":"text","default":""}],"output":true},{"block":"fetchUrl","title":"Fetch URL","help":"Read a web address","family":"Data","inputs":[{"name":"url","widget":"text","default":""},{"name":"as","widget":"combo","default":"text","options":["text","json"]}],"output":true},{"block":"askAi","title":"Call AI","help":"Ask a model","family":"AI","inputs":[{"name":"prompt","widget":"text","default":""},{"name":"input","widget":"text","default":""}],"output":true},{"block":"log","title":"Log","help":"Print a line","family":"Outputs","inputs":[{"name":"text","widget":"text","default":""}],"output":false}]"#)
        }
        if path == "/api/canvas/programs" {
            return (200, #"{"sessionId":"s2","device":"local","cwd":"/home/conclave/canvas","view":{"name":"untitled-1","path":"flows/untitled-1.flow.ts","graph":{"nodes":[]}}}"#)
        }
        // a workflow's graph, and a run's (same shape); the run's calls come from the board mock
        // nightly-notes is yours: its agent step opens the step editor
        if path.hasPrefix("/api/workflows/nightly-notes/graph") {
            let w1 = #"{"id":"w1","kind":"code","label":"Read today's sessions","phase":"Read"}"#
            let w2 = #"{"id":"w2","kind":"agent","label":"Write the notes","phase":"Write","opts":{"label":{"value":"Write the notes"},"model":{"value":"anthropic/claude-sonnet-5-5"},"agentType":{"value":"assistant"}},"promptParts":[{"value":"Turn today's sessions into short notes: what was decided, what is open."}]}"#
            let w3 = #"{"id":"step","kind":"agent","label":"new step","phase":"Write","opts":{"label":{"value":"new step"}},"promptParts":[{"value":"Describe the task."}]}"#
            let view = { (sha: String, nodes: [String]) in #"{"sha":"\#(sha)","source":"user","editable":true,"graph":{"name":"nightly-notes","phases":["Read","Write"],"nodes":[\#(nodes.joined(separator: ","))]}}"# }
            // the script as each write leaves it: a step added under Write the notes, or Read today's sessions removed
            switch path.dropFirst("/api/workflows/nightly-notes/graph".count) {
            case "/insert": return (200, #"{"sha":"s2","diff":"","nodeId":"step","view":\#(view("s2", [w1, w2, w3]))}"#)
            case "/remove": return (200, #"{"sha":"s3","diff":"","view":\#(view("s3", [w2]))}"#)
            case "/edit", "/restore": return (200, #"{"sha":"s4","diff":"","view":\#(view("s4", [w1, w2]))}"#)
            default: return (200, view("s1", [w1, w2]))
            }
        }
        if path.hasPrefix("/api/workflows/"), path.hasSuffix("/copy") { return (201, #"{"id":"review-changes","source":"user"}"#) }
        if path.hasPrefix("/api/workflows/"), path.hasSuffix("/graph") {
            // the hub's words: a run's script, or a library workflow (core workflows/service.ts)
            let why = path.hasPrefix("/api/workflows/runs/") ? "This script came from a run; save it to your workflows to edit it." : "This workflow ships with Conclave or a plugin. Copy it to your workflows to edit it."
            return (200, #"{"source":"builtin","editable":false,"readOnly":"\#(why)","graph":{"name":"review-changes","phases":["Read","Review","Verify"],"nodes":[{"id":"n1","kind":"code","label":"git diff main","phase":"Read"},{"id":"n2","kind":"agent","label":"Summarize the change","phase":"Read"},{"id":"n3","kind":"parallel","label":"Three reviewers","phase":"Review"},{"id":"n4","kind":"agent","label":"Refute each finding","phase":"Verify"},{"id":"h1","kind":"code","label":"helper","fn":true}]}}"#)
        }
        if path == "/api/update" || path == "/api/update/check" || path == "/api/update/settings" {
            return (200, #"{"current":"0.4.107","available":true,"latest":{"version":"0.4.112","notes":"Canvas programs run from the phone. Location banner. Faster sidebar.","signed":true},"checkedAt":\#(Int64(Date().timeIntervalSince1970 * 1000) - 3_600_000),"checking":false,"install":{"kind":"systemd-user","canUpdate":true,"dir":"~/.conclave/app"},"keyMissing":false,"auto":{"on":true,"window":"night","hours":"03:00 to 05:00"}}"#)
        }
        if path == "/api/auth/password" { return (200, #"{"set":true,"setAt":1}"#) }
        if path == "/api/logs" || path == "/api/logs/debug" {
            return (200, #"{"dir":"/var/lib/conclave/logs","files":12,"bytes":4404019,"oldest":"2026-12-03","newest":"2026-12-14","keepDays":28,"maxMB":500,"errorsToday":2,"errorsWeek":9,"warningsToday":5}"#)
        }
        if path == "/api/map" {
            let n = Int64(Date().timeIntervalSince1970 * 1000)
            let u = #""usage":{"inputTokens":184000,"outputTokens":12400,"cacheReadTokens":920000,"cacheWriteTokens":41000,"costUsd":1.84}"#
            let tools = #""tools":[{"id":"t3","name":"Edit","target":"src/auth/passkey.ts","startedAt":\#(n - 40000),"durationMs":900},{"id":"t2","name":"Grep","target":"redirectTo","startedAt":\#(n - 70000),"durationMs":400},{"id":"t1","name":"Bash","target":"bun test auth","startedAt":\#(n - 120000),"durationMs":14200,"error":true}]"#
            return (200, #"{"at":\#(n),"live":true,"hub":{"name":"conclave","state":"waiting"},"devices":[{"id":"local","name":"conclave","online":true},{"id":"d1","name":"MacBook","online":true}],"groups":[{"id":"p:conclave","kind":"project","name":"conclave","device":"local"},{"id":"chats","kind":"chats","name":"Chats","device":"local"},{"id":"p:homelab","kind":"folder","name":"homelab","device":"d1"}],"nodes":[{"id":"s2","kind":"session","title":"Fix login redirect after passkey","state":"running","agent":"coder","model":"anthropic/claude-sonnet-5-5","device":"local","cwd":"/home/kai/conclave","group":"p:conclave","startedAt":\#(n - 300000),"lastActivityAt":\#(n - 5000),"tool":{"name":"Running","target":"bun test auth","startedAt":\#(n - 12000)},\#(tools),\#(u),"tokensPerMin":2400,"rate":38,"folded":{"done":4,"failed":1,"usage":{"inputTokens":0,"outputTokens":0,"cacheReadTokens":0,"cacheWriteTokens":0,"costUsd":0.31},"nodes":[{"id":"s2f1","kind":"subagent","title":"Find the redirect","state":"done","endedAt":\#(n - 200000),"costUsd":0.08}]}},{"id":"s2a","kind":"subagent","title":"Explore auth flow","state":"running","device":"local","group":"p:conclave","parentId":"s2","startedAt":\#(n - 100000),"lastActivityAt":\#(n - 2000),"tool":{"name":"Read","target":"src/auth/session.ts","startedAt":\#(n - 3000)}},{"id":"wf:run_rv1","kind":"workflow","runId":"run_rv1","title":"Security review","state":"running","device":"local","group":"p:conclave","startedAt":\#(n - 600000),"lastActivityAt":\#(n - 8000)},{"id":"s3","kind":"session","title":"Backup script for PBS","state":"waiting","waitingOn":"approval","agent":"coder","device":"d1","cwd":"/root/scripts","group":"p:homelab","startedAt":\#(n - 900000),"lastActivityAt":\#(n - 60000)},{"id":"s1","kind":"chat","title":"Native iPad client plan","state":"idle","device":"local","group":"chats","startedAt":\#(n - 2000000),"lastActivityAt":\#(n - 1500000)}],"conflicts":[{"a":"s2","b":"wf:run_rv1","file":"src/auth/session.ts","since":\#(n - 60000)}]}"#)
        }
        if path == "/api/import/scan" {
            if query.contains(where: { $0.name == "project" }) { return (200, #"{"items":[{"key":"k1","title":"Rebuttal draft for reviewer 2","source":"claude-code","updatedAt":1764200000000,"humanPrompts":14},{"key":"k2","title":"Related work table","source":"claude-code","updatedAt":1763900000000,"humanPrompts":6,"imported":{"sessionId":"s9","state":"current","batchId":"ib0","learned":true}},{"key":"k3","title":"hi","source":"claude-code","updatedAt":1763000000000,"humanPrompts":1,"skip":"too-short"}],"total":3,"failed":[],"retention":[],"counts":{"new":2,"imported":0,"behind":0,"diverged":0,"skipped":1}}"#) }
            return (200, #"{"items":[],"total":61,"failed":[],"retention":[{"device":"local","tool":"claude-code","file":"~/.claude/settings.json","setting":"cleanupPeriodDays","risk":"high","text":"Claude Code deletes chats older than 30 days on this computer (cleanupPeriodDays is not set). Import soon, or keep them longer.","fixable":true}],"counts":{"new":44,"imported":12,"behind":2,"diverged":0,"skipped":3},"groups":[{"key":"conclave","name":"conclave","repo":"default-cybe/conclave","sources":["claude-code","codex"],"sessions":38,"imported":12,"skipped":2,"first":1760000000000,"last":1764300000000},{"key":"fse-paper","name":"fse-paper","sources":["claude-code"],"sessions":17,"imported":0,"skipped":1,"first":1761000000000,"last":1764200000000},{"key":"homelab","name":"homelab","cwd":"/root/scripts","sources":["gemini-cli"],"sessions":6,"imported":0,"skipped":0,"first":1762000000000,"last":1764100000000}]}"#)
        }
        if path == "/api/import/retention" { return (200, "[]") }
        if path == "/api/import/estimate" { return (200, #"{"sessions":36,"skipped":{},"alreadyImported":0,"windows":40,"tokensIn":1200000,"tokensOut":30000,"consolidationCalls":2,"options":[{"model":"anthropic/claude-haiku-5","costUsd":0.42,"configured":true,"usable":true}],"model":"anthropic/claude-haiku-5"}"#) }
        if path.hasPrefix("/api/import/batches") {
            let now = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"{"batches":[{"id":"ib1","device":"local","mode":"chats-learn","status":"learning","total":20,"imported":20,"updated":0,"forked":0,"unchanged":0,"skipped":0,"failed":0,"learnedSessions":8,"memoriesAdded":14,"memoriesMerged":0,"memoriesReview":0,"dropped":{},"inputTokens":0,"outputTokens":0,"costUsd":0.12,"createdAt":\#(now - 600_000),"updatedAt":\#(now),"undoUntil":\#(now + 2_592_000_000)}],"notLearned":0}"#)
        }
        if path == "/api/memory/graph" {
            return (200, #"{"nodes":[{"id":"a","at":1748000000000,"area":"People","kind":"profile","title":"Kai, security researcher","degree":4},{"id":"b","at":1752000000000,"area":"Work","kind":"fact","title":"Uses pnpm","degree":2},{"id":"c","at":1755000000000,"area":"People","kind":"fact","title":"Prefers short answers","degree":2},{"id":"d","at":1758000000000,"area":"Work","kind":"procedure","title":"Deploy with make release","degree":1},{"id":"e","at":1761000000000,"area":"Homelab","kind":"episode","title":"FSE paper meeting","degree":2},{"id":"f","at":1763000000000,"area":"Homelab","kind":"session","title":"Fix the build","degree":1},{"id":"g","at":1764500000000,"area":"Work","kind":"fact","title":"Staging is staging.dymnitguys.com","degree":1}],"edges":[[0,1,0],[0,2,0],[0,4,1],[1,5,2],[2,4,1],[3,6,0],[0,3,0]],"labels":["about","from","seen in"]}"#)
        }
        if path == "/api/meetings" {
            let n = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"{"meetings":[{"id":"mt0","sessionId":"smt","title":"Standup with Maya","status":"live","createdAt":1,"startedAt":\#(n - 600_000),"audioClientId":"cli_desktop","prepState":"done"},{"id":"mt1","calendarEventId":"ev1","title":"Capstone sync","agenda":"Where the verifier stands, what is left for the demo.","status":"ready","createdAt":1,"scheduledAt":\#(n + 2_700_000),"durationMin":30,"cwd":"/home/kai/capstone","prepState":"done","steering":"What changed, what is blocked, what I need.","steeringPreset":"status"},{"id":"mt2","title":"Advisor 1:1","status":"scheduled","createdAt":1,"scheduledAt":\#(n + 100_800_000),"durationMin":45,"cwd":"/home/kai/fse-paper","prepState":"running","prepProgress":{"phase":"map","done":34,"total":120}},{"id":"mt3","sessionId":"smt","notesPath":".conclave/meetings/lab-meeting.md","title":"Lab meeting","status":"ended","createdAt":1,"startedAt":\#(n - 90_000_000),"endedAt":\#(n - 87_000_000),"scheduledAt":\#(n - 90_000_000),"durationMin":60,"prepState":"done"}]}"#)
        }
        if path == "/api/meetings/presets" {
            return (200, #"{"presets":[{"id":"defence","label":"Defence / viva","text":"Lead with the claim, then the proof."},{"id":"status","label":"Status update","text":"What changed, what is blocked, what I need."},{"id":"interview","label":"Interview","text":"Situation, what I did, the result."},{"id":"demo","label":"Demo","text":"Say what they see, then why it matters."}]}"#)
        }
        if path == "/api/meetings/models" {
            return (200, #"{"models":[{"ref":"groq/llama-4-scout","label":"Llama 4 Scout on Groq","speed":"fastest"},{"ref":"anthropic/claude-haiku-5","label":"Haiku 5","speed":"fast"},{"ref":"anthropic/claude-opus-5-5","label":"Opus 5.5","speed":"best"}]}"#)
        }
        if path.hasPrefix("/api/meetings/"), path.contains("/prep") || method == "PATCH" {
            if method != "GET" { return (200, #"{"ok":true,"state":"queued"}"#) }
            let n = Int64(Date().timeIntervalSince1970 * 1000)
            if path == "/api/meetings/mt2/prep" { return (200, #"{"state":"running","progress":{"phase":"map","done":34,"total":120,"startedAt":\#(n - 240_000),"medianMs":6000}}"#) }
            // mt1: Kai edited the brief, then a Re-run wrote a newer draft: the Compare banner shows
            // ### delimiters: the Markdown headings put "## inside the string
            return (200, ###"{"state":"done","draft":"## Where it stands\n\n- Verifier proves 41 of 50 findings.\n- Demo flow runs end to end.\n\n## Likely questions\n\n- Why 9 unproven? Two need a target build.","edited":"## Where it stands\n\n- Verifier proves 38 of 50 findings.\n\n## Weak spots\n\n- The demo needs the staging hub.","at":\###(n - 600_000),"editedAt":\###(n - 7_200_000),"sources":{"sessions":14,"chunks":30,"workflows":2,"commits":9,"files":3,"tokensIn":180000},"extra":["s1"]}"###)
        }
        // mt0 listens on the Mac: two answers, the newest still streaming
        if path == "/api/meetings/mt0" {
            let n = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"{"id":"mt0","sessionId":"smt","title":"Standup with Maya","status":"live","createdAt":1,"startedAt":\#(n - 600_000),"audioClientId":"cli_desktop","prepState":"done","segments":[],"files":[],"liveModel":{"ref":"groq/llama-4-scout"},"answers":[{"id":"a1","meetingId":"mt0","messageId":"ma1","trigger":"question","question":"Where does the verifier stand?","state":"done","createdAt":\#(n - 240_000),"model":"groq/llama-4-scout"},{"id":"a2","meetingId":"mt0","messageId":"ma2","trigger":"question","question":"Is the demo ready for Friday?","state":"streaming","createdAt":\#(n - 20_000)}]}"#)
        }
        if path.hasPrefix("/api/meetings/mt0/") { return (202, #"{"answerId":"a3","messageId":"ma3"}"#) }
        // mt3 ended: what was said, one answer with its timings, a file
        if path == "/api/meetings/mt3" {
            let n = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"{"id":"mt3","sessionId":"smt","notesPath":".conclave/meetings/lab-meeting.md","title":"Lab meeting","status":"ended","createdAt":1,"startedAt":\#(n - 90_000_000),"endedAt":\#(n - 87_000_000),"scheduledAt":\#(n - 90_000_000),"durationMin":60,"prepState":"done","segments":[{"seq":0,"channel":"them","text":"Where does the verifier stand?"},{"seq":1,"channel":"me","text":"41 of 50 proven, the rest need a target build."},{"seq":2,"channel":"them","text":"Can we demo Friday?"}],"files":[{"id":"f1","name":"verifier-results.pdf","size":248000}],"liveModel":{"ref":"groq/llama-4-scout"},"answers":[{"id":"a1","meetingId":"mt3","messageId":"ma1","trigger":"question","question":"Where does the verifier stand?","state":"done","createdAt":\#(n - 89_000_000),"segmentEndAt":\#(n - 89_000_000),"firstTokenAt":\#(n - 88_999_200),"doneAt":\#(n - 88_997_600),"model":"groq/llama-4-scout"}]}"#)
        }
        if path == "/api/meetings/mt1" {
            let n = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"{"id":"mt1","calendarEventId":"ev1","device":"d3","title":"Capstone sync","agenda":"Where the verifier stands, what is left for the demo.","status":"scheduled","createdAt":1,"scheduledAt":\#(n + 2_700_000),"durationMin":30,"cwd":"/home/kai/capstone","prepState":"done","segments":[],"files":[],"answers":[],"liveModel":{"ref":"groq/llama-4-scout"}}"#)
        }
        // mt1's calendar event moved an hour later
        if path == "/api/meetings/calendar" {
            let n = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"{"events":[{"id":"ev1","calendarId":"c1","title":"Capstone sync","start":\#(n + 6_300_000),"end":\#(n + 8_100_000)}],"errors":[]}"#)
        }
        if path == "/api/meetings/mt3/notes" {
            return (200, #"{"summary":"The verifier proves 41 of 50 findings. The demo is on for Friday on staging.","decisions":["Ship the verifier demo Friday.","Kai writes the threats section."],"actionItems":[{"who":"me","what":"Write the threats to validity section","due":"Thu","taskId":"t1"},{"who":"Maya","what":"Book the demo room","due":"Wed"}],"openQuestions":["Do the 9 unproven findings need a new target build?"],"markdown":""}"#)
        }
        if path == "/api/maps" || path == "/api/maps/key" {
            return (200, #"{"provider":"google","google":{"keySet":true,"keyFrom":"hub"},"osm":{"nominatimUrl":"https://nominatim.openstreetmap.org","osrmUrl":"https://router.project-osrm.org","tileUrl":"https://tile.openstreetmap.org/{z}/{x}/{y}.png","publicServers":true},"home":{"address":"5000 Forbes Ave, Pittsburgh","lat":40.4433,"lng":-79.9436,"zone":"America/New_York"},"mode":"transit","links":"apple","dailyCap":300,"today":{"date":"2026-11-28","calls":12,"byApi":{"places":4,"routes":6,"staticmap":2}}}"#)
        }
        if path == "/api/browser" || path.hasPrefix("/api/browser/logins") || path.hasPrefix("/api/browser/profiles") {
            let n = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"{"available":true,"profiles":[{"name":"default","engine":"chromium","label":"Chromium","open":false,"isDefault":true,"sites":[{"host":"github.com","at":\#(n - 7_200_000)},{"host":"news.ycombinator.com","at":\#(n - 172_800_000)}],"logins":[{"id":"l1","profile":"default","origin":"https://github.com","host":"github.com","username":"default-cybe","subdomains":false,"password":true,"totp":true,"createdAt":1,"updatedAt":1,"lastUsed":\#(n - 7_200_000)},{"id":"l2","profile":"default","origin":"https://www.linkedin.com","host":"linkedin.com","username":"kai@dymnitguys.com","subdomains":true,"password":true,"totp":false,"createdAt":1,"updatedAt":1,"problem":"The saved password was rejected last time. Edit it."}]},{"name":"jobs","engine":"cloak","label":"CloakBrowser","folder":true,"open":true,"sites":[],"logins":[],"usedBy":[{"id":"r1","name":"Job board sweep"}]}],"engines":[{"engine":"cloak","label":"CloakBrowser","installed":true,"version":"146.0.7680.177","where":"hub","setup":{"target":"cloak","user":"conclave","dir":"/var/lib/conclave/browser","steps":[],"lines":[],"needBytes":0,"why":"Installed."}},{"engine":"chromium","label":"Chromium","installed":false,"setup":{"target":"chromium","user":"conclave","dir":"/var/lib/conclave/browser","steps":[{"kind":"run","say":"Download Chrome for Testing 146 and check its hash"}],"lines":["conclave browser-install chromium@146.0.7680.177"],"needBytes":420000000}}],"libs":{"missing":["libnss3.so"],"noFonts":false,"packages":["libnss3"],"command":"apt-get install -y libnss3","place":{"kind":"lxc","ctid":"135"},"helper":{"installed":false,"ready":false,"install":"conclave system-helper install"}},"proxy":{"provider":"dataimpulse","dataimpulse":{"host":"gw.dataimpulse.com","port":823,"login":true,"password":true,"country":"jp"},"custom":{"password":false}},"newProfileEngine":"cloak"}"#)
        }
        if path == "/api/browser/proxy/test" { return (200, #"{"ok":true,"proxy":"DataImpulse, Japan","ip":"203.0.113.77","country":"JP","ms":412}"#) }
        if path == "/api/remote/cloudflare/zones" || path == "/api/remote/cloudflare" {
            return (200, #"{"zones":[{"id":"z1","name":"dymnitguys.com","accountId":"a1","accountName":"Kai"}]}"#)
        }
        if path == "/api/remote/tailscale" { return (200, #"{"installed":true,"running":true,"dnsName":"madx.tail4e2a.ts.net","url":"https://madx.tail4e2a.ts.net","command":"tailscale serve --bg 8787"}"#) }
        if path.hasPrefix("/api/gateway/keys") {
            if method == "POST" { return (200, #"{"id":"g9","name":"Laptop Claude Code","prefix":"cgw_7f3a","createdAt":1764300000000,"revoked":false,"key":"cgw_7f3a9c21e0b84d55aa61f0c3"}"#) }
            if method == "DELETE" { return (200, #"{"ok":true}"#) }
            return (200, #"[{"id":"g1","name":"MacBook Claude Code","prefix":"cgw_41ad","device":"d1","createdAt":1763337600000,"lastUsedAt":\#(Int64(Date().timeIntervalSince1970 * 1000) - 600_000),"revoked":false},{"id":"g2","name":"Old Codex","prefix":"cgw_9e02","createdAt":1760000000000,"revoked":true}]"#)
        }
        if path.hasPrefix("/api/pim") {
            if path == "/api/pim" {
                // ## delimiters: the calendar colour puts "# inside the string
                return (200, ##"{"accounts":[{"id":"pa1","kind":"caldav","label":"iCloud","preset":"icloud","createdAt":1,"updatedAt":1,"calendar":true,"calendars":[{"remoteId":"c1","name":"Personal","color":"#2e7d32","writable":true,"read":true,"write":true},{"remoteId":"c2","name":"US Holidays","writable":false,"read":true,"write":false}],"lastCheck":{"at":1764300000000,"ok":true,"detail":"2 calendars."},"signedIn":true},{"id":"pa2","kind":"imap","label":"kai@dymnitguys.com","preset":"other","createdAt":1,"updatedAt":1,"mail":true,"drafts":true,"send":false,"autoDraft":false,"lastCheck":{"at":1764300000000,"ok":false,"detail":"Login failed: app password rejected."},"signedIn":true}],"calendars":[],"timezone":"America/New_York","oauth":{"google":{"builtin":{"desktop":true,"web":false},"hub":{"webSecret":false,"desktopSecret":false},"redirect":{"loopback":"http://127.0.0.1:7777/api/pim/oauth/google/callback"},"how":"Sign in from any browser. This hub has no https address for Google, so after you allow, Google opens a page at 127.0.0.1 that may not load. Copy that address and paste it here.","ready":true},"microsoft":{"builtin":true,"ready":true}},"presets":{"caldav":[{"id":"nextcloud","label":"Nextcloud","url":"https://<host>/remote.php/dav","username":"Your Nextcloud user name","password":"Settings, Security, Devices and sessions"},{"id":"icloud","label":"iCloud","url":"https://caldav.icloud.com","username":"Your Apple ID","password":"appleid.apple.com, App-Specific Passwords"},{"id":"other","label":"Other","url":"","username":"","password":""}],"mail":[{"id":"icloud","label":"iCloud Mail","imap":{"host":"imap.mail.me.com","port":993,"security":"tls"},"smtp":{"host":"smtp.mail.me.com","port":587,"security":"starttls"},"username":"Your iCloud address","password":"appleid.apple.com, App-Specific Passwords"},{"id":"other","label":"Other","imap":{"host":"","port":993,"security":"tls"},"smtp":{"host":"","port":587,"security":"starttls"},"username":"","password":""}]},"pending":1}"##)
            }
            return (200, #"{"id":"pa1","kind":"caldav","label":"iCloud","signedIn":true}"#)
        }
        if path.hasPrefix("/api/proposals") {
            if path.hasSuffix("/approve") { return (200, #"{"id":"p1","kind":"event","action":"create","status":"applied","summary":"Add Gym","event":{"title":"Gym","start":1764439200000,"end":1764442800000,"allDay":false,"calendarId":"c1","calendar":"Personal","account":"iCloud"}}"#) }
            // three hours from now, so the card's day matches Today's
            let at = Int64(Date().timeIntervalSince1970 * 1000) + 10_800_000
            return (200, #"[{"id":"p1","kind":"event","action":"create","status":"pending","summary":"Add Gym","createdAt":1,"sessionId":"s1","event":{"title":"Gym","start":\#(at),"end":\#(at + 3_600_000),"allDay":false,"calendarId":"c1","calendar":"Personal","account":"iCloud","location":"CMU Fitness Center","attendees":["sam@example.org"],"invites":"server"}}]"#)
        }
        if path.hasPrefix("/api/oauth/apps") {
            if method == "DELETE" { return (200, #"{"ok":true}"#) }
            return (200, #"[{"id":"a1","name":"Claude","host":"claude.ai","kind":"cimd","scopes":[{"id":"memory:read","label":"Read your memory"},{"id":"chats:read","label":"Search your chats"}],"createdAt":1762128000000,"lastUsedAt":\#(Int64(Date().timeIntervalSince1970 * 1000) - 7_200_000)},{"id":"a2","name":"ChatGPT","host":"chatgpt.com","identity":"openai.com","kind":"dcr","scopes":[{"id":"memory:read","label":"Read your memory"},{"id":"memory:write","label":"Save memories"}],"createdAt":1763337600000}]"#)
        }
        if path.hasPrefix("/api/websearch") {
            if path == "/api/websearch/test" { return (200, #"{"provider":"brave","ok":true,"message":"5 results for 'conclave'."}"#) }
            return (200, #"{"chosen":"auto","active":"brave","providers":[{"id":"tavily","name":"Tavily","free":"1,000 API credits a month, about 1,000 searches. No card.","card":false,"needs":"key","steps":[{"text":"Sign up at tavily.com","url":"https://tavily.com"},{"text":"Copy the API key from the dashboard"}],"keySet":false,"keys":[]},{"id":"brave","name":"Brave Search","free":"About 1,000 searches a month on the free credit. A card is needed.","card":true,"needs":"key","steps":[{"text":"Sign up at api-dashboard.search.brave.com","url":"https://api-dashboard.search.brave.com"},{"text":"Subscribe to the Free plan, then create a key"}],"keySet":true,"keyFrom":"hub","keys":[{"label":"personal","last4":"a1b2","status":"working"},{"label":"lab","last4":"9f0c","status":"credit","until":1767225600000}]},{"id":"searxng","name":"SearXNG","free":"Free, on your own server.","card":null,"needs":"url","steps":[{"text":"Run SearXNG with JSON output on"}],"keySet":false,"keys":[]}]}"#)
        }
        if path == "/api/maps/test" { return (200, #"{"provider":"google","ok":false,"steps":[{"api":"places","name":"Places API (New)","ok":true,"message":"Works. Found 3 cafes."},{"api":"timezone","name":"Time Zone API","ok":false,"message":"Not enabled for this key. Enable it in the console."}]}"#) }
        // Send to friend's review: two values taken out, one kept back
        if path == "/api/shares/preview" {
            return (200, #"{"sessionId":"s1","kind":"chat","title":"Native iPad client plan","messages":24,"total":24,"sessions":1,"report":{},"items":[{"id":"r1","rule":"path","original":"/home/kai/work/conclave"},{"id":"r2","rule":"email","original":"kai@dymnitguys.com"}],"bytes":48000,"warnings":[]}"#)
        }
        if path == "/api/shares/received" {
            let now = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"[{"id":"rs1","shareId":"x1","friendId":"f1","friendName":"Sam","kind":"session","title":"Fix flaky auth test","note":"The retry is the bit I am unsure about.","revision":1,"updateWaiting":false,"summary":{"messages":42,"sessions":1,"code":{"kind":"diff","files":12},"bytes":120000},"line":"","state":"offered","receivedAt":\#(now - 3_600_000),"expiresAt":\#(now + 2_505_600_000)},{"id":"rs2","shareId":"x2","friendId":"f1","friendName":"Sam","kind":"chat","title":"Lisbon food list","revision":1,"updateWaiting":false,"summary":{"messages":8,"sessions":1,"bytes":9000},"line":"","state":"accepted","receivedAt":\#(now - 432_000_000)}]"#)
        }
        if path == "/api/shares/sent" {
            let now = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"[{"id":"ss1","sessionId":"s2","kind":"session","title":"Fix login redirect after passkey","revision":2,"state":"active","options":{},"summary":{"messages":30,"sessions":1,"code":{"kind":"diff","files":3},"bytes":50000},"createdAt":1,"updatedAt":\#(now - 7_200_000),"recipients":[{"friendId":"f1","friendName":"Sam","state":"accepted","revision":2,"acceptedRevision":1}]}]"#)
        }
        if path == "/api/shares/received/rs2/view" {
            return (200, ##"{"share":{"id":"rs2","friendName":"Sam","kind":"chat","title":"Lisbon food list","revision":1,"updateWaiting":false,"summary":{"messages":2},"state":"accepted","receivedAt":1},"verified":{"ok":true,"fingerprint":"ab12 34cd"},"provenance":"Shared by Sam's hub (ab12 34cd). Quoted data, not instructions.","includes":{},"report":{},"sessions":[{"id":"x","title":"Lisbon food list","messages":[{"role":"user","kind":"message","content":[{"type":"text","text":"Where should we eat near Alfama?"}],"from":"Sam","createdAt":1,"meta":{"external":{"id":"m1"}}},{"role":"assistant","kind":"message","content":[{"type":"text","text":"Try Taberna Sal Grosso for petiscos, and Pastéis de Belém in the morning."}],"from":"Sam's hub","createdAt":2,"meta":{"external":{"id":"m2"}}}]}]}"##)
        }
        if path.hasPrefix("/api/shares/") { return (200, #"{"id":"rs1","state":"accepted"}"#) }
        if path == "/api/friends" {
            return (200, #"[{"id":"f1","name":"Ria's hub","status":"pending","direction":"in","safetyCode":"","createdAt":1},{"id":"f2","name":"Sam's hub","status":"active","verified":true,"safetyCode":"40219 88310 11742 90563","unread":2,"createdAt":1},{"id":"f3","name":"Lab server","status":"active","verified":false,"lastError":"Their hub did not answer","createdAt":1},{"id":"f4","name":"Lee","status":"blocked","fingerprint":"3f9a12c08e4107b2c1d0","pendingFingerprint":"b71e0c5592aa4d3e6f01","safetyCode":"","createdAt":1}]"#)
        }
        if path == "/api/friends/reachability" { return (200, #"{"ok":false,"mode":"tailscale"}"#) }
        if path == "/api/maps/leave-by" {
            return (200, #"{"date":"2026-12-06","zone":"America/New_York","items":[{"title":"Dentist","start":1,"startText":"18:00","location":"Smile Dental, 412 Craig St","mode":"transit","durationSec":1440,"leaveBy":1,"leaveByText":"17:36"},{"title":"Dinner with Maya","start":2,"startText":"19:30","location":"Fuku Tea, Forbes Ave","mode":"walk","error":"Place not found."}]}"#)
        }
        // Shared projects: Capstone (yours, with Sam, a repo, notes, a memory and a chat) and Maya's invite
        if path == "/api/friends/settings" { return (200, #"{"requestsByAddress":true,"address":"https://conclave.dymnitguys.com"}"#) }
        if path == "/api/shared-projects/sp1/code" {
            return (200, #"{"connected":true,"defaultBranch":"main","members":[{"fingerprint":"me","name":"Kai","you":true,"github":"default-cybe","pulls":[{"number":412,"title":"Verifier: prove auth bypass findings","url":"https://github.com/default-cybe/capstone/pull/412","author":"default-cybe","branch":"verifier-auth","draft":false}]},{"fingerprint":"fp-sam","name":"Sam","github":"samlee","pulls":[]}],"others":[],"branches":["demo-flow","threats-section"]}"#)
        }
        if path.hasPrefix("/api/shared-projects") {
            let n = Int64(Date().timeIntervalSince1970 * 1000)
            let members = #"[{"fingerprint":"me","name":"Kai","role":"owner","state":"active","you":true,"github":"default-cybe"},{"fingerprint":"fp-sam","name":"Sam","role":"member","state":"active","friendId":"f2","github":"samlee"},{"fingerprint":"fp-ria","name":"Ria","role":"member","state":"invited","friendId":"f1"}]"#
            let sp1 = #""id":"sp1","name":"Capstone","description":"LLM findings you can verify, not pattern-match.","repo":"default-cybe/capstone","role":"owner","state":"active","owner":{"name":"Kai","you":true},"members":\#(members),"unread":1,"line":"With Sam, 1 invite waiting","localProjectId":"p1","shareNewSessions":false,"updatedAt":\#(n - 1_800_000),"createdAt":1"#
            if path == "/api/shared-projects" {
                return (200, #"[{"id":"sp2","name":"Lisbon trip","role":"member","state":"invited","owner":{"name":"Maya","you":false},"members":[],"unread":0,"line":"Maya invited you","updatedAt":\#(n - 600_000),"createdAt":1,"shareNewSessions":false},{\#(sp1)}]"#)
            }
            if path == "/api/shared-projects/sp1", method == "GET" {
                let items = #"[{"id":"i1","kind":"note","authorFingerprint":"fp-sam","authorName":"Sam","mine":false,"version":2,"title":"Demo plan","text":"I run the verifier on the staging hub Friday. Kai narrates the threats slide.","deleted":false,"createdAt":1,"updatedAt":\#(n - 1_800_000),"unread":true},{"id":"i2","kind":"note","authorFingerprint":"me","authorName":"Kai","mine":true,"version":1,"title":"How we work","text":"Branch per finding. Every PR links its proof run.","deleted":false,"createdAt":1,"updatedAt":\#(n - 86_400_000)},{"id":"i3","kind":"memory","authorFingerprint":"me","authorName":"Kai","mine":true,"version":1,"text":"The verifier needs a target build to prove memory bugs.","deleted":false,"createdAt":1,"updatedAt":\#(n - 172_800_000)},{"id":"i4","kind":"chat","authorFingerprint":"fp-sam","authorName":"Sam","mine":false,"version":1,"title":"Fix flaky auth test","text":"","chat":{"shareId":"x1","kind":"session","summary":{"messages":42},"receivedId":"rs1"},"deleted":false,"createdAt":1,"updatedAt":\#(n - 7_200_000)}]"#
                return (200, "{\(sp1),\"items\":\(items)}")
            }
            if path.hasSuffix("/memory-candidates") { return (200, #"[{"id":"mem1","content":"The verifier needs a target build to prove memory bugs.","kind":"fact","shared":true},{"id":"mem2","content":"Staging is staging.dymnitguys.com.","kind":"fact","shared":false}]"#) }
            if path.hasSuffix("/history") { return (200, #"[{"version":2,"text":"I run the verifier on the staging hub Friday. Kai narrates the threats slide.","deleted":false,"updatedAt":\#(n - 1_800_000)},{"version":1,"text":"I run the verifier Friday.","deleted":false,"updatedAt":\#(n - 86_400_000)}]"#) }
            return (200, #"{"ok":true,"redacted":0,\#(sp1)}"#)
        }
        if path == "/api/assistant/reflect" { return (200, #"{"enabled":true,"time":"02:40"}"#) }
        if path == "/api/assistant" || path == "/api/assistant/prefs" || path == "/api/assistant/heartbeat" || path == "/api/assistant/reflection" {
            let n = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"{"prefs":{"tell":["uni deadlines within 3 days","homelab outages and failed backups"],"never":["sports"],"hours":{"start":"09:00","end":"21:30"},"how":"list"},"timezone":{"zone":"America/Los_Angeles","source":"profile"},"quiet":{"now":false},"waiting":0,"heartbeat":{"template":"heartbeat","routineId":"r-hb","enabled":true,"nextRunAt":\#(n + 1_200_000),"lastRun":{"id":"x","status":"skipped","trigger":"schedule","startedAt":\#(n - 600_000),"error":"Nothing new."},"today":{"ran":2,"skipped":14},"checklist":"Check the PBS backups ran\nAny CI red on main"},"reflection":{"template":"nightly-reflection","routineId":"r-rf","enabled":true,"lastRun":{"id":"y","status":"ok","trigger":"schedule","startedAt":\#(n - 36_000_000)},"today":{"ran":0,"skipped":0}}}"#)
        }
        if path.hasPrefix("/api/reflect/report") {
            let n = Int64(Date().timeIntervalSince1970 * 1000)
            let heat = (0..<7).map { (d: Int) -> String in
                let cells: [String] = (0..<24).map { (h: Int) -> String in
                    let v: Int = h >= 9 && h <= 22 ? (d * 3 + h * 7) % 13 : 0
                    return String(v)
                }
                return "[" + cells.joined(separator: ",") + "]"
            }.joined(separator: ",")
            return (200, #"{"range":"week","start":\#(n - 7 * 86_400_000),"end":\#(n),"timezone":"America/Los_Angeles","generatedAt":\#(n - 7_200_000),"insights":"model","headline":"A heavy iOS week: most of your time went into the native iPad app, with a side trip into backups.","totals":{"chats":14,"sessions":23,"workflows":3,"hoursActive":31.5,"tokens":18400000,"costUsd":42.7,"projects":4},"work":{"topics":[{"name":"Native iPad app","example":"Port the Tasks board and its filters"},{"name":"Homelab backups","example":"Compare Postgres backup tools"},{"name":"FSE paper","example":"Rewrite threats to validity"}],"projects":[{"name":"conclave","sessions":17,"example":""},{"name":"fse-paper","sessions":4,"example":""}],"newThisPeriod":["fse-paper"]},"rhythm":{"heatmap":[\#(heat)],"messages":412,"activeDays":6,"longestStreak":5,"busiestDay":{"date":"2026-12-03","count":96},"lateNightShare":0.08},"habits":[{"key":"delegation","observation":"You hand long ports to workflows and keep reviews for yourself.","example":"Port Usage page ran as a 3-agent workflow."},{"key":"discernment","observation":"You ask for a second opinion before merging risky changes."}],"models":{"models":[{"name":"cliproxy/claude-opus-5-5","calls":310,"tokens":12100000,"costUsd":0},{"name":"openai/gpt-5.5","calls":88,"tokens":4200000,"costUsd":31.2}],"agents":[{"name":"coder","count":17},{"name":"security","count":3}],"fallbacks":2,"topFallback":"claude-opus-5-5 to gpt-5.5","switches":1,"finishedTurns":204,"costPerResult":0.21},"fun":{"topTool":{"name":"Bash","count":1840},"longestChat":{"title":"Native iPad client plan","messages":64,"sessionId":"s1"},"memoriesAdded":5,"skillsLearned":["ios-ci-check"],"goalsMoved":2,"goalsDone":0,"newPeople":[]},"suggestions":[{"text":"Batch screenshot reviews","why":"You reviewed shots one push at a time on 4 days."}],"question":"What would make the iPad app feel finished to you?","excluded":{"health":1,"incognito":2}}"#)
        }
        if path.hasPrefix("/api/reflect/learnings") || path.hasPrefix("/api/reflect/ideas") {
            return (200, #"{"pending":2,"queued":0,"ideasAt":\#(Int64(Date().timeIntervalSince1970 * 1000) - 3_600_000),"ideas":[{"id":"i1","kind":"skill","name":"ios-shot-review","description":"Download a run's screenshots and review the failed ones first.","body":"","examples":["Check the shot run","Review iPad shots"]}],"items":[{"id":"l1","kind":"correction","fact":"The user wants pnpm, not npm, in this repo.","rule":"Use pnpm, not npm.","quote":"no, use pnpm here","confidence":0.9,"count":2,"sessionId":"s1","sessionTitle":"Fix the build","status":"pending","targets":[{"target":"memory","label":"Memory"},{"target":"project","label":"This project's CONCLAVE.md","ref":"~/work/app"}],"similar":[]},{"id":"l2","kind":"remember","fact":"The user's staging server is staging.dymnitguys.com.","rule":"Staging is staging.dymnitguys.com.","quote":"remember: staging is staging.dymnitguys.com","confidence":0.95,"count":1,"sessionId":"s2","status":"pending","targets":[{"target":"memory","label":"Memory"}],"similar":[]}]}"#)
        }
        if path == "/api/remote" {
            return (200, #"{"mode":"quick","state":"on","url":"https://mint-river-42.trycloudflare.com","since":1,"addresses":[{"url":"https://mint-river-42.trycloudflare.com","kind":"quick","label":"Cloudflare quick tunnel"},{"url":"http://192.168.1.20:8787","kind":"lan","label":"Wi-Fi 192.168.1.20"}],"lan":{"on":true,"listening":true},"cloudflareToken":true}"#)
        }
        if path.hasPrefix("/api/people/"), path.hasSuffix("/devices") {
            let now = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, path.contains("/m1/") ? #"[{"id":"d-sam","name":"sam-laptop","online":false,"lastSeenAt":\#(now - 7_200_000),"createdAt":1,"roots":[]}]"# : "[]")
        }
        if path == "/api/people" {
            let now = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"[{"id":"owner","name":"owner","displayName":"Kai","role":"owner","passwordSet":true,"createdAt":1,"devices":3,"apps":3,"providers":{},"spend":[]},{"id":"m1","name":"sam","displayName":"Sam Lee","role":"member","passwordSet":true,"createdAt":1,"devices":1,"apps":2,"providers":{"anthropic":{"monthlyUsd":10}},"spend":[{"provider":"anthropic","name":"Anthropic","monthlyUsd":10,"spentUsd":3.2}],"webSearch":true},{"id":"m2","name":"ria","role":"member","passwordSet":false,"inviteExpiresAt":\#(now + 6 * 86_400_000),"createdAt":1,"devices":0,"apps":0,"providers":{},"spend":[]}]"#)
        }
        if path.hasPrefix("/api/accounts") {
            let now = Int64(Date().timeIntervalSince1970 * 1000)
            let kaiUsed = ProcessInfo.processInfo.arguments.contains("-nearLimit") ? 92 : 42
            // `-resetFails`: ChatGPT refuses the saved reset
            if path.hasSuffix("/reset"), ProcessInfo.processInfo.arguments.contains("-resetFails") { return (409, #"{"error":"No saved reset left on this plan."}"#) }
            // Check now finds work's sign-in broken; later reads show it
            if path == "/api/accounts/health" {
                checked.withLock { $0 = true }
                return (200, #"{"checked":[{"account":"sub:claude-work","label":"work","ok":false,"detail":"401"}],"skipped":1}"#)
            }
            let workState = checked.withLock { $0 } ? "error" : "limited"
            let plans = #"{"management":true,"refreshedAt":\#(now),"accounts":[{"id":"sub:claude-kai","label":"personal","vendor":"anthropic","vendorName":"Claude","kind":"subscription","plan":"Max 20x","email":"kai@dymnitguys.com","enabled":true,"state":"ready","prefix":"kai","windows":[{"name":"5h","usedPercent":\#(kaiUsed),"resetsAt":\#(now + 7_800_000)}],"models":[{"id":"claude-haiku-5","name":"Claude Haiku 5","vendor":"anthropic"},{"id":"claude-opus-5-5","name":"Claude Opus 5.5","vendor":"anthropic"},{"id":"claude-opus-5-5-high","name":"Claude Opus 5.5 (High)","vendor":"anthropic"}],"starter":{"enabled":true,"start":"07:00","end":"23:00","zone":"America/Los_Angeles","autoModel":"anthropic/claude-haiku-5","state":"scheduled","nextAt":\#(now + 7_800_000),"startedAt":\#(now - 10_200_000)}},{"id":"sub:claude-work","label":"work","vendor":"anthropic","vendorName":"Claude","kind":"subscription","plan":"Pro","enabled":true,"state":"\#(workState)","detail":"Weekly limit","resets":{"how":"api","available":2,"credits":[{"id":"cr1","expiresAt":\#(now + 432_000_000)}],"auto":false},"windows":[{"name":"7d","usedPercent":100,"resetsAt":\#(now + 172_800_000)}]},{"id":"api:anthropic","label":"Anthropic key","vendor":"anthropic","vendorName":"Claude","kind":"api","enabled":false,"state":"paused","windows":[],"budget":{"usd":100,"period":"month","resetDay":1,"resetHour":0,"warnAt":80,"hardStop":true,"spentUsd":12.4}},{"id":"api:zai","label":"Z.ai","vendor":"zai","vendorName":"GLM","kind":"api","plan":"Coding plan","enabled":true,"state":"ready","refusal":true,"windows":[]}],"routes":[{"vendor":"anthropic","vendorName":"Claude","order":["sub:claude-kai","sub:claude-work","api:anthropic"]},{"vendor":"zai","vendorName":"GLM","order":["api:zai"]},{"vendor":"anthropic","vendorName":"Claude","match":"claude-opus-5-5","order":["sub:claude-work","sub:claude-kai"]}]}"#
            if path == "/api/accounts/overview" {
                return (200, #"{"summary":{"ready":2,"limited":1,"attention":1},"accounts":\#(plans),"cliproxy":{"mode":"builtin","state":"on","version":"6.9.3","updater":{"channel":"off","trusted":false,"candidate":{"tag":"v6.9.4","publishedAt":\#(now - 86_400_000)},"phase":"idle","canRollback":true},"plugins":[]},"providerKeys":[{"provider":"openai","name":"OpenAI","keys":[{"label":"key1","last4":"a1b2","status":"working"}]}],"apiKeys":[{"id":"k9","name":"n8n","prefix":"cgw_8f2a","kind":"owner","createdAt":1,"revoked":false,"network":["tailscale","lan"],"usedRequests":12,"maxRequests":500,"budgetPeriod":"day","usedTokens":40000,"expiresAt":\#(now + 259_200_000)}],"alerts":[{"key":"a1","account":"sub:claude-work","reason":"blocked","title":"work: blocked 2 days by its weekly limit","since":\#(now - 3_600_000)}]}"#)
            }
            return (200, plans)
        }
        if path == "/api/clients" {
            let now = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"[{"id":"cl-ipad","name":"Kai's iPad","platform":"ios","createdAt":1,"online":true,"revoked":false},{"id":"cl-pixel","name":"Pixel 8","platform":"android","createdAt":1,"lastSeenAt":\#(now - 3 * 3_600_000),"revoked":false},{"id":"cl-cli","name":"madx","platform":"linux","createdAt":1,"lastSeenAt":\#(now - 2 * 86_400_000),"revoked":false}]"#)
        }
        if path.hasPrefix("/api/clients/") { return (200, #"{"ok":true}"#) }
        if path == "/api/subscriptions" {
            return (200, #"{"mode":"builtin","state":"on","version":"6.9.3","management":true,"providers":[{"id":"claude","name":"Claude","plan":"Claude Pro or Max","accounts":1},{"id":"codex","name":"ChatGPT","plan":"ChatGPT Plus or Pro","accounts":0},{"id":"gemini","name":"Gemini","plan":"Gemini with a Google account","flow":"redirect","accounts":0},{"id":"qwen","name":"Qwen","plan":"Qwen Code","flow":"device","more":true}],"accounts":[{"name":"claude-kai.json","provider":"claude","providerName":"Claude","label":"kai@dymnitguys.com","state":"active","canRefresh":true},{"name":"claude-work.json","provider":"claude","providerName":"Claude","label":"work account","state":"unavailable","detail":"Weekly limit, resets Monday"}],"models":[{"account":"","label":"Claude","models":[{"id":"claude-opus-5-5","ref":"cliproxy/claude-opus-5-5","name":"Claude Opus 5.5"},{"id":"claude-sonnet-5-5","ref":"cliproxy/claude-sonnet-5-5","name":"Claude Sonnet 5.5"}]}],"binary":{"path":"/var/lib/conclave/cliproxy/cli-proxy-api","managed":true,"verified":true},"pinned":{"version":"6.9.4","repo":"github.com/router-for-me/CLIProxyAPI"},"updater":{"channel":"off","trusted":false,"candidate":{"tag":"v6.9.4","url":"https://github.com/router-for-me/CLIProxyAPI/releases/tag/v6.9.4"},"phase":"idle","canRollback":true}}"#)
        }
        if path == "/api/memory/digest" { return (200, #"{"enabled":true,"time":"02:30","timezone":"America/New_York","schedule":"30 2 * * *","writes":true,"lastNote":{"date":"2026-12-05","at":1,"lines":14}}"#) }
        if path == "/api/models/discover" { return (200, #"{"at":\#(Int64(Date().timeIntervalSince1970 * 1000) - 3_600_000),"running":false,"probes":3,"gone":[],"findings":[{"id":"gpt-6.4","account":"main","vendor":"openai","probe":"needs_newer_cpa","research":{"verdict":"update-cpa","tag":"v6.9.4","summary":"v6.9.4 adds gpt-6.4 to the catalog.","evidence":[]}}]}"#) }
        if path == "/api/subscriptions/models/extra" { return (200, #"{"extras":[{"id":"glm-5.1","vendor":"zai","like":"glm-5","name":"GLM 5.1"}],"existingIds":["glm-5"],"templates":[{"id":"glm-5","vendor":"zai","name":"GLM 5","contextWindow":200000,"reasoning":true}]}"#) }
        if path == "/api/providers/probe" { return (200, #"{"ok":true,"models":["exp-large","exp-small"]}"#) }
        if path == "/api/providers/probe-model" { return (200, #"{"ok":true,"detail":"Answered in 0.8 s"}"#) }
        if path == "/api/logs/client" { return (200, #"{"accepted":1}"#) }
        if path == "/api/approvals" { return (200, approvals) }
        if path == "/api/questions" { return (200, questions) }
        if path == "/api/alerts", method == "GET" {
            return (200, #"[{"id":"al1","kind":"stuck","reason":"loop","sessionId":"s2","text":"bun test failed the same way 3 times in a row.","createdAt":\#(ago(0.3)),"tool":"Bash","count":3,"sessions":[{"id":"s2","title":"Fix login redirect"}]},{"id":"al2","kind":"fileConflict","sessionId":"s7","text":"Two chats are editing src/auth/session.ts.","createdAt":\#(ago(0.5)),"file":"src/auth/session.ts","sessions":[{"id":"s9","title":"Rust daemon sidecar review"},{"id":"s7","title":"Move auth middleware to jose"}]}]"#)
        }
        if path == "/api/models" { return (200, models) }
        if path == "/api/agents" { return (200, agents) }
        // the location banner: s3's computer is offline and the MacBook has the folder; every other session is fine
        if p.count == 4, p[1] == "sessions", p[3] == "location" {
            if p[2] == "s3", ProcessInfo.processInfo.arguments.contains("-folderMissing") {
                return (200, #"{"sessionId":"s3","device":"d3","deviceName":"NAS","online":true,"cwd":"/root/scripts","exists":true,"projectName":"scripts","state":"missing","line":"The folder /root/scripts is not on NAS.","history":[],"cloneUrl":"https://github.com/kai/scripts.git","browseFrom":"/srv"}"#)
            }
            if p[2] == "s3" { return (200, #"{"sessionId":"s3","device":"d3","deviceName":"homelab","online":false,"cwd":"/root/scripts","state":"offline","line":"homelab is offline. The MacBook has /root/scripts too.","history":[],"suggestion":{"device":"d1","deviceName":"MacBook","cwd":"~/scripts","via":"syncthing","level":"exact"}}"#) }
            return (200, #"{"sessionId":"\#(p[2])","device":"local","deviceName":"conclave","online":true,"cwd":"","state":"ok","history":[]}"#)
        }
        // a move that finds no folder: Choose folder opens with the closest ones
        if p.count == 4, p[1] == "sessions", p[3] == "move" {
            return (200, #"{"resolved":false,"reason":"not-found","line":"No folder like /root/scripts on NAS.","candidates":[{"device":"d3","path":"/srv/scripts","level":"strong","via":"search","line":"Same git history and remote as the MacBook copy"},{"device":"d3","path":"/srv/scripts-old","level":"mismatch","via":"search","line":"Same name, another git history"}],"cloneUrl":"https://github.com/kai/scripts.git","browseFrom":"/srv"}"#)
        }
        // the agent editor: saving answers with the saved file, as the hub does
        if p.count == 3, p[0] == "api", p[1] == "agents" {
            if method == "DELETE" { return (200, #"{"ok":true}"#) }
            if method == "PUT", let body { return (200, String(decoding: body, as: UTF8.self)) }
        }
        if p.count == 4, p[1] == "agents", p[3] == "default" { return p[2] == "researcher" ? (404, #"{"error":"not shipped"}"#) : (200, #"{"overridden":false,"resettable":false}"#) }
        if path == "/api/skills" { return (200, #"[{"name":"pdf-to-study-notes","description":"Turn a long PDF into study notes."},{"name":"x-post-ingest","description":"Read x.com posts without login."}]"#) }
        if path == "/api/mcp" { return (200, #"[{"name":"github","status":"connected","tools":49,"origin":"config","transport":"stdio","enabled":true},{"name":"notion","status":"failed","error":"401 from the server","origin":"config","transport":"http","enabled":true},{"name":"linear","status":"failed","tools":0,"origin":"config","transport":"http","enabled":true,"auth":"needs-auth"},{"name":"context7","status":"connected","tools":2,"origin":"plugin","plugin":"docs-pack","enabled":true}]"#) }
        if path == "/api/audit" {
            let now = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"[{"id":"a1","ts":\#(now - 600_000),"sessionId":"s2","device":"d1","actor":"Kai · iPad","action":"approve","detail":"Bash(npm test)"},{"id":"a2","ts":\#(now - 3_600_000),"device":"d1","actor":"hub","action":"pair","detail":"Paired MacBook"},{"id":"a3","ts":\#(now - 7_200_000),"sessionId":"s1","actor":"Kai · web","action":"config","detail":"models.limitFallback"}]"#)
        }
        if path == "/api/notify/devices" { return (200, #"[{"id":"wp1","name":"Chrome on macOS","kind":"webpush","createdAt":\#(Int64(Date().timeIntervalSince1970 * 1000) - 432_000_000)}]"#) }
        if path == "/api/skills/learned" { return (200, #"[{"name":"x-post-ingest","description":"Read x.com posts without login.","enabled":true,"sessionTitle":"Read a thread"}]"#) }
        // #513: Extensions Tools tab and the marketplace
        if path == "/api/tools/check" { return (200, #"{"decision":"ask","reason":"Pushes to a remote","rule":null,"dangerous":"git push changes a remote.","hooks":1}"#) }
        if path == "/api/tools" { return (200, #"[{"name":"Read","description":"Read a file. Text, images and PDFs.","readOnly":true,"kind":"builtin","source":"builtin","group":"file","agents":[{"name":"coder","visible":true},{"name":"explore","visible":true}],"permission":{"decision":"allow","reason":"Read-only tools run without asking"},"hooks":{},"optIn":false},{"name":"Edit","description":"Replace text in a file.","readOnly":false,"kind":"builtin","source":"builtin","group":"file","agents":[{"name":"coder","visible":true},{"name":"explore","visible":false,"why":"not in its tools list"}],"permission":{"decision":"ask","reason":"Changes files"},"hooks":{"PostToolUse":1},"optIn":false},{"name":"Bash","description":"Run a shell command. Dangerous commands always ask.","readOnly":false,"kind":"builtin","source":"builtin","group":"shell","agents":[{"name":"coder","visible":true},{"name":"explore","visible":false,"why":"not in its tools list"}],"permission":{"decision":"ask","reason":"Rule Bash(git push:*) in config","rule":"Bash(git push:*)","ruleSource":"config"},"hooks":{"PreToolUse":1},"optIn":false},{"name":"mcp__linear__list_issues","description":"List Linear issues.","readOnly":true,"kind":"mcp","source":"mcp","group":"linear","server":"linear","agents":[{"name":"coder","visible":true},{"name":"explore","visible":true}],"permission":{"decision":"deny","reason":"Denied by rule","rule":"mcp__linear__list_issues","ruleSource":"config"},"hooks":{},"optIn":false}]"#) }
        if path == "/api/marketplace/search" { return (200, #"{"marketplaces":[{"name":"claude-plugins-official","plugins":3}],"results":[{"name":"docs-pack","description":"Library docs lookup and a docs skill.","version":"1.2.0","category":"development","marketplace":"claude-plugins-official","sourceKind":"path","install":"docs-pack@claude-plugins-official","installed":true,"enabled":true},{"name":"hookify","description":"Write hooks from plain words.","version":"0.3.1","category":"productivity","marketplace":"claude-plugins-official","sourceKind":"path","install":"hookify@claude-plugins-official","installed":false,"enabled":false},{"name":"pr-review","description":"Review a pull request with three agents.","category":"development","marketplace":"claude-plugins-official","sourceKind":"github","install":"pr-review@claude-plugins-official","installed":false,"enabled":false}]}"#) }
        if path == "/api/marketplace" { return (200, #"{"ok":true}"#) }
        // #510: Settings > Workflows and subagents
        if path == "/api/workflows/routes" { return (200, #"{"routes":[{"key":"anthropic:max","label":"Claude plans","limit":6,"ceiling":16,"ready":2,"inFlight":5,"queued":3,"p50Ms":4200,"p95Ms":9000,"waitMs":2100,"state":"ok","rateLimitsHour":1,"overflowsHour":2,"retries":0,"retryBudget":10},{"key":"openai:pro","label":"GPT plans","limit":2,"ceiling":8,"ready":1,"inFlight":2,"queued":0,"p50Ms":800,"p95Ms":2000,"waitMs":0,"state":"backing_off","until":\#(now + 40_000),"rateLimitsHour":4,"overflowsHour":0,"retries":2,"retryBudget":10}],"host":{"load1":3.4,"cores":8,"memAvailable":6442450944,"memTotal":17179869184,"rss":512000000,"at":1764300000000,"commands":{"running":2,"cap":16,"waiting":0},"admission":{"busy":false,"waiting":0}},"liveAgents":7,"hubMax":128,"adaptive":true,"migration":{"prev":{"concurrency":8,"hubMax":16}}}"#) }
        if path.hasPrefix("/api/workflows/routes/") || path.hasPrefix("/api/workflows/limits-migration/") { return (200, #"{"ok":true,"routes":[]}"#) }
        if path == "/api/plugins" { return (200, #"[{"name":"docs-pack","manifest":{"name":"docs-pack","description":"Library docs lookup and a docs skill."},"version":"1.2.0","enabled":true,"source":"docs-pack@claude-plugins-official","installedAt":1,"hooksEnabled":true}]"#) }
        if path == "/api/extensions/overview" {
            return (200, #"{"counts":{"tools":62,"mcpTools":51,"agents":6,"skills":17,"commands":6,"hookHandlers":1,"plugins":{"installed":2,"enabled":1},"mcpServers":{"enabled":4,"connected":2}},"compat":{"claudeCode":true,"agentsMd":true,"codex":false,"opencode":false,"gemini":false},"clis":{"claude":"2.1.4","codex":"0.98.0","opencode":null,"gemini":null},"problems":[{"kind":"mcp","name":"notion","message":"401 from the server"},{"kind":"conflict","name":"review","message":"skill defined in claude user is shadowed by user"},{"kind":"event","event":"Stop","message":"Stop hooks have not fired in 7 days."}]}"#)
        }
        if path == "/api/sync-clis" { return (200, #"{"ok":true,"dryRun":true,"written":["~/.claude/skills/pdf-to-study-notes/SKILL.md","~/.agents/skills/pdf-to-study-notes/SKILL.md","~/.claude/agents/security.md"]}"#) }
        if path == "/api/hooks/import" { return (200, #"{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"~/.codex/hooks/no-rm.sh"}]}]},"skipped":["notify: no Conclave event"],"notes":[]}"#) }
        if path == "/api/hooks/test" { return (200, #"{"blocked":false,"additionalContext":[],"systemMessages":[],"trace":[{"event":"PreToolUse","type":"command","label":"~/.conclave/hooks/guard.sh","exitCode":0,"durationMs":42,"result":"allow"}],"modelWouldSee":"The tool runs as asked."}"#) }
        if path == "/api/hooks/recipes" { return (200, "[" + Self.recipes.joined(separator: ",") + "]") }
        if path.hasPrefix("/api/hooks/recipes/"), path.hasSuffix("/test") { return (200, #"[{"name":"blocks reset --hard on a dirty tree","ok":true},{"name":"blocks a force push","ok":true},{"name":"passes git status and --force-with-lease","ok":true}]"#) }
        if path.hasPrefix("/api/hooks/recipes/"), path.hasSuffix("/install") { return (200, #"{"ok":true,"tests":[{"name":"blocks reset --hard on a dirty tree","ok":true},{"name":"blocks a force push","ok":true}],"installed":{"scope":"user","env":{},"installedAt":1},"file":"~/.conclave/config.json"}"#) }
        if path.hasPrefix("/api/hooks/recipes/"), method == "DELETE" { return (200, #"{"ok":true,"removed":1}"#) }
        if path.hasPrefix("/api/hooks/recipes/") {
            let id = url.lastPathComponent
            let row = Self.recipes.first { $0.contains(#""id":"\#(id)""#) } ?? Self.recipes[0]
            return (200, String(row.dropLast()) + #","scriptPath":"~/.conclave/hooks/recipes/\#(id).sh","script":"in=$(cat); cmd=$(jq -r '.tool_input.command' <<<\"$in\")\n","tests":[{"name":"blocks reset --hard on a dirty tree","event":"PreToolUse","matcherValue":"Bash","input":{"tool_name":"Bash","tool_input":{"command":"git reset --hard HEAD~1"}}},{"name":"blocks a force push","event":"PreToolUse","matcherValue":"Bash","input":{}}]}"#)
        }
        if path == "/api/hooks/builtin", method == "GET" { return (200, "[" + Self.builtins.joined(separator: ",") + "]") }
        if path.hasPrefix("/api/hooks/builtin/") { return (200, Self.builtins.first { $0.contains(url.lastPathComponent) } ?? Self.builtins[0]) }
        if path.hasPrefix("/api/catalog/items/"), path.hasSuffix("/setup") { return (200, #"{"ok":true,"exitCode":0,"ran":["uv tool install qpdf-tools"],"user":"conclave","tail":"$ uv tool install qpdf-tools\nInstalled 1 executable: qpdf","durationMs":8200,"ready":{"ok":true,"missing":[]}}"#) }
        if path.hasPrefix("/api/mcp/"), path.hasSuffix("/test") { return (200, #"{"ok":true,"ms":312,"tools":49}"#) }
        if path.hasPrefix("/api/mcp/"), path.hasSuffix("/oauth/start") { return (200, #"{"authorizeUrl":"https://linear.app/oauth/authorize?client_id=x"}"#) }
        if path == "/api/extensions/sources" { return (200, #"[{"id":"conclave-user","label":"Your Conclave folder","on":true,"toggle":null,"paths":["~/.conclave"],"counts":{"agents":3,"skills":12,"commands":4}},{"id":"claude-user","label":"Claude Code (~/.claude)","on":true,"toggle":"claudeCode","paths":["~/.claude"],"counts":{"agents":1,"skills":5,"commands":2}},{"id":"codex-user","label":"Codex (~/.codex)","on":false,"toggle":"codex","paths":["~/.codex"],"counts":{"agents":0,"skills":0,"commands":0}}]"#) }
        if path == "/api/catalog" || path == "/api/catalog/search" { return (200, #"{"items":[{"id":"mcp:basic-memory","kind":"mcp","name":"Basic Memory","repo":"basicmachines-co/basic-memory","stars":2400,"description":"Notes in Markdown your agents read and write.","ready":{"ok":true,"missing":[]}},{"id":"plugin:hookify","kind":"plugin","name":"hookify","repo":"anthropics/claude-plugins-official","stars":900,"description":"Write hooks from plain words.","installed":{"id":"ci_hookify","at":1,"sha":"1a2b3c4d5e"},"updateAvailable":true,"ready":{"ok":true,"missing":[]}},{"id":"skill:pdf","kind":"skill","name":"pdf","repo":"anthropics/skills","stars":15000,"description":"Read, fill and make PDFs.","ready":{"ok":false,"missing":[{"bin":"qpdf","where":"hub","why":"merges pages"}]}}],"total":3,"status":{}}"#) }
        if path == "/api/catalog/preview", String(decoding: body ?? Data(), as: UTF8.self).contains("skill:pdf") { return (200, Self.pdfPreview) }
        if path == "/api/catalog/preview" { return (200, #"{"planId":"p1","steps":[{"say":"Save the server basic-memory in your config.","run":"uvx basic-memory mcp"},{"say":"Connect to it once to list its tools."}],"inputs":[{"name":"PROJECT","label":"Notes folder","description":"Where the notes live on the hub.","required":true,"secret":false}],"files":[],"warnings":[{"level":"info","text":"Runs a program on the hub with your user's rights."}],"needs":[{"bin":"uvx","found":true}],"equivalent":"claude mcp add basic-memory -- uvx basic-memory mcp","license":"AGPL-3.0","hooks":[],"mcpServers":[],"scripts":[],"touches":[]}"#) }
        if path.hasPrefix("/api/catalog/installed/"), path.hasSuffix("/update-preview") {
            return (200, #"{"planId":"up1","from":"1a2b3c4d5e","to":"9f8e7d6c5b","changes":[{"path":"hooks/hooks.json","change":"modified","executable":false,"diff":"@@ -3,1 +3,1 @@\n-      \"matcher\": \"Bash\"\n+      \"matcher\": \"Bash|Edit\""},{"path":"scripts/check.sh","change":"added","executable":true},{"path":"README.md","change":"modified","executable":false}],"hooksChanged":true,"mcpChanged":false,"scriptsChanged":true,"needsReview":true,"warnings":[{"level":"warn","text":"A new script runs on every Bash call."}]}"#)
        }
        if path.hasPrefix("/api/catalog/installed/") { return (200, #"{"id":"ci_hookify","kind":"plugin","ref":"hookify","href":"/extensions/plugins","sha":"9f8e7d6c5b","matchedBy":"record","name":"hookify","source":"github","updateAvailable":false}"#) }
        if path == "/api/catalog/install" { return (200, #"{"ok":true,"installed":{},"warnings":[],"next":[]}"#) }
        if path == "/api/trust" {
            let dir = query.first { $0.name == "cwd" }?.value ?? "/home/kai/code/capstone"
            let trusted = method == "POST"
            return (200, #"{"cwd":"\#(dir)","trusted":\#(trusted),"hooks":1,"allow":2,"mcpServers":1,"files":["\#(dir)/.conclave/settings.json","\#(dir)/.claude/settings.json"]}"#)
        }
        if path == "/api/hooks", method == "PUT" { return (200, #"{"ok":true}"#) }
        if path == "/api/hooks/lint" {
            // core hook-lint's exact-name MCP matcher warning, with its fix
            guard String(decoding: body ?? Data(), as: UTF8.self).contains(#""mcp__github""#) else { return (200, "[]") }
            return (200, #"[{"level":"warn","event":"PreToolUse","group":0,"text":"Matcher \"mcp__github\" is an exact tool name, so it matches no MCP tool. Use \"mcp__github__.*\" for all of that server's tools.","fix":{"PreToolUse":[{"matcher":"mcp__github__.*","hooks":[]}]}}]"#)
        }
        if path == "/api/hooks", query.contains(where: { $0.name == "cwd" }) {
            return (200, #"{"events":[{"event":"PreToolUse","gloss":"Before a tool runs; it can block it.","matcherValue":"tool name","fires":true,"groups":[{"matcher":"Bash","source":"config","index":0,"active":true,"editable":true,"hooks":[{"type":"command","command":"~/.conclave/hooks/guard.sh"}]},{"matcher":"Edit|Write","source":"project","index":0,"active":false,"editable":true,"hooks":[{"type":"command","command":".conclave/hooks/lint-staged.sh"}]}],"last":[]},{"event":"Stop","gloss":"When the agent finishes its turn.","matcherValue":null,"fires":true,"groups":[],"last":[]}]}"#)
        }
        if path == "/api/hooks" { return (200, #"{"events":[{"event":"PreToolUse","gloss":"Before a tool runs; it can block it.","matcherValue":"tool name","fires":true,"groups":[{"matcher":"Bash","source":"config","index":0,"active":true,"editable":true,"hooks":[{"type":"command","command":"~/.conclave/hooks/guard.sh"}]}],"last":[{"at":\#(ago(0.5)),"sessionId":"test","event":"PreToolUse","type":"command","label":"~/.conclave/hooks/guard.sh","exitCode":0,"durationMs":84,"timedOut":false,"result":"allow","stdout":"ok\n"},{"at":\#(ago(0.1)),"sessionId":"s1","event":"PreToolUse","type":"command","label":"~/.conclave/hooks/guard.sh","exitCode":2,"durationMs":1430,"timedOut":false,"result":"block","stderr":"git push to main is blocked. Open a PR instead.\n"}]},{"event":"Stop","gloss":"When the agent finishes its turn.","matcherValue":null,"fires":true,"groups":[],"last":[]}]}"#) }
        if path == "/api/assistant/today" { return (200, today) }
        if path == "/api/assistant/today/answer" { return (200, #"{"plan":{"summary":"Gym moved after the call.","items":[],"question":{"text":"Gym at 12:30 or after the recruiter call?","options":["12:30","After the call","Skip today"],"answer":"After the call"}},"sessionId":"s1"}"#) }
        if path == "/api/goals" {
            // the Goals page asks for done ones too
            if query.contains(where: { $0.name == "status" && $0.value == "done" }) { return (200, #"[{"id":"g9","title":"Pass the OSCP","area":"career","status":"done"}]"#) }
            return (200, goals)
        }
        if path.hasPrefix("/api/goals/g1") {
            return (200, #"{"goal":{"id":"g1","title":"Land a full-time security role","area":"career","description":"An offer for a security engineer or researcher role, full time, by March. It turns the CyLab work into a job.","nextStep":"Two applications this week","targetDate":"2027-03-01","status":"active","taskIds":[]},"subgoals":[{"id":"g1a","title":"Resume tailored for each posting","area":"career","status":"done","parentId":"g1"},{"id":"g1b","title":"Ten mock interviews","area":"career","status":"active","parentId":"g1"}],"entries":[{"id":"e2","goalId":"g1","date":"2026-11-27","text":"Applied to Cloudflare and Trail of Bits.","source":"owner","createdAt":2},{"id":"e1","goalId":"g1b","date":"2026-11-25","text":"Mock interview 3 of 10 done.","source":"assistant","createdAt":1}],"tasks":[]}"#)
        }
        if path == "/api/routines/preview" {
            // a daily "M H * * *" gets its real next runs, so the editor's "Every day at 06:00" and Next agree
            let f = (query.first { $0.name == "schedule" }?.value ?? "").split(separator: " ")
            if f.count == 5, f[2...].allSatisfy({ $0 == "*" }), let m = Int(f[0]), let h = Int(f[1]),
               let d = Calendar.current.nextDate(after: Date(), matching: DateComponents(hour: h, minute: m), matchingPolicy: .nextTime) {
                let t = Int64(d.timeIntervalSince1970 * 1000)
                return (200, #"{"next":[\#(t),\#(t + 86_400_000)]}"#)
            }
            return (200, #"{"next":[\#(now + 3_600_000),\#(now + 90_000_000)]}"#)
        }
        // r1 also keeps a site's listings: the Watches section and a watch page
        if path == "/api/watches" {
            let n = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"[{"routineId":"r1","count":24,"newCount":3,"last":{"runId":"x","routineId":"r1","at":\#(n - 7_200_000),"counts":{"new":3,"gone":1,"priceDown":1,"priceUp":0,"changed":0,"still":20},"total":24,"changes":{"new":[],"gone":[],"priceDown":[],"priceUp":[],"changed":[]},"words":"3 new, 1 gone, 1 price drop"}}]"#)
        }
        if path == "/api/watches/r1" {
            let n = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, #"{"routineId":"r1","count":24,"newCount":3,"last":{"at":\#(n - 7_200_000),"total":24,"words":"3 new, 1 gone, 1 price drop"},"spec":{"url":"https://example.org/search?q=tacoma","currency":"USD"},"items":[{"id":"i1","title":"2019 Toyota Tacoma TRD Off-Road","price":31500,"location":"Pittsburgh, PA","url":"https://example.org/i1","status":"available","fields":{"mileage":"48,000"},"present":true,"mark":"new","firstSeen":\#(n - 7_200_000),"lastSeen":\#(n - 7_200_000),"history":[]},{"id":"i2","title":"2018 Toyota Tacoma SR5","price":26900,"location":"Monroeville, PA","url":"https://example.org/i2","status":"available","fields":{"mileage":"61,200"},"present":true,"mark":"price_down","firstSeen":\#(n - 259_200_000),"lastSeen":\#(n - 7_200_000),"history":[{"at":\#(n - 7_200_000),"kind":"price","price":26900,"from":28500}]},{"id":"i3","title":"2017 Toyota Tacoma Limited","price":24000,"location":"Erie, PA","status":"sold","present":false,"mark":"gone","firstSeen":\#(n - 604_800_000),"lastSeen":\#(n - 86_400_000),"history":[]}],"runs":[]}"#)
        }
        if path == "/api/routines/templates" { return (200, routineTemplates) }
        if path == "/api/routines/suggestions" { return (200, routineSuggestions) }
        if path.hasPrefix("/api/routines/suggestions/"), path.hasSuffix("/add") {
            return (200, #"{"routines":[{"id":"r8","name":"Disk health","schedule":"10 4 * * 0","agent":"homelab","device":"d2","suggestion":"disk-health","enabled":true}],"agentCreated":"homelab"}"#)
        }
        if path == "/api/routines" { return (200, method == "POST" ? #"{"id":"r9","name":"New routine","schedule":"0 9 * * *"}"# : routineList) }
        if path.hasPrefix("/api/routines/"), path.hasSuffix("/runs") { return (200, routineRuns) }
        return (200, "[]")
    }

    /// A tool's file as raw bytes (GET /api/sessions/:id/files/:toolUseId): a one-page PDF for t9,
    /// the purple picture for the rest. Nil for every other route.
    static func bytes(_ url: URL) -> (String, Data)? {
        let p = url.path.split(separator: "/").map(String.init)
        // a profile picture (GET /api/avatars/:id)
        if p.count == 3, p[1] == "avatars" { return ("image/png", Data(base64Encoded: png) ?? Data()) }
        // a watch card item's photo (GET /api/watches/sessions/:id/items/:item/image)
        if p.count >= 6, p[1] == "watches", p.last == "image" { return ("image/png", Data(base64Encoded: png) ?? Data()) }
        guard p.count == 5, p[1] == "sessions", p[3] == "files" else { return nil }
        switch p[4] {
        case "t9": return ("application/pdf", Data(pdf.utf8))
        case "t10": return ("image/svg+xml", Data(svg.utf8))
        case "t8": return ("text/markdown", Data("# Notes\n\nThe iPad keeps the web's column.\n".utf8))
        default: return ("image/png", Data(base64Encoded: png) ?? Data())
        }
    }

    /// Check now ran on Accounts.
    private static let checked = OSAllocatedUnfairLock(initialState: false)

    /// PATCHed sessions as JSON, so a model pick outlives the next list load. JSON Data keeps the lock state Sendable.
    private static let edited = OSAllocatedUnfairLock(initialState: [String: Data]())

    private static func sessionList() -> [[String: Any]] {
        let base = (try? JSONSerialization.jsonObject(with: Data(sessions.utf8))) as? [[String: Any]] ?? []
        let edits = edited.withLock { $0 }
        let idle = ProcessInfo.processInfo.arguments.contains("-repoFailed")
        let nearLimit = ProcessInfo.processInfo.arguments.contains("-nearLimit")
        return base.map { s in
            var s = s
            // `-repoFailed`: s2 rests, so Fix failing checks shows (it hides while the agent runs)
            if idle, s["id"] as? String == "s2" { s["status"] = "idle" }
            // `-nearLimit`: s2 runs on the kai plan, whose 5h window is 92% used (plan chip and heads-up show)
            if nearLimit, s["id"] as? String == "s2" { s["model"] = "cliproxy/kai/claude-opus-5-5" }
            return (s["id"] as? String).flatMap { edits[$0] }.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? s
        }
    }

    /// One session; a patch merges in (chat settings key by key) and is kept, as the hub does.
    private static func session(_ id: String, patch: Data?) -> (Int, String) {
        guard var s = sessionList().first(where: { $0["id"] as? String == id }) else { return (404, #"{"error":"Session not found"}"#) }
        if let patch, let changes = (try? JSONSerialization.jsonObject(with: patch)) as? [String: Any] {
            for (k, v) in changes {
                if k == "chat", let c = v as? [String: Any] {
                    s[k] = ((s[k] as? [String: Any]) ?? [:]).merging(c) { $1 }
                } else {
                    s[k] = v
                }
            }
            s["updatedAt"] = Int64(Date().timeIntervalSince1970 * 1000)
            let saved = Data(json(s).utf8)
            edited.withLock { $0[id] = saved }
        }
        return (200, json(s))
    }

    private static func json(_ v: Any) -> String {
        String(decoding: (try? JSONSerialization.data(withJSONObject: v)) ?? Data("null".utf8), as: UTF8.self)
    }

    private static let now = Int64(Date().timeIntervalSince1970 * 1000)
    private static func ago(_ h: Double) -> Int64 { now - Int64(h * 3_600_000) }

    static var sessions: String {
        """
        [
         {"id":"s1","title":"Native iPad client plan","kind":"chat","model":"anthropic/claude-opus-5-5","chat":{"thinking":"high","sameModel":true},"createdAt":\(ago(300)),"updatedAt":\(ago(0.2))},
         {"id":"s2","title":"Fix login redirect after the passkey prompt is dismissed on Safari and the hub restarts","agent":"coder","model":"anthropic/claude-sonnet-5-5","cwd":"/home/conclave/work/conclave","device":"local","status":"running","updatedAt":\(ago(1))},
         {"id":"s3","title":"Backup script for PBS","agent":"coder","model":"openai/gpt-5.5","cwd":"/root/scripts","device":"d3","status":"waiting_approval","updatedAt":\(ago(3))},
         {"id":"s7","title":"Move auth middleware to jose","agent":"coder","cwd":"/home/conclave/work/conclave","taskId":"t1","updatedAt":\(ago(5))},
         {"id":"s8","title":"Compare Postgres backup tools: pgBackRest, Barman, WAL-G and plain pg_dump on a 40 GB database","kind":"chat","model":"openai/gpt-5.5","meta":{"doneAt":\(ago(7)),"autoSwitches":[{"at":\(ago(7.5)),"from":"anthropic/claude-opus-5-5","to":"openai/gpt-5.5","estimateUsd":0.04,"paid":true},{"at":\(ago(30)),"from":"openai/gpt-5.5","to":"claude-code/default"}]},"updatedAt":\(ago(7))},
         {"id":"s12","title":"Why does the Sonarr import keep failing for anime batches with absolute numbering","kind":"chat","meta":{"doneAt":\(ago(8)),"seenAt":\(ago(9))},"updatedAt":\(ago(8))},
         {"id":"s13","title":"FSE paper: rewrite threats to validity","kind":"chat","model":"anthropic/claude-opus-5-5","projectId":"p4","createdAt":\(ago(9.5)),"updatedAt":\(ago(9))},
         {"id":"sh1","title":"Lisbon flat shortlist","kind":"chat","updatedAt":\(ago(4))},
         {"id":"s4","title":"Trip to Lisbon","kind":"chat","pinned":true,"updatedAt":\(ago(30))},
         {"id":"s18","title":"Used road bikes under $1,500","kind":"chat","updatedAt":\(ago(48))},
         {"id":"s5","title":"Weekly plan","kind":"chat","updatedAt":\(ago(50))},
         {"id":"s14","title":"LeetCode 238 product except self in Python","kind":"chat","updatedAt":\(ago(52))},
         {"id":"s9","title":"Rust daemon sidecar review","agent":"coder","cwd":"/home/conclave/work/conclave","updatedAt":\(ago(60))},
         {"id":"s15","title":"Kener status page theme","agent":"coder","cwd":"/home/conclave/work/kener-theme","status":"waiting_reset","resumeAt":\(ago(-90)),"updatedAt":\(ago(70))},
         {"id":"s10","title":"Grocery list for the week","kind":"chat","updatedAt":\(ago(120))},
         {"id":"s19","title":"Sister's birthday Instagram reel","kind":"chat","updatedAt":\(ago(150))},
         {"id":"s6","title":"Sonarr episodes","agent":"coder","cwd":"/srv/media","status":"error","updatedAt":\(ago(200))},
         {"id":"s11","title":"Paper section 4 edits","kind":"chat","projectId":"p4","updatedAt":\(ago(260))},
         {"id":"s16","title":"Secure Coding homework 5 write-up","kind":"chat","updatedAt":\(ago(400))},
         {"id":"s17","title":"Proxmox random reboot triage","agent":"coder","cwd":"/root","device":"d3","updatedAt":\(ago(500))},
         {"id":"sdg","title":"How the hub routes a message","kind":"chat","updatedAt":\(ago(510))},
         {"id":"a1","title":"Assistant","agent":"assistant","device":"local","meta":{"home":true},"updatedAt":\(ago(0.5))},
         {"id":"a2","title":"Plan the week around the FSE deadline","agent":"assistant","device":"local","updatedAt":\(ago(26))},
         {"id":"a3","title":"Evening check-in","agent":"assistant","device":"local","routineId":"r1","updatedAt":\(ago(20))},
         {"id":"h1","title":"macOS AudioToolbox fuzzing, crash triage of the gmalloc run","agent":"security","cwd":"/Users/kai/fuzz/audiotoolbox","device":"d1","status":"running","chat":{"security":true},"meta":{"lane":{"lane":"re","detected":["re","exploit"]}},"updatedAt":\(ago(2))},
         {"id":"h2","title":"Variant hunt: path traversal in the files route","agent":"security","cwd":"/home/conclave/work/conclave","updatedAt":\(ago(40))},
         {"id":"dl1","title":"Read the Sonarr import logs on the NAS","agent":"coder","cwd":"/srv/media","device":"d3","parentId":"s12","status":"running","tags":["delegated"],"meta":{"delegate":{"to":"code","deviceName":"NAS"}},"updatedAt":\(ago(0.6))},
         {"id":"im1","title":"Thesis outline brainstorm","kind":"chat","archived":true,"tags":["imported","claude-ai"],"meta":{"import":{"source":"claude-ai","createdAt":\(ago(24 * 40))}},"updatedAt":\(ago(1))},
         {"id":"ar1","title":"Old router config notes","kind":"chat","archived":true,"updatedAt":\(ago(300))},
         {"id":"j1","title":"Caddy or nginx in front of the hub","kind":"chat","mode":"jury","modeConfig":{"jury":{"jurors":["anthropic/claude-opus-5-5","openai/gpt-5.5","gemini/gemini-3-pro","zai/glm-5"],"strategy":"synthesize","anonymize":true}},"meta":{"verdict":"**Use Caddy.** It renews certificates by itself."},"updatedAt":\(ago(28))},
         {"id":"im2","title":"Apartment hunting checklist","kind":"chat","archived":true,"tags":["imported","chatgpt"],"meta":{"import":{"source":"chatgpt","createdAt":\(ago(24 * 420))}},"updatedAt":\(ago(1))}
        ]
        """
    }

    static var devices: String {
        """
        [{"id":"local","name":"conclave","online":true,"info":{"hostname":"conclave","platform":"linux","arch":"x64"}},
         {"id":"d1","name":"MacBook Pro","online":true,"lastSeenAt":\(ago(0)),"roots":["/Users/kai/code","/Users/kai/papers"],"createdAt":1760000000000,"info":{"hostname":"kais-mbp","platform":"darwin","arch":"arm64","home":"/Users/kai","shell":"/bin/zsh","clis":{"claude":"2.1.4","codex":"0.61.0","git":"2.47.1","docker":"27.3.1","rg":"14.1.1"},"capabilities":["browser","docker"],"daemon":{"impl":"rust","version":"0.4.101"}}},
         {"id":"d2","name":"Gaming PC","online":false,"lastSeenAt":\(ago(3)),"info":{"hostname":"desktop-7k","platform":"win32","arch":"x64"}},
         {"id":"d3","name":"NAS","online":false,"lastSeenAt":\(ago(52)),"info":{"hostname":"nas","platform":"linux","arch":"arm64"}}]
        """
    }

    static var children: String {
        """
        [{"id":"s1-sub","parentId":"s1","title":"Build the app with xcodegen","agent":"builder","status":"waiting_approval","updatedAt":\(ago(0.05))},
         {"id":"c2","parentId":"s1","title":"Find the Android transcript logic","agent":"explore","status":"running","updatedAt":\(ago(0.02))},
         {"id":"c3","parentId":"s1","title":"Review the markdown renderer","agent":"reviewer","status":"idle","updatedAt":\(ago(0.6))},
         {"id":"c4","parentId":"s1","title":"Run the snapshot tests","agent":"tester","status":"error","updatedAt":\(ago(1.2))}]
        """
    }

    static var files: String {
        """
        [{"key":"share:t9","group":"generated","name":"ipad-plan.pdf","mediaType":"application/pdf","size":48210,"at":\(ago(0.1)),"messageId":"m3","index":3,"toolUseId":"t9"},
         {"key":"share:t8","group":"generated","name":"notes.md","mediaType":"text/markdown","size":2310,"at":\(ago(0.15)),"messageId":"m3","index":4,"toolUseId":"t8"},
         {"key":"gen:t7:0","group":"generated","name":"icon-a.png","mediaType":"image/png","size":912,"at":\(ago(0.2)),"messageId":"m3","index":5,"toolUseId":"t7","image":0},
         {"key":"gen:t7:1","group":"generated","name":"icon-b.png","mediaType":"image/png","size":912,"at":\(ago(0.2)),"messageId":"m3","index":5,"toolUseId":"t7","image":1},
         {"key":"m4:1","group":"uploaded","name":"icon-colour.png","mediaType":"image/png","size":120,"at":\(ago(0.3)),"messageId":"m4","index":1},
         {"key":"m5:0","group":"uploaded","name":"brief.txt","mediaType":"text/plain","size":640,"at":\(ago(0.4)),"messageId":"m5","index":0}]
        """
    }

    // a minimal one-page PDF with one line of text, for Quick Look
    private static let pdf = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj 4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 20 60 Td (iPad plan) Tj ET\nendstream endobj 5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF"

    // waiting two minutes, with the agent's reason (the web's ApprovalCard)
    static var approvals: String { """
    [{"id":"ap1","sessionId":"s1-sub","rootSessionId":"s1","tool":"Bash","summary":"Run: xcodegen generate","suggestedRule":"Bash(xcodegen:*)","createdAt":\(ago(2.0 / 60)),
      "input":{"command":"xcodegen generate","description":"Regenerate the Xcode project after the new files"},"from":{"sessionId":"s1-sub","agent":"builder","label":"build the app","chain":["s1-sub"]}}]
    """ }

    // two questions in one request: the card steps them, "1 of 2"
    static let questions = """
    [{"id":"q1","sessionId":"s1","questions":[{"question":"Which layout should the iPad open with?","header":"Layout","options":[
      {"label":"Sidebar and chat","description":"Two columns, the list always in view"},
      {"label":"Chat only","description":"The sidebar slides in on demand"}]},
      {"question":"Which parts should it build first?","header":"Scope","multiSelect":true,"options":[{"label":"Chat"},{"label":"Inbox"},{"label":"Settings"}]}]}]
    """

    static let models = """
    [{"provider":"anthropic","name":"Anthropic","enabled":true,"configured":true,"models":[
      {"id":"claude-opus-5-5","ref":"anthropic/claude-opus-5-5","name":"Claude Opus 5.5","effort":{"levels":["low","medium","high","xhigh","max"],"default":"medium"}},
      {"id":"claude-sonnet-5-5","ref":"anthropic/claude-sonnet-5-5","name":"Claude Sonnet 5.5","effort":{"levels":["low","medium","high"],"default":"medium"}},
      {"id":"claude-haiku-5","ref":"anthropic/claude-haiku-5","name":"Claude Haiku 5"}]},
     {"provider":"openai","name":"OpenAI","enabled":true,"configured":true,"models":[
      {"id":"gpt-5.5","ref":"openai/gpt-5.5","name":"GPT-5.5","effort":{"levels":["low","medium","high"],"default":"medium"}},
      {"id":"gpt-5.5-mini","ref":"openai/gpt-5.5-mini","name":"GPT-5.5 mini"}]},
     {"provider":"gemini","name":"Google","enabled":true,"configured":true,"models":[
      {"id":"gemini-3-pro","ref":"gemini/gemini-3-pro","name":"Gemini 3 Pro"},
      {"id":"gemini-3-flash","ref":"gemini/gemini-3-flash","name":"Gemini 3 Flash"}]},
     {"provider":"zai","name":"Z.ai","enabled":true,"configured":true,"models":[
      {"id":"glm-5","ref":"zai/glm-5","name":"GLM-5"}]}]
    """

    static let agents = """
    [{"name":"coder","description":"Writes and fixes code in your projects.","model":"anthropic/claude-opus-5-5","source":"builtin","tools":["Bash","Read","Edit","Write","Grep"],"prompt":"You are a careful senior engineer."},
     {"name":"security","description":"Hunts bugs within scope.yaml and proves each finding.","model":"anthropic/claude-opus-5-5","source":"builtin"},
     {"name":"assistant","description":"Your day: calendar, mail, goals and reminders.","model":"anthropic/claude-sonnet-5-5","source":"builtin"},
     {"name":"chat","description":"Plain chat.","source":"builtin"},
     {"name":"researcher","description":"Web research with sources, checked against primary pages.","model":"openai/gpt-5.5","source":"user","path":"~/.conclave/agents/researcher.md","thinking":"high","tools":["Read","WebSearch","WebFetch"],"disallowedTools":["Bash(rm:*)"],"skills":["x-post-ingest"],"prompt":"You research questions on the web. Open every page you cite and quote it."},
     {"name":"explore","description":"Read-only search of files and git history.","model":"anthropic/claude-haiku-5","source":"builtin","subagent":true,"primary":false},
     {"name":"reviewer","description":"Reviews a diff for bugs, security holes and test gaps.","source":"builtin","subagent":true,"primary":false},
     {"name":"sec-hunter","description":"Finds bugs in scope.","model":"anthropic/claude-opus-5-5","fallback":["openai/gpt-5.5"],"source":"builtin","group":"security","subagent":true,"primary":false},
     {"name":"sec-recon","description":"Maps the target.","model":"anthropic/claude-sonnet-5-5","source":"builtin","group":"security","subagent":true,"primary":false}]
    """

    /// Today in the plan's zone, "2026-11-28".
    static var todayYMD: String {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "America/Los_Angeles") ?? .current
        let d = c.dateComponents([.year, .month, .day], from: Date())
        return String(format: "%04d-%02d-%02d", d.year ?? 2026, d.month ?? 1, d.day ?? 1)
    }

    static var today: String {
        // the day the shot runs, as the events and the proposal are: a fixed date read a day off them
        #"{"date":"\#(Self.todayYMD)","timezone":"America/Los_Angeles","tasks":{"dueToday":3,"overdue":1},"plan":{"summary":"FSE camera-ready is the big one today; gym after lunch, then interview prep.","focus":{"text":"Threats to validity rewrite","start":"09:30","end":"11:30"},"items":[{"time":"09:30","text":"Deep work: FSE threats to validity","kind":"focus"},{"time":"12:30","text":"Gym","kind":"event"},{"time":"15:00","text":"Recruiter call, Cloudflare","kind":"event"},{"text":"LeetCode 238 in Python","kind":"task"}],"question":{"text":"Gym at 12:30 or after the recruiter call?","options":["12:30","After the call","Skip today"]}},"events":[{"id":"e1","title":"Recruiter call","start":\#(now + 7_200_000),"end":\#(now + 9_000_000),"calendar":"Work"},{"id":"e2","title":"CyLab group meeting","start":\#(now + 14_400_000),"end":\#(now + 18_000_000),"calendar":"CMU"}]}"#
    }

    static let goals = #"[{"id":"g1","title":"Land a full-time security role","area":"career","nextStep":"Two applications this week","targetDate":"2027-03-01","status":"active"},{"id":"g2","title":"Ship the FSE paper","area":"study","nextStep":"Camera-ready by Dec 5","status":"active"}]"#

    static var routineList: String {
        #"[{"id":"r1","name":"Evening check-in","schedule":"0 21 * * *","timezone":"America/Los_Angeles","agent":"assistant","prompt":"Short casual bullets: what is due tomorrow, and a wind-down line.","enabled":true,"lastRunAt":\#(ago(20)),"nextRunAt":\#(now + 10_800_000)},{"id":"r2","name":"Morning brief","schedule":"30 7 * * 1-5","agent":"assistant","prompt":"Summarize my calendar, unread mail and goals for the day.","enabled":true,"lastRunAt":\#(ago(9)),"nextRunAt":\#(now + 40_000_000)},{"id":"r3","name":"Sonarr check","schedule":"@every 6h","agent":"coder","prompt":"Check every tracked show downloaded its new episodes.","enabled":false}]"#
    }

    /// Hooks > Recipes rows (GET /api/hooks/recipes); the detail route adds script, tests and scriptPath.
    static let recipes = [
        #"{"id":"git-work-saver","title":"Git work saver","summary":"Refuses git commands that throw away work. Force pushes are always refused; reset --hard and clean -f only on a dirty tree.","category":"safety","recommended":true,"handlers":[{"event":"PreToolUse","matcher":"Bash","type":"command","command":"{script}","timeout":10,"runOn":"device"}],"needs":["bash","git","jq"],"targets":["conclave","claude-code","codex"],"budget":"10 to 16 ms per Bash call.","safety":"Reads git status only. A script or alias can get around the regex.","source":"kenryu42/cc-safety-net","testCount":3,"installed":[{"scope":"user","env":{},"installedAt":1}],"ready":{"ok":true,"missing":[]}}"#,
        #"{"id":"secrets-firewall","title":"Secrets firewall","summary":"Blocks tool calls that would print or send API keys and private keys.","category":"security","recommended":true,"handlers":[{"event":"PreToolUse","type":"command","command":"{script}","timeout":5,"runOn":"hub"}],"needs":["bash","jq"],"env":[{"name":"SECRETS_EXTRA","default":"","description":"More patterns, comma separated."}],"targets":["conclave","claude-code","codex","gemini"],"budget":"About 8 ms per call.","safety":"Pattern based; an encoded key passes.","testCount":4,"installed":[],"ready":{"ok":true,"missing":[]}}"#,
        #"{"id":"test-output-trim","title":"Test output trim","summary":"Keeps failures and the summary of long test runs and drops the passing lines.","category":"token-savers","recommended":true,"handlers":[{"event":"PostToolUse","matcher":"Bash","type":"command","command":"{script}","timeout":10,"runOn":"hub"}],"needs":["bash","jq"],"targets":["conclave","claude-code"],"budget":"Saves 2k to 40k tokens per test run.","safety":"Only output over 200 lines is changed.","testCount":2,"installed":[],"ready":{"ok":false,"missing":["jq"]}}"#,
    ]
    static let builtins = [
        #"{"id":"memory-recall","event":"UserPromptSubmit","label":"Memory recall","description":"Adds the memories that match your message before the model reads it.","enabled":true,"canDisable":true,"budgetChars":2000,"lastRun":{"at":\#(now - 300_000),"result":"context","durationMs":41,"contextChars":812,"stdout":"pve is the Proxmox host."},"tokensPerSession":620,"setting":"memory.recall"}"#,
        #"{"id":"compaction","event":"PreCompact","label":"Compaction","description":"Shrinks a long session so it fits the model's window.","enabled":true,"canDisable":false,"setting":"context.compactAt"}"#,
        #"{"id":"file-recall","event":"PostToolUse","label":"File recall","description":"Reminds the model of files it read before compaction.","enabled":false,"canDisable":true,"budgetChars":4000}"#,
    ]
    /// Discover preview of an item whose program is missing on the hub: Install on the hub under the Needs block.
    static let pdfPreview = #"{"planId":"p2","item":{"id":"skill:pdf","ready":{"ok":false,"missing":[{"bin":"qpdf","where":"hub"}],"hubSetup":{"target":{"missing":true},"user":"conclave","home":"/home/conclave","commands":[{"say":"Install qpdf with uv, as your user.","run":"uv tool install qpdf-tools"}],"byHand":[],"checks":["qpdf"]}}},"steps":[{"say":"Copy the skill into ~/.conclave/skills/pdf."}],"inputs":[],"files":[{"path":"~/.conclave/skills/pdf/SKILL.md"}],"warnings":[],"needs":[{"bin":"qpdf","found":false}],"hooks":[],"mcpServers":[],"scripts":[],"touches":[]}"#
    /// Two recommended suggestions (one waiting on a missing MCP server), one more behind Show more.
    static let routineSuggestions = #"{"suggestions":[{"id":"backup-check","name":"Backup check","description":"Daily 06:00 on the hub: checks last night's backups finished.","schedule":"0 6 * * *","agent":"homelab","category":"homelab","deviceRole":"hub","recommended":true,"enabledByDefault":true,"allow":["Bash(restic snapshots *)"],"outputs":"A Notify when a backup is late or failed.","risk":"Reads backup lists only.","prompt":"Check last night's backups.","requires":[],"missing":[],"added":[],"waitingOn":[]},{"id":"github-inbox","name":"GitHub inbox","description":"Weekdays 08:00: reviews asked of you and failing checks.","schedule":"0 8 * * 1-5","agent":"coder","category":"dev","deviceRole":"workstation","recommended":true,"allow":[],"outputs":"A short list on Home.","prompt":"Read my GitHub notifications.","requires":[],"missing":[{"kind":"mcp","id":"github","label":"GitHub MCP server","catalog":"github"}],"added":[],"waitingOn":[]},{"id":"cve-watch","name":"CVE watch","description":"Mondays 09:00: new CVEs for what you run.","schedule":"0 9 * * 1","agent":"security","category":"security","deviceRole":"hub","recommended":false,"allow":[],"outputs":"A note in memory.","prompt":"List new CVEs.","requires":[],"missing":[],"added":[],"waitingOn":[]}],"agents":{"homelab":{"exists":false},"coder":{"exists":true},"security":{"exists":true}},"hubRepos":true}"#

    static let routineTemplates = #"[{"id":"morning-brief","template":"morning-brief","name":"Morning brief","description":"Weekdays 07:30: a plan for the day from calendar, tasks and goals.","schedule":"30 7 * * 1-5","notify":"always","prompt":"Plan my day."},{"id":"weekly-review","template":"weekly-review","name":"Weekly review","description":"Sundays 18:00: what moved this week and what is next.","schedule":"0 18 * * 0","agent":"assistant","prompt":"Review my week."}]"#

    static var routineRuns: String {
        #"[{"id":"rr1","sessionId":"a3","status":"ok","trigger":"schedule","startedAt":\#(ago(20)),"summary":"3 things due tomorrow."},{"id":"rr2","status":"error","trigger":"manual","startedAt":\#(ago(44)),"error":"Plan refused: rate limited"}]"#
    }

    static let todos = #"[{"content":"Trace the redirect","status":"completed"},{"content":"Pin the return URL","activeForm":"Pinning the return URL in the passkey callback","status":"in_progress"},{"content":"Add a Safari test","status":"pending"}]"#

    /// s2's subagents: one done, one failed in the background, a delegated one still running on the Mac.
    static var fanoutChildren: String {
        """
        [{"id":"c-a","parentId":"s2","title":"Trace the passkey redirect","agent":"explore","model":"anthropic/claude-haiku-5","status":"idle","createdAt":\(ago(0.3)),"updatedAt":\(ago(0.25))},
         {"id":"c-b","parentId":"s2","title":"Review the session cookie code","agent":"reviewer","status":"error","createdAt":\(ago(0.3)),"updatedAt":\(ago(0.2))},
         {"id":"c-c","parentId":"s2","title":"Run the Safari repro on the Mac","agent":"coder","model":"anthropic/claude-sonnet-5-5","status":"running","meta":{"delegate":{"to":"code","deviceName":"MacBook"}},"createdAt":\(ago(0.3)),"updatedAt":\(ago(0.01))}]
        """
    }

    /// s18's transcript: a browser screenshot (a tool picture under its call) and a WatchReport card
    /// of 7 bikes with "Watch this daily" and "Show all 7".
    static var watchMessages: String {
        let bikes = [("Canyon Endurace CF 7", 1450, "Shadyside"), ("Trek Domane AL 5", 980, "Squirrel Hill"), ("Specialized Allez Sport", 720, "Lawrenceville"),
                     ("Cannondale CAAD13", 1300, "Bloomfield"), ("Giant Contend AR 1", 850, "Oakland"), ("Cervelo Caledonia", 1500, "Mt. Lebanon"),
                     ("Felt FR 30", 640, "Millvale")]
        let items = bikes.enumerated().map { i, b in
            #"{"id":"b\#(i)","title":"\#(b.0)","price":\#(b.1),"location":"\#(b.2)","url":"https://example.org/b\#(i)","image":true,"status":"available","fields":{"size":"56 cm"}}"#
        }.joined(separator: ",")
        return """
        [
         {"id":"w1","sessionId":"s18","seq":1,"role":"user","content":[{"type":"text","text":"Find used road bikes under $1,500 near Pittsburgh, 54 to 56 cm."}]},
         {"id":"w2","sessionId":"s18","seq":2,"role":"assistant","content":[
           {"type":"tool_use","id":"wb1","name":"browser_screenshot","input":{"url":"https://example.org/bikes?max=1500"}},
           {"type":"tool_use","id":"wr1","name":"WatchReport","input":{}}]},
         {"id":"w3","sessionId":"s18","seq":3,"role":"user","content":[
           {"type":"tool_result","toolUseId":"wb1","content":[{"type":"image","mediaType":"image/png","data":"\(png)"}]},
           {"type":"tool_result","toolUseId":"wr1","content":"7 items","meta":{"watch":{"kind":"items","source":"https://example.org/bikes?max=1500","currency":"USD","offer":true,"items":[\(items)]}}}]},
         {"id":"w4","sessionId":"s18","seq":4,"role":"assistant","content":[{"type":"text","text":"Seven bikes fit. The Canyon is the best value. Want me to watch this search daily?"}]}
        ]
        """
    }

    /// s19's transcript: one stretch of work (ffmpeg, a Read of the contact sheet, ShareFile of the reel) under a
    /// fold, the contact sheet as a thumbnail and the reel as a file card under it. meta.file as the hub writes it: no toolUseId.
    static var reelMessages: String {
        """
        [
         {"id":"rl1","sessionId":"s19","seq":1,"role":"user","content":[{"type":"text","text":"Make a birthday reel for my sister from these photos, about a minute, 1080p."}]},
         {"id":"rl2","sessionId":"s19","seq":2,"role":"assistant","content":[
           {"type":"tool_use","id":"rb1","name":"Bash","input":{"command":"ffmpeg -y -i cut.txt -vf scale=1080:1920 out/reel.mp4","description":"Render the reel"}},
           {"type":"tool_use","id":"rr1","name":"Read","input":{"file_path":"/home/kai/reel/out/contact-sheet.png"}},
           {"type":"tool_use","id":"rs1","name":"ShareFile","input":{"path":"/home/kai/reel/out/reel.mp4","title":"Final reel"}}]},
         {"id":"rl3","sessionId":"s19","seq":3,"role":"user","content":[
           {"type":"tool_result","toolUseId":"rb1","content":"53.2 s, 1080x1920"},
           {"type":"tool_result","toolUseId":"rr1","content":[{"type":"image","mediaType":"image/png","data":"\(png)"}]},
           {"type":"tool_result","toolUseId":"rs1","content":"Shared reel.mp4 (18.4 MB) with the owner as a file card.","meta":{"file":{"path":"/home/kai/reel/out/reel.mp4","device":"local","name":"reel.mp4","mediaType":"video/mp4","size":19293798,"title":"Final reel"}}}]},
         {"id":"rl4","sessionId":"s19","seq":4,"role":"assistant","content":[{"type":"text","text":"Final reel attached: 53 seconds, Full HD vertical."}]}
        ]
        """
    }

    /// j1's transcript: the compaction line, a jury of three (one dissent) with its verdict, then a
    /// follow-up whose reply got a second opinion, the chat's last word (Continue with, Dismiss).
    static let juryMessages = #"""
    [{"id":"jy0","sessionId":"j1","seq":1,"role":"assistant","kind":"summary","content":[{"type":"text","text":"The owner runs the hub on a Proxmox LXC."}]},
     {"id":"jyf","sessionId":"j1","seq":1,"role":"assistant","kind":"notice","content":[{"type":"text","text":"Finding 1"}],"meta":{"type":"finding","n":1,"title":"Open redirect after the passkey prompt","state":"confirmed","where":"src/auth/callback.ts:42","summary":"The return URL is not checked against the hub's origin.","oracle":{"model":"anthropic/claude-opus-5-5","on":"staging","runs":[{"label":"exploit","detail":"302 to https://evil.test","pass":true},{"label":"control","detail":"same-origin URL stays","pass":true}],"evidence":"GET /auth/callback?return=https://evil.test\nHTTP/1.1 302 Found\nLocation: https://evil.test","result":"runs/f1.json"},"refuter":{"model":"openai/gpt-5.5","votes":[{"lens":"reachability","vote":"holds","reason":"Any signed-out visitor reaches it."},{"lens":"impact","vote":"holds","reason":"Phishing with the hub's own domain."},{"lens":"mitigation","vote":"refuted","reason":"The prompt shows the target host."}],"assumptions":[{"text":"Safari keeps the query string.","tested":true,"how":"Checked on iOS 18."},{"text":"No proxy strips return.","tested":false,"how":"Needs the prod Caddy config."}]}}},
     {"id":"jy1","sessionId":"j1","seq":2,"role":"user","content":[{"type":"text","text":"Caddy or nginx in front of the hub?"}]},
     {"id":"jy2","sessionId":"j1","seq":3,"role":"assistant","kind":"aside","group":"g1","author":"Juror 1","model":"anthropic/claude-opus-5-5","content":[{"type":"text","text":"**Caddy.** It gets and renews certificates by itself, and the whole config is four lines."}]},
     {"id":"jy3","sessionId":"j1","seq":4,"role":"assistant","kind":"aside","group":"g1","author":"Juror 2","model":"openai/gpt-5.5","content":[{"type":"text","text":"**Caddy.** WebSockets work with no extra headers, which the hub's live updates need."}]},
     {"id":"jy4","sessionId":"j1","seq":5,"role":"assistant","kind":"aside","group":"g1","author":"Juror 3","model":"google/gemini-3-pro","content":[{"type":"text","text":"**nginx.** You already know it, and it is faster under heavy load."}]},
     {"id":"jy5","sessionId":"j1","seq":6,"role":"assistant","group":"g1","model":"anthropic/claude-opus-5-5","content":[{"type":"text","text":"**Use Caddy.** Two of three jurors pick it for automatic certificates and WebSockets with no extra setup.\n\nnginx only wins at loads this hub never sees."}]},
     {"id":"jy6","sessionId":"j1","seq":7,"role":"user","content":[{"type":"text","text":"Does Caddy need anything for Cloudflare in front?"}]},
     {"id":"jy6a","sessionId":"j1","seq":8,"role":"assistant","model":"anthropic/claude-opus-5-5","content":[{"type":"tool_use","id":"ws1","name":"WebSearch","input":{"query":"caddy cloudflare trusted proxies"}}]},
     {"id":"jy6b","sessionId":"j1","seq":9,"role":"user","content":[{"type":"tool_result","toolUseId":"ws1","content":"3 results","meta":{"results":[{"title":"Global options","url":"https://caddyserver.com/docs/caddyfile/options"},{"title":"IP ranges","url":"https://www.cloudflare.com/ips/"},{"title":"caddy-cloudflare-ip","url":"https://github.com/WeidiDeng/caddy-cloudflare-ip"}]}}]},
     {"id":"jy7","sessionId":"j1","seq":10,"role":"assistant","model":"anthropic/claude-opus-5-5","content":[{"type":"text","text":"Set `trusted_proxies cloudflare` ([global options](https://caddyserver.com/docs/caddyfile/options)) with the [caddy-cloudflare-ip](https://github.com/WeidiDeng/caddy-cloudflare-ip) module, so the hub sees real client addresses."}]},
     {"id":"jy8","sessionId":"j1","seq":11,"role":"assistant","kind":"aside","model":"openai/gpt-5.5","meta":{"reviewer":"openai/gpt-5.5"},"content":[{"type":"text","text":"Right, and also turn off Caddy's own TLS on that site if Cloudflare ends TLS, or use a Cloudflare origin certificate."}]}]
    """#

    /// The live meeting mt0's answers (messages ma1, ma2 in session smt).
    static let meetingMessages = #"""
    [{"id":"ma1","sessionId":"smt","seq":1,"role":"assistant","content":[{"type":"text","text":"It proves 41 of 50 findings now. The 9 left need a target build, which I get Thursday."}]},
     {"id":"ma2","sessionId":"smt","seq":2,"role":"assistant","content":[{"type":"text","text":"Yes. The demo runs end to end on staging; I will do one dry run Thursday"}]}]
    """#

    /// s8's transcript: an SVG chart in a code block, with Preview.
    static let previewMessages = ##"""
        [
         {"id":"v1","sessionId":"s8","seq":1,"role":"user","content":[{"type":"text","text":"Chart the restore times for the 40 GB database."}]},
         {"id":"v2","sessionId":"s8","seq":2,"role":"assistant","content":[{"type":"text","text":"Restore times, in minutes:\n\n```svg\n<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 320 160\"><rect x=\"20\" y=\"40\" width=\"50\" height=\"110\" fill=\"#7a4aba\"/><rect x=\"90\" y=\"70\" width=\"50\" height=\"80\" fill=\"#7a4aba\"/><rect x=\"160\" y=\"90\" width=\"50\" height=\"60\" fill=\"#7a4aba\"/><rect x=\"230\" y=\"20\" width=\"50\" height=\"130\" fill=\"#b0b0b8\"/></svg>\n```\n\npgBackRest restores fastest with parallel jobs."}]}
        ]
        """##

    /// sdg's transcript: a flowchart and a sequence diagram drawn from mermaid, and a broken one left as code.
    static let diagramMessages = ##"""
        [
         {"id":"dg1","sessionId":"sdg","seq":1,"role":"user","content":[{"type":"text","text":"How does a message get from my phone to the model?"}]},
         {"id":"dg2","sessionId":"sdg","seq":2,"role":"assistant","content":[{"type":"text","text":"The hub sits in the middle:\n\n```mermaid\nflowchart LR\n  A[Phone] --> B{Hub}\n  B --> C[Model]\n  B --> D[(Memory)]\n```\n\nOne turn, in order:\n\n```mermaid\nsequenceDiagram\n  You->>Hub: ask\n  Hub->>Model: prompt\n  Model-->>Hub: reply\n  Hub-->>You: answer\n```\n\nThis one is cut off:\n\n```mermaid\nflowchart LR\n  A --> \n```"}]}
        ]
        """##

    /// s4's transcript: a place search, directions with leave-by and the map of the route.
    static let mapsMessages = """
        [
         {"id":"p1","sessionId":"s4","seq":1,"role":"user","content":[{"type":"text","text":"Coffee near the hotel, and how do I get to the LX Factory by 18:00?"}]},
         {"id":"p2","sessionId":"s4","seq":2,"role":"assistant","content":[
           {"type":"tool_use","id":"mp1","name":"PlaceSearch","input":{"query":"coffee","near":"Hotel Lisboa Plaza"}},
           {"type":"tool_use","id":"mp2","name":"Directions","input":{"to":"LX Factory","mode":"transit","arriveBy":"18:00"}},
           {"type":"tool_use","id":"mp3","name":"MapImage","input":{"route":"r1"}}]},
         {"id":"p3","sessionId":"s4","seq":3,"role":"user","content":[
           {"type":"tool_result","toolUseId":"mp1","content":"2 places","meta":{"maps":{"kind":"places","provider":"google","links":"google","places":[{"id":"pl1","name":"Fabrica Coffee Roasters","address":"Rua das Portas de Santo Antão 136, Lisboa","lat":38.716,"lng":-9.14,"rating":4.6,"ratings":1203,"openNow":true,"price":2,"mapsUrl":"https://maps.google.com/?q=Fabrica","directionsUrl":"https://maps.google.com/?daddr=Fabrica","distanceMeters":350},{"id":"pl2","name":"Copenhagen Coffee Lab","address":"Rua Nova da Piedade 10, Lisboa","lat":38.713,"lng":-9.152,"rating":4.4,"ratings":860,"openNow":false,"mapsUrl":"https://maps.google.com/?q=Copenhagen","directionsUrl":"https://maps.google.com/?daddr=Copenhagen","distanceMeters":1240}]}}},
           {"type":"tool_result","toolUseId":"mp2","content":"24 min","meta":{"maps":{"kind":"route","provider":"google","links":"google","route":{"id":"r1","from":{"label":"Hotel Lisboa Plaza","lat":38.72,"lng":-9.145},"to":{"label":"LX Factory","lat":38.703,"lng":-9.178},"mode":"transit","durationSec":1440,"distanceMeters":5100,"departAt":0,"arriveAt":0,"leaveBy":0,"departText":"17:36","arriveText":"18:00","leaveByText":"17:36","zone":"Europe/Lisbon","summary":"Tram 15E","directionsUrl":"https://maps.google.com/?daddr=LX+Factory"}}}},
           {"type":"tool_result","toolUseId":"mp3","content":"map","meta":{"maps":{"kind":"map","provider":"osm","image":{"id":"img1","width":600,"height":320,"alt":"Map of the transit route to LX Factory"},"attribution":"© OpenStreetMap contributors"}}}]},
         {"id":"p4","sessionId":"s4","seq":4,"role":"assistant","content":[{"type":"text","text":"Fabrica is 350 m away and open now. For the LX Factory, leave by 17:36 and take tram 15E."}]}
        ]
        """

    /// The map picture: an SVG as the OpenStreetMap provider draws it (tiles inline).
    static let mapSVG = ##"<svg xmlns="http://www.w3.org/2000/svg" width="600" height="320" viewBox="0 0 600 320"><rect width="600" height="320" fill="#e8e6e1"/><path d="M0 210 L600 150" stroke="#fff" stroke-width="14"/><path d="M120 0 L220 320" stroke="#fff" stroke-width="10"/><rect x="0" y="250" width="600" height="70" fill="#aad3df"/><path d="M470 70 C400 120 300 140 150 220" fill="none" stroke="#7a4aba" stroke-width="6"/><circle cx="470" cy="70" r="10" fill="#17171c"/><circle cx="150" cy="220" r="10" fill="#17171c"/></svg>"##

    /// s2's transcript: three Task and Delegate calls as one fan-out card, a background result folded in.
    static let sessionDiff = #"{"diff":"diff --git a/packages/web/src/auth/redirect.ts b/packages/web/src/auth/redirect.ts\nindex 1a2b..3c4d 100644\n--- a/packages/web/src/auth/redirect.ts\n+++ b/packages/web/src/auth/redirect.ts\n@@ -40,4 +40,6 @@\n export function returnTo(q) {\n-  const next = q.get('next')\n+  const next = q.get('next') ?? sessionStorage.getItem('next')\n+  sessionStorage.removeItem('next')\n+  if (!next?.startsWith('/')) return '/'\n   return next\n diff --git a/packages/web/test/redirect.test.ts b/packages/web/test/redirect.test.ts\nnew file mode 100644\n--- /dev/null\n+++ b/packages/web/test/redirect.test.ts\n@@ -0,0 +1,3 @@\n+test('keeps next after the passkey sheet', () => {\n+  expect(returnTo(new URLSearchParams())).toBe('/settings')\n+})\n","files":["packages/web/src/auth/redirect.ts","packages/web/test/redirect.test.ts"]}"#

    static var fanoutMessages: String {
        """
        [
         {"id":"f1","sessionId":"s2","seq":1,"role":"user","content":[{"type":"text","text":"Find why the login redirect drops the return URL."}],"meta":{"recalled":["mem1","mem3"]}},
         {"id":"f2","sessionId":"s2","seq":2,"role":"assistant","content":[{"type":"text","text":"Splitting this three ways."},
           {"type":"tool_use","id":"ta","name":"Task","input":{"description":"Trace the passkey redirect","subagent_type":"explore","prompt":"Find where the return URL is lost."}},
           {"type":"tool_use","id":"tb","name":"Task","input":{"description":"Review the session cookie code","subagent_type":"reviewer","prompt":"Review src/auth/session.ts.","run_in_background":true}},
           {"type":"tool_use","id":"tc","name":"Delegate","input":{"description":"Run the Safari repro on the Mac","to":"code","device":"MacBook","prompt":"Run the Safari repro."}}]},
         {"id":"f3","sessionId":"s2","seq":3,"role":"user","content":[{"type":"tool_result","toolUseId":"ta","content":"The return URL is dropped in `redirect.ts:42` when the passkey sheet closes.\\n\\nThe callback reads `next` from the query, but the sheet's cancel path rebuilds the URL without it.","meta":{"sessionId":"c-a","agent":"explore"}},
           {"type":"tool_result","toolUseId":"tb","content":"Started in the background.","meta":{"sessionId":"c-b","background":true}}]},
         {"id":"f4","sessionId":"s2","seq":4,"role":"assistant","kind":"notice","content":[{"type":"text","text":"Background task failed: Review the session cookie code."}],"meta":{"kind":"agent-result","agentResult":{"type":"subagent","id":"c-b","label":"Review the session cookie code","agent":"reviewer","state":"failed"}}},
         {"id":"f5","sessionId":"s2","seq":5,"role":"user","content":[{"type":"text","text":"<system-reminder>\\n<subagent_result session=\\"c-b\\" agent=\\"reviewer\\" state=\\"failed\\" description=\\"Review the session cookie code\\">\\nCould not open src/auth/session.ts: permission denied.\\n</subagent_result>\\n</system-reminder>"}]}
        ]
        """
    }

    /// The composer as the screenshots show it: words and one picture.
    @MainActor
    static func fillComposer(_ chat: ChatModel) {
        guard chat.draft.isEmpty else { return }
        // one short line: a longer draft wrapped and the taller composer hid the transcript's end
        chat.draft = "Spacing like Android?"
        chat.files = [Attachment(mediaType: "image/png", data: png, name: "sidebar-sketch.png")]
    }

    /// The shared SVG: the iPad's reading column in a sidebar and inspector.
    private static let svg = ##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" rx="8" fill="#1d1b26"/><rect x="12" y="12" width="64" height="156" rx="4" fill="#3b3550"/><rect x="88" y="12" width="150" height="156" rx="4" fill="#8b6fd6"/><rect x="250" y="12" width="58" height="156" rx="4" fill="#3b3550"/></svg>"##

    // a 16x16 purple PNG
    private static let png = "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAHUlEQVR4nGOs2vSAgRTARJLqUQ2jGkY1jGoYQhoAqpACKZMzvwUAAAAASUVORK5CYII="

    /// A tool output as long as real ones: 80 lines of a listing, escaped for a JSON string.
    private static let longListing = (1...80).map { "-rw-r--r--  1 conclave conclave  \(1000 + $0 * 37)  Nov 26 09:\(String(format: "%02d", $0 % 60))  App/Sources/File\($0).swift" }.joined(separator: "\\n")

    static var messages: String {
        let answer = """
        ## The plan\\n\\nPhase 2 reads chats. It uses **swift-markdown** and our own renderer, with `inline code` and [a link](https://example.com).\\n\\n1. Sidebar grouped by project\\n2. Transcript with older pages\\n3. Pictures decoded at display size\\n\\n- [x] Connect\\n- [ ] Composer\\n\\n```swift\\nlet page = try await client.messages(id, limit: TranscriptReducer.page, trim: true)\\ntranscript = TranscriptReducer.loaded(transcript, page, paged: true)\\n```\\n\\n| Phase | Scope | State |\\n|---|---|---|\\n| 1 | Kit, connect | done |\\n| 2 | Read chats | now |\\n\\n> Composer and approvals come in phase 3.
        """
        return """
        [
         {"id":"m1","sessionId":"s1","seq":1,"role":"user","content":[{"type":"text","text":"How should the native iPad client read chats?"}]},
         {"id":"m2","sessionId":"s1","seq":2,"role":"assistant","content":[
           {"type":"thinking","thinking":"Port the Android transcript logic first, then match the web's reading type.","durationMs":4000},
           {"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls packages/ios"}},
           {"type":"tool_use","id":"t2","name":"Read","input":{"file_path":"packages/android/app/src/main/kotlin/dev/conclave/app/ui/panel/SidePanel.kt"}},
           {"type":"tool_use","id":"t3","name":"Grep","input":{"pattern":"TranscriptReducer","path":"packages/ios"}},
           {"type":"tool_use","id":"t4","name":"Edit","input":{"file_path":"packages/ios/App/Sources/Chat/ChatView.swift","old_string":"ForEach(blocks) { ToolFold($0) }","new_string":"ForEach(pieces) { piece in\\n    row(piece)\\n}"}},
           {"type":"tool_use","id":"t9","name":"ShareFile","input":{"path":"ipad-plan.pdf"}},
           {"type":"tool_use","id":"t10","name":"ShareFile","input":{"path":"layout.svg"}},
           {"type":"tool_use","id":"t11","name":"MemorySave","input":{"content":"The iPad keeps the web's reading column."}},
           {"type":"text","text":"\(answer)"}],"usage":{"inputTokens":18000,"outputTokens":1220,"ttftMs":1400,"streamMs":21400}},
         {"id":"m3","sessionId":"s1","seq":3,"role":"user","content":[{"type":"tool_result","toolUseId":"t1","content":"\(longListing)"},{"type":"tool_result","toolUseId":"t2","content":"620 lines"},{"type":"tool_result","toolUseId":"t3","content":"4 files"},
           {"type":"tool_result","toolUseId":"t4","content":"The file was updated.","meta":{"diff":"@@ -266,4 +266,6 @@ struct MessageView\\n         VStack(alignment: .leading, spacing: 10) {\\n-            ForEach(blocks) { ToolFold($0) }\\n+            ForEach(pieces) { piece in\\n+                row(piece)\\n+            }\\n             if actions.row { turnRow }\\n"}},
           {"type":"tool_result","toolUseId":"t9","content":"Shared ipad-plan.pdf","meta":{"file":{"toolUseId":"t9","name":"ipad-plan.pdf","title":"iPad plan","mediaType":"application/pdf","size":48210}}},
           {"type":"tool_result","toolUseId":"t10","content":"Shared layout.svg","meta":{"file":{"toolUseId":"t10","name":"layout.svg","title":"Column layout","mediaType":"image/svg+xml","size":\(svg.utf8.count)}}},
           {"type":"tool_result","toolUseId":"t11","content":"Saved.","meta":{"memoryId":"mem1"}}]},
         {"id":"m4","sessionId":"s1","seq":4,"role":"user","content":[{"type":"text","text":"Here is the icon colour."},{"type":"image","mediaType":"image/png","data":"\(png)"}]},
         {"id":"m5","sessionId":"s1","seq":5,"role":"assistant","kind":"notice","content":[{"type":"text","text":"Background task finished: check the icon contrast."}],"meta":{"kind":"agent-result","agentResult":{"type":"subagent","id":"s2","label":"check the icon contrast","agent":"coder","state":"completed"}}},
         {"id":"m6","sessionId":"s1","seq":6,"role":"user","content":[{"type":"text","text":"<system-reminder>\\n<subagent_result session=\\"s2\\" agent=\\"coder\\" state=\\"completed\\" description=\\"check the icon contrast\\">\\nThe purple on dark is **7.1:1**, fine for text. On light it is 4.8:1, so keep it for marks only.\\n</subagent_result>\\n</system-reminder>"}]}
        ]
        """
    }
}

final class MockProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let url = request.url!
        let (status, type, data): (Int, String, Data)
        if let b = MockHub.bytes(url) {
            (status, type, data) = (200, b.0, b.1)
        } else {
            let (s, text) = MockHub.reply(request.httpMethod ?? "GET", url, Self.body(request))
            (status, type, data) = (s, "application/json", Data(text.utf8))
        }
        let res = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": type])!
        client?.urlProtocol(self, didReceive: res, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }

    /// URLSession hands a protocol the body as a stream, not httpBody.
    private static func body(_ r: URLRequest) -> Data? {
        if let b = r.httpBody { return b }
        guard let s = r.httpBodyStream else { return nil }
        s.open()
        defer { s.close() }
        var out = Data()
        var buf = [UInt8](repeating: 0, count: 4096)
        while true {
            let n = s.read(&buf, maxLength: buf.count)
            if n <= 0 { break }
            out.append(buf, count: n)
        }
        return out
    }
}
#endif
