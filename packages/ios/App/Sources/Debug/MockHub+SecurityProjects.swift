#if DEBUG
import Foundation

/// Security project fixtures for `-mockHub`: one target with every state (prj1), one on a device that is
/// offline (prj2), an empty one (prj3) and an archived one (prj4). `-oldHub` answers 404, as a hub
/// without projects does. Hostile text (markdown, a link) is in a title and an evidence on purpose.
extension MockHub {
    private static let pNow = Int64(Date().timeIntervalSince1970 * 1000)
    private static func pAgo(_ h: Double) -> Int64 { pNow - Int64(h * 3_600_000) }

    private static func project(_ id: String, _ name: String, _ device: String, _ cwd: String, brief: String = "", archived: Bool = false) -> [String: Any] {
        ["id": id, "name": name, "device": device, "cwd": cwd, "brief": brief, "inbox": id == "prj1" ? "pa2" : "", "archived": archived, "createdAt": 1, "updatedAt": 10]
    }

    private static var projects: [[String: Any]] { [
        project("prj1", "Acme Invoices", "d1", "/Users/kai/hunts/acme",
                brief: "Find a way to read another tenant's invoices.\nUse the viewer and tenant-b logins only. Leave the payment provider alone, and stay under 5 requests a second."),
        project("prj2", "Northwind Portal", "d3", "/srv/hunts/northwind", brief: "Start with the partner API."),
        project("prj3", "Fabrikam Mobile API", "local", "/home/conclave/hunts/fabrikam"),
        project("prj4", "Contoso Forms", "local", "/home/conclave/hunts/contoso", archived: true),
    ] }

    /// The findings of prj1; MockHub+Review saves over these too.
    static func projectRows() -> [[String: Any]] {
        func row(_ id: String, _ s: String, _ h: Double, _ name: String, _ state: String, _ loc: String, _ summary: String, sev: String, cwe: String = "",
                 entry: String = "", status: String = "open", reason: String = "") -> [String: Any] {
            var r: [String: Any] = ["id": id, "sessionId": s, "sessionTitle": s == "hp1" ? "Tenant isolation sweep" : "Export and upload routes", "device": "d1",
                                    "cwd": "/Users/kai/hunts/acme", "createdAt": pAgo(h), "title": name, "state": state, "location": loc, "summary": summary,
                                    "note": "", "fix": "", "revision": status == "open" ? 0 : 1, "status": status, "statusReason": reason, "severity": sev]
            if !cwe.isEmpty { r["cwe"] = cwe }
            if !entry.isEmpty { r["entry"] = entry }
            return r
        }
        return [
            row("pf1", "hp1", 3, "Invoice of another tenant is returned by id", "confirmed", "GET /api/invoices/{id}",
                "The route checks that you are signed in, not that the invoice is yours. As viewer, tenant-b's invoice 4182 came back whole.", sev: "high", cwe: "CWE-639"),
            row("pf2", "hp2", 6, "Export link works after sign-out", "partial", "GET /api/export/{token}",
                "The token stays valid for an hour after the session ends.", sev: "medium", cwe: "CWE-613"),
            row("pf3", "hp2", 7, "SVG upload runs script on the files host [click](https://evil.test)", "partial", "POST /api/uploads",
                "The stored file keeps its script tag.", sev: "medium", cwe: "CWE-79"),
            row("pf4", "hp1", 9, "Role change skips the owner check", "confirmed", "PATCH /api/members/{id}",
                "A viewer could make itself an editor.", sev: "high", cwe: "CWE-862", status: "fixed"),
            row("pf5", "hp1", 20, "Verbose error names the database", "confirmed", "GET /api/search", "The driver's text is in the body.", sev: "low", cwe: "CWE-209",
                status: "dismissed", reason: "Out of scope: the program excludes error text."),
            row("pf6", "hp2", 22, "Open redirect after login", "refuted", "GET /login", "The next parameter is checked against the host.", sev: "low", cwe: "CWE-601"),
        ]
    }

