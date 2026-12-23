#if DEBUG
import Foundation

/// Security desk fixtures for `-mockHub`: two hunts on one project (h2 now, h3 earlier) for Compare,
/// a shared fix, a repeat and rows with no location, and h1 in another project. Their finding notices
/// are the sessions' transcripts. Notes save over the hub's revision: f1 saves, f2 was saved
/// elsewhere after the inbox page was read, so its save answers 409 and the reread shows the other text.
extension MockHub {
    static let reviewFiles = "/home/conclave/work/conclave"

    static func reviewRows() -> [[String: Any]] {
        let h2 = "Variant hunt: path traversal in the files route", h3 = "Earlier hunt on the files route"
        let fix = "Resolve the path and check it stays under the root."
        func row(_ id: String, _ s: String, _ title: String, _ at: Int64, _ name: String, _ state: String, _ loc: String, _ summary: String,
                 note: String = "", fix: String = "", rev: Int = 0, cwd: String = reviewFiles) -> [String: Any] {
            ["id": id, "sessionId": s, "sessionTitle": title, "device": "d1", "cwd": cwd, "createdAt": at, "title": name, "state": state,
             "location": loc, "summary": summary, "note": note, "fix": fix, "revision": rev]
        }
        return [
            row("f1", "h2", h2, 1_766_300_000_000, "Path traversal in GET /api/files", "confirmed", "packages/server/src/routes/files.ts:88",
                "A ../ segment reads outside the root.", note: "Seen in v0.4.150.", fix: fix, rev: 2),
            row("f2", "h2", h2, 1_766_290_000_000, "Symlink escape in uploads", "partial", "packages/server/src/routes/files.ts:140",
                "A symlink may point outside.", note: "Saved from the web while you typed.", fix: fix, rev: 2),
            row("f3", "h3", h3, 1_765_000_000_000, "Path traversal in GET /api/files", "partial", "packages/server/src/routes/files.ts:88", ""),
            row("f6", "h3", h3, 1_764_995_000_000, "path traversal in  GET /api/files", "partial", "packages/server/src/routes/files.ts:88", "Recorded twice."),
            row("f4", "h3", h3, 1_764_990_000_000, "Verbose errors", "refuted", "", "No stack reached the client."),
            row("f5", "h1", "macOS AudioToolbox fuzzing", 1_766_200_000_000, "Heap overread in a CAF parser harness", "partial", "",
                "Recorded from the harness log.", cwd: "/Users/kai/fuzz/audiotoolbox"),
        ]
    }

    /// /api/review/findings and PATCH /api/review/findings/:id; nil for every other route.
    static func reviewReply(_ method: String, _ url: URL, _ body: Data?) -> (Int, String)? {
        let path = url.path, base = "/api/review/findings"
        if path == base, method == "GET" {
            let session = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "sessionId" }?.value
            var rows = reviewRows().filter { session == nil || $0["sessionId"] as? String == session }
            // the inbox page was read before f2's other save
            if session == nil, let i = rows.firstIndex(where: { $0["id"] as? String == "f2" }) {
                rows[i]["note"] = ""
                rows[i]["revision"] = 1
            }
            return (200, reviewJSON(["items": rows]))
        }
        guard path.hasPrefix(base + "/"), method == "PATCH" else { return nil }
        let id = String(path.dropFirst(base.count + 1))
        guard var row = (reviewRows() + projectRows()).first(where: { $0["id"] as? String == id }) else { return (404, #"{"error":"not found"}"#) }
        let input = body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        let rev = row["revision"] as? Int ?? 0
        guard input["revision"] as? Int == rev else { return (409, #"{"error":"This finding was saved elsewhere. Read it again."}"#) }
        row["note"] = input["note"] as? String ?? ""
        row["fix"] = input["fix"] as? String ?? ""
        row["revision"] = rev + 1
        if let status = input["status"] as? String {
            row["status"] = status
            row["statusReason"] = input["statusReason"] as? String ?? ""
        }
        return (200, reviewJSON(row))
    }

    /// The finding notices of h2 and h3, as the hub posts them; nil for other sessions.
    static func reviewMessages(_ session: String) -> String? {
        let rows = reviewRows().filter { $0["sessionId"] as? String == session }
        guard !rows.isEmpty, session != "h1" else { return nil }
        var out: [[String: Any]] = [["id": "\(session)-u", "sessionId": session, "seq": 1, "role": "user",
                                     "content": [["type": "text", "text": "Hunt for path traversal in the files route, in scope.yaml only."]]]]
        for (i, r) in rows.reversed().enumerated() {
            var meta: [String: Any] = ["type": "finding", "n": i + 1, "title": r["title"]!, "state": r["state"]!, "where": r["location"]!, "summary": r["summary"]!]
            if r["id"] as? String == "f1" {
                meta["oracle"] = ["model": "anthropic/claude-opus-5-5", "on": "local test copy",
                                  "runs": [["label": "check", "detail": "file outside the root was returned", "pass": true],
                                           ["label": "control", "detail": "a path inside the root is unchanged", "pass": true]],
                                  "evidence": "Recorded by the session's validator. Request and response bodies redacted.", "result": "runs/f1.json"]
            }
            out.append(["id": r["id"]!, "sessionId": session, "seq": i + 2, "role": "assistant", "kind": "notice",
                        "content": [["type": "text", "text": "Finding \(i + 1)"]], "meta": meta])
        }
        return reviewJSON(out)
    }

    private static func reviewJSON(_ v: Any) -> String {
        String(decoding: (try? JSONSerialization.data(withJSONObject: v, options: [.sortedKeys])) ?? Data("null".utf8), as: UTF8.self)
    }
}
#endif
