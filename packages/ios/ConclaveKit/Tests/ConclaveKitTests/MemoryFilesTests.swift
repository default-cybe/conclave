import Foundation
import Testing
@testable import ConclaveKit

// The web's memory ImportExport.tsx words and import/words.ts rowState, on iOS.
struct MemoryFilesTests {
    @Test func previewWordsAndDecode() throws {
        let json = #"{"files":[{"path":"/home/kai/.claude/CLAUDE.md","source":"claude-code","scope":"global","status":"preview","added":2,"updated":1},{"path":"/root/.codex/AGENTS.md","source":"codex","scope":"global","status":"missing","added":0,"updated":0}],"added":[],"updated":[],"proposed":[{"content":"Uses pnpm","kind":"fact","tags":[],"scope":"global","file":"/home/kai/.claude/CLAUDE.md"},{"content":"Deploy with make","kind":"procedure","tags":[],"scope":"project","file":"/home/kai/app/AGENTS.md"}],"proposedUpdates":[{"id":"m1","content":"Prefers short answers","file":"/home/kai/.claude/CLAUDE.md"}],"dropped":1}"#
        let r = try JSONDecoder().decode(MemoryFileImport.self, from: Data(json.utf8))
        #expect(MemoryFileWords.status(r.files[0]).word == "2 new, 1 change")
        #expect(MemoryFileWords.status(r.files[0]).strong)
        #expect(MemoryFileWords.status(r.files[1]).word == "not found")
        #expect(MemoryFileWords.origin(r.files[0]) == "Claude Code, your user file")
        #expect(MemoryFileWords.tilde(r.files[1].path) == "~/.codex/AGENTS.md")
        #expect(MemoryFileWords.tilde("/opt/x") == "/opt/x")
        #expect(MemoryFileWords.proposed(r.proposed[1]) == "Procedure, this project, from ~/app/AGENTS.md")
        #expect(MemoryFileWords.importLabel(r) == "Import 2 notes and 1 change")
        #expect(MemoryFileWords.importLabel(MemoryFileImport()) == nil)
        #expect(MemoryFileWords.dropped(r.dropped) == "Dropped 1 line that looked like a secret.")
        #expect(MemoryFileWords.imported(r, device: "studio") == "Nothing new on studio.")
        let done = try JSONDecoder().decode(MemoryFileImport.self, from: Data(#"{"files":[],"added":[{},{}],"updated":[{}],"proposed":[],"proposedUpdates":[],"dropped":0}"#.utf8))
        #expect(MemoryFileWords.imported(done, device: "studio") == "Imported 2 notes and updated 1 from studio.")
        #expect(MemoryFileWords.hint("HTTP 401 invalid x-api-key").hasPrefix("The small model could not run"))
    }

    @Test func exportFilesStayInside() throws {
        let e = try JSONDecoder().decode(MemoryExport.self, from: Data(##"{"layout":"folder","files":[{"path":"conclave-memory/profile.md","content":"# Profile"},{"path":"../../evil.md","content":"x"}],"count":3,"generatedAt":"2026-12-06"}"##.utf8))
        #expect(MemoryFileWords.exportCount(e) == "3 memories in 2 files.")
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("memexport-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let urls = try MemoryFileWords.writeExport(e, into: dir)
        #expect(urls.map(\.lastPathComponent) == ["profile.md", "evil.md"])
        #expect(urls.allSatisfy { $0.path.hasPrefix(dir.path) })
        #expect(try String(contentsOf: urls[0], encoding: .utf8) == "# Profile")
    }

    @Test func singleChatRows() throws {
        let json = #"{"items":[{"key":"a","title":"Fix auth","source":"claude-code","updatedAt":1764300000000,"humanPrompts":1},{"key":"b","title":"Old","source":"codex","humanPrompts":4,"imported":{"sessionId":"s1","state":"current","batchId":"b1","learned":true}},{"key":"c","title":"Grew","imported":{"sessionId":"s2","state":"behind","batchId":"b1","learned":false,"newThere":3}},{"key":"d","skip":"too-short"}],"total":4}"#
        let items = try JSONDecoder().decode(ImportScan.self, from: Data(json.utf8)).items
        #expect(ImportWords.chatState(items[0]).word == "new")
        #expect(ImportWords.chatState(items[0]).pickable == true)
        #expect(ImportWords.chatState(items[1]).word == "imported, learned")
        #expect(ImportWords.chatState(items[1]).pickable == false)
        #expect(ImportWords.chatState(items[2]).word == "3 new there")
        #expect(ImportWords.chatState(items[2]).pickable == true)
        #expect(ImportWords.chatState(items[3]).word == "skipped, too short")
        #expect(ImportWords.chatState(items[3]).pickable == false)
        #expect(ImportWords.chatLine(items[1]) == "Codex, 4 prompts")
        #expect(ImportWords.chatLine(items[0]).hasPrefix("Claude Code, "))
        #expect(ImportWords.chatLine(items[0]).hasSuffix(", 1 prompt"))
    }
}