    private static func detail(_ p: [String: Any]) -> [String: Any] {
        var d: [String: Any] = ["project": p, "more": false, "scope": ["state": p["id"] as? String == "prj2" ? "offline" : "none"]]
        for k in ["findings", "surface", "sweeps", "bugs", "sessions", "tests", "retests", "logins"] { d[k] = [Any]() }
        if p["id"] as? String == "prj1" {
            func test(_ entry: String, _ weakness: String, _ role: String, _ result: String, _ h: Double, _ evidence: String) -> [String: Any] {
                ["entry": entry, "weakness": weakness, "role": role, "result": result, "evidence": evidence, "sessionId": "hp1", "at": pAgo(h)]
            }
            d["scope"] = ["state": "ok", "why": "", "inScope": ["app.acme.test", "api.acme.test", "*.files.acme.test", "auth.acme.test"],
                          "outOfScope": ["pay.acme.test"], "lab": ["127.0.0.1"], "expires": "2099-12-31"] as [String: Any]
            d["findings"] = projectRows()
            d["sessions"] = [["id": "hp1", "title": "Tenant isolation sweep", "status": "running", "model": "anthropic/claude-opus-5-5", "updatedAt": pAgo(0.1), "findings": 3],
                             ["id": "hp2", "title": "Export and upload routes", "status": "idle", "model": "openai/gpt-5.5", "updatedAt": pAgo(6), "findings": 3]] as [[String: Any]]
            d["surface"] = [["sessionId": "hp1", "createdAt": pAgo(9), "entries": [
                ["entry": "GET /api/invoices/{id}", "where": "src/routes/invoices.ts:41"], ["entry": "PATCH /api/members/{id}", "where": "src/routes/members.ts:88"],
                ["entry": "GET /api/export/{token}", "where": "src/routes/export.ts:19"], ["entry": "POST /api/uploads", "where": "src/routes/uploads.ts:27"],
                ["entry": "GET /api/search", "where": "src/routes/search.ts:12"], ["entry": "POST /api/webhooks/{provider}", "where": "src/routes/webhooks.ts:9"],
                ["entry": "DELETE /api/invoices/{id}", "where": "src/routes/invoices.ts:97"]]]] as [[String: Any]]
            d["tests"] = [
                test("GET /api/invoices/:id", "CWE-639", "viewer", "vulnerable", 3, "GET /api/invoices/4182 as viewer: 200 with tenant-b's lines. **Not bold**, and https://evil.test is not a link."),
                test("GET /api/invoices/:id", "CWE-639", "tenant-b", "clean", 3, "GET /api/invoices/17 as tenant-b: 404."),
                test("GET /api/invoices/:id", "missing-auth", "", "clean", 4, "Without a cookie: 401."),
                test("POST /api/uploads", "CWE-79", "viewer", "unclear", 7, "The file is served with a CSP on one host only."),
                test("GET /api/search", "CWE-89", "viewer", "blocked", 8, "The firewall answered 403 before the route ran."),
                test("PATCH /api/members/{id}", "CWE-862", "viewer", "clean", 2, "403 on the fixed build."),
            ]
            d["sweeps"] = [["huntClass": "missing-auth", "sites": 24, "checked": 24, "leads": 2, "sessionId": "hp1", "at": pAgo(4)],
                           ["huntClass": "sibling-gap", "sites": 31, "checked": 18, "leads": 1, "sessionId": "hp1", "at": pAgo(3)]] as [[String: Any]]
            d["retests"] = [["id": "rt1", "subject": "pf1", "result": "still", "evidence": "Invoice 4182 still comes back on build 812.", "sessionId": "hp1", "at": pAgo(1)],
                            ["id": "rt2", "subject": "pf1", "result": "unclear", "evidence": "The test tenant had no invoices.", "sessionId": "hp1", "at": pAgo(2)],
                            ["id": "rt3", "subject": "bug1", "result": "fixed", "evidence": "The same request answers 403 on build 812.", "sessionId": "hp1", "at": pAgo(2)]] as [[String: Any]]
            d["bugs"] = [["id": "bug1", "title": "Viewer can change its own role", "target": "Acme Invoices", "vendor": "Acme", "status": "reported", "severity": "high", "cvss": 8.1,
                          "cwe": "CWE-862", "ref": "H1-20418", "reward": "", "note": "Sent with the request and the two roles used."],
                         ["id": "bug2", "title": "Invoices of other tenants can be read by id", "target": "acme invoices", "vendor": "Acme", "status": "to-report", "severity": "high",
                          "cwe": "CWE-639", "ref": "", "reward": "", "note": ""]] as [[String: Any]]
            d["logins"] = [["id": "l1", "label": "viewer", "hosts": ["app.acme.test", "api.acme.test"], "username": "viewer@acme.test", "headers": ["Cookie", "X-Bug-Bounty"], "password": true],
                           ["id": "l2", "label": "tenant-b", "hosts": ["app.acme.test"], "username": "b@acme.test", "headers": [String](), "password": true]] as [[String: Any]]
        }
        // the hub leaves them out for a member
        if ProcessInfo.processInfo.arguments.contains("-member") { d["logins"] = nil }
        return d
    }

