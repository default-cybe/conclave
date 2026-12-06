import Foundation
import Testing
@testable import ConclaveKit

// web HandlerForm: lint warnings, the fix's matcher; web PastChats: the retention notice from the scan.
struct HookLintTests {
    @Test func lintIssues() throws {
        let list = try Wire.decoder().decode([HookLintIssue].self, from: Data(#"""
        [{"level":"warn","event":"PreToolUse","group":0,"text":"Matcher \"mcp__github\" is an exact tool name.","fix":{"PreToolUse":[{"matcher":"mcp__github__.*","hooks":[]}]}},
         {"level":"error","event":"PreToolUse","group":0,"handler":0,"text":"A command handler in PreToolUse has no command."}]
        """#.utf8))
        #expect(list.map(\.shown) == [true, false])
        #expect(list[0].fixedMatcher("mcp__github") == "mcp__github__.*")
        #expect(list[0].fixedMatcher(" mcp__github__.* ") == nil)
        #expect(list[1].fixedMatcher("") == nil)
    }

    @Test func scanRetention() throws {
        let s = try Wire.decoder().decode(ImportScan.self, from: Data(#"""
        {"total":1,"failed":[],"counts":{},"retention":[{"device":"local","tool":"claude-code","file":"~/.claude/settings.json","setting":"cleanupPeriodDays","risk":"high","text":"Deletes after 30 days.","fixable":true}]}
        """#.utf8))
        #expect(s.retention == [ImportRetention(device: "local", tool: "claude-code", risk: "high", text: "Deletes after 30 days.", fixable: true)])
        let none = try Wire.decoder().decode(ImportScan.self, from: Data(#"{"total":0}"#.utf8))
        #expect(none.retention.isEmpty)
    }

    // web discover Preview update mode: the install record id, the change list and its words.
    @Test func discoverUpdate() throws {
        let item = try Wire.decoder().decode(DiscoverItem.self, from: Data(#"{"id":"plugin:x","installed":{"id":"ci_x","sha":"1a"},"updateAvailable":true}"#.utf8))
        #expect(item.installed && item.installedId == "ci_x" && item.updateAvailable)
        let u = try Wire.decoder().decode(DiscoverUpdate.self, from: Data(#"""
        {"planId":"up1","from":"1a2b3c4d5e","to":"9f8e7d6c5b","changes":[{"path":"s.sh","change":"added","executable":true}],"needsReview":true,"warnings":[{"level":"warn","text":"w"}]}
        """#.utf8))
        #expect(u.title == "Changes from 1a2b3c4 to 9f8e7d6")
        #expect(DiscoverUpdate.changeWord(u.changes[0]) == "added, runs code")
        #expect(u.needsReview && u.warnings.count == 1)
    }
}
