#if DEBUG
import Foundation

/// `-mockHub` answers for the session actions: fork, rewind, abort and move, shaped as the hub answers
/// (packages/server/src/routes.ts, routes-projects.ts). Nil for every other route, plain PATCH included.
extension MockHub {
    static func actionsReply(_ method: String, _ url: URL, _ body: Data?) -> (Int, String)? {
        let p = url.path.split(separator: "/").map(String.init) // ["api", "sessions", id, action]
        guard method == "POST", p.count == 4, p[0] == "api", p[1] == "sessions" else { return nil }
        let id = p[2]
        let input = body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        switch p[3] {
        case "fork":
            // the hub copies the session; the copy is a new chat of the same kind
            return (200, #"{"id":"fork-\#(UUID().uuidString.prefix(6))","title":"Fork","kind":"chat","model":"anthropic/claude-opus-5-5","updatedAt":\#(now)}"#)
        case "rewind":
            guard input["seq"] is NSNumber else { return (400, #"{"error":"seq is required"}"#) }
            return (200, #"{"id":"\#(id)","status":"idle","updatedAt":\#(now)}"#)
        case "abort":
            return (200, #"{"ok":true}"#)
        case "move":
            guard let device = input["device"] as? String else { return (400, #"{"error":"device is required"}"#) }
            // -folderMissing: the move finds no folder (MockHub's not-found answer with candidates)
            if id == "s3", ProcessInfo.processInfo.arguments.contains("-folderMissing"), input["withoutFiles"] == nil { return nil }
            return (200, #"{"resolved":true,"cwd":"~","via":"same","level":"exact","line":"Moved to \#(device).","session":{"id":"\#(id)","device":"\#(device)","updatedAt":\#(now)}}"#)
        default:
            return nil
        }
    }

    /// Shared chats (packages/server/src/routes-shared-chats.ts): s1 has Maya in it and Jon invited;
    /// sh1 is Maya's chat Kai is in; one invite waits. Writes answer as the hub does, nothing kept.
    static func sharedReply(_ method: String, _ url: URL, _ body: Data?) -> (Int, String)? {
        let p = url.path.split(separator: "/").map(String.init)
        let card = #"{"chatId":"sh1","title":"Lisbon flat shortlist","owner":"Maya","access":"participant","history":"all","invitedAt":1}"#
        let row = #"{"accountId":"maya","name":"Maya","avatarVersion":1,"access":"participant","state":"active","history":"all","addedAt":1}"#
        switch url.path {
        case "/api/chats/invites": return (200, #"[{"chatId":"inv1","title":"Capstone team standup notes","owner":"Jon","access":"viewer","history":"joined","invitedAt":1}]"#)
        case "/api/chats/shared": return (200, "[\(card)]")
        case "/api/contacts": return (200, #"[{"party":"account:maya","name":"Maya"},{"party":"account:jon","name":"Jon"},{"party":"account:sam","name":"Sam"}]"#)
        default: break
        }
        // h1's hunt holds one live grant on the target
        if p.count == 4, p[0] == "api", p[1] == "sessions", p[3] == "grants" {
            let n = Int64(Date().timeIntervalSince1970 * 1000)
            return (200, p[2] == "h1" ? #"[{"id":"g1","hosts":["api.target.example"],"accounts":[],"requestBudget":500,"used":37,"rateRps":2,"issuedAt":\#(n - 600000),"expiresAt":\#(n + 7200000)}]"# : "[]")
        }
        guard p.count >= 4, p[0] == "api", p[1] == "sessions", p[3] == "participants" || p[3] == "leave" else { return nil }
        if method != "GET" { return (200, row) }
        switch p[2] {
        case "s1": return (200, "[\(row),{\"accountId\":\"jon\",\"name\":\"Jon\",\"access\":\"viewer\",\"state\":\"invited\",\"history\":\"joined\",\"addedAt\":2}]")
        case "sh1": return (200, #"[{"accountId":"owner","name":"Kai","access":"participant","state":"active","history":"all","seatId":"seat1","addedAt":1}]"#)
        default: return (200, "[]")
        }
    }
}
#endif