    /// /api/security/projects and all under it; nil for every other route.
    static func projectsReply(_ method: String, _ url: URL, _ body: Data?) -> (Int, String)? {
        let p = url.path.split(separator: "/").map(String.init) // ["api", "security", "projects", id, "logins", loginId]
        guard p.count >= 3, p[1] == "security", p[2] == "projects" else { return nil }
        if ProcessInfo.processInfo.arguments.contains("-oldHub") { return (404, #"{"error":"not found"}"#) }
        let input = body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        if p.count == 3 {
            if method == "POST" {
                if input["cwd"] as? String == "/Users/kai/hunts/acme" { return (409, #"{"error":"This folder is a project already"}"#) }
                return (200, projectJSON(projects[2]))
            }
            let counts: [[String: Any]] = [
                ["sessions": 2, "running": 1, "confirmed": 1, "partial": 2, "entries": 7, "lastAt": pAgo(0.1)],
                ["sessions": 5, "running": 0, "confirmed": 0, "partial": 3, "entries": 42, "lastAt": pAgo(52)],
                ["sessions": 0, "running": 0, "confirmed": 0, "partial": 0, "entries": 0, "lastAt": 0],
                ["sessions": 3, "running": 0, "confirmed": 1, "partial": 0, "entries": 12, "lastAt": pAgo(900)],
            ]
            return (200, projectJSON(["items": zip(projects, counts).map { $0.merging($1) { $1 } }]))
        }
        guard var project = projects.first(where: { $0["id"] as? String == p[3] }) else { return (404, #"{"error":"not found"}"#) }
        if p.count > 4 {
            if method == "DELETE" { return (200, #"{"ok":true}"#) }
            return (200, projectJSON(["id": p.count > 5 ? p[5] : "l9", "label": input["label"] ?? "", "hosts": input["hosts"] ?? [], "username": input["username"] ?? "",
                                      "headers": (input["headers"] as? [String: Any] ?? [:]).keys.sorted(), "password": input["password"] is String] as [String: Any]))
        }
        if method == "PATCH" {
            for k in ["name", "brief", "archived", "inbox"] { if let v = input[k] { project[k] = v } }
            project["updatedAt"] = 11
            return (200, projectJSON(project))
        }
        return (200, projectJSON(detail(project)))
    }

    /// GET /api/bugs, as the web's mock/bugs.ts; `-noBugs` a new hub, `-bugsFail` a read that fails.
    static func bugsReply(_ method: String, _ url: URL, _ body: Data?) -> (Int, String)? {
        guard url.path == "/api/bugs" else { return nil }
        let args = ProcessInfo.processInfo.arguments
        if args.contains("-oldHub") { return (404, #"{"error":"not found"}"#) }
        if args.contains("-bugsFail") { return (500, #"{"error":"The database is locked"}"#) }
        if args.contains("-noBugs") { return (200, #"{"items":[]}"#) }
        let bugs: [[String: Any]] = [
            ["title": "Any viewer reads another tenant invoice", "target": "Acme Invoices", "vendor": "Acme", "status": "to-report", "severity": "high", "cvss": 7.7, "cwe": "CWE-639",
             "note": "Two tenants, one viewer role in each. The invoice id comes from the search suggestions.\nWrite the report with the two-tenant steps first."],
            ["title": "Webhook test follows a redirect to internal addresses", "target": "Acme Invoices", "vendor": "Acme", "status": "to-report", "severity": "medium", "cwe": "CWE-918"],
            ["title": "Template preview runs code from a shared workspace before the person opening it has agreed to trust that workspace", "target": "Globex Studio", "vendor": "Globex bug bounty",
             "status": "reported", "severity": "critical", "cvss": 9.6, "cwe": "CWE-94", "ref": "GLX-20417", "url": "https://bugs.globex.example/GLX-20417", "reportedAt": "2026-12-15",
             "note": "Triage asked for a second machine. Sent a video on 17 December."],
            ["title": "Password reset link stays valid after use", "target": "Initech Portal", "vendor": "Initech", "status": "reported", "severity": "high", "cvss": 8.1, "cwe": "CWE-640",
             "ref": "INI-882", "reportedAt": "2026-12-09"],
            ["title": "Archive import writes outside the project folder", "target": "Umbrella Notes", "vendor": "Umbrella", "status": "accepted", "severity": "high", "cvss": 8.8, "cwe": "CWE-22",
             "ref": "GHSA-xxxx-acme-0001", "url": "https://advisories.example/GHSA-xxxx-acme-0001", "reportedAt": "2026-11-21", "reward": "$1,500", "note": "Fix is planned for the January release."],
            ["title": "Length field in the thumbnail parser overflows a heap buffer", "target": "Acme Viewer", "vendor": "Acme", "status": "fixed", "severity": "critical", "cvss": 9.8, "cwe": "CWE-787",
             "ref": "CVE-2099-10001", "url": "https://advisories.example/CVE-2099-10001", "reportedAt": "2026-09-02", "reward": "$5,000"],
            ["title": "Search filter is built into the query as text", "target": "Umbrella CRM", "vendor": "Umbrella", "status": "duplicate", "severity": "high", "cwe": "CWE-89", "ref": "UMB-3310", "reportedAt": "2026-10-03"],
            ["title": "Version banner on the login page", "target": "Initech Portal", "vendor": "Initech", "status": "closed", "severity": "low", "cwe": "CWE-200", "ref": "INI-840", "reportedAt": "2026-09-19", "note": "Closed as informative."],
            ["title": "Crash when two clients rename the same folder", "target": "Acme Drive", "status": "parked", "severity": "unknown"],
        ]
        return (200, projectJSON(["items": bugs.enumerated().map { i, b in b.merging(["id": "d\(i + 1)"]) { $1 } }]))
    }

    private static func projectJSON(_ v: Any) -> String {
        String(decoding: (try? JSONSerialization.data(withJSONObject: v, options: [.sortedKeys])) ?? Data("null".utf8), as: UTF8.self)
    }
}
#endif
