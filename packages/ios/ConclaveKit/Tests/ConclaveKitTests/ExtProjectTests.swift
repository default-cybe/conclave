import Foundation
import Testing
@testable import ConclaveKit

// web extensions/shared/ProjectPicker.tsx, TrustBanner.tsx, hooks/model.ts scopes
struct ExtProjectTests {
    private func s(_ id: String, _ cwd: String, device: String = "local", at: Int64) -> Session {
        var x = Session(id: id, updatedAt: at)
        x.cwd = cwd
        x.device = device
        return x
    }

    @Test func recentFoldersAndTypedPaths() {
        let list = [s("a", "~/code/x", at: 5), s("b", "/srv/y", at: 9), s("c", "/home/kai/code/x", at: 3), s("d", "/far", device: "d1", at: 20), s("e", "~", at: 30), s("f", "rel", at: 1)]
        #expect(ExtProject.recentFolders(list, home: "/home/kai/") == ["/srv/y", "/home/kai/code/x"])
        #expect(ExtProject.recentFolders(list, home: nil) == ["/srv/y", "/home/kai/code/x"])
        #expect(ExtProject.shortPath("/home/kai/code/x") == "~/code/x")
        #expect(ExtProject.shortPath("/root") == "~")
        #expect(ExtProject.resolve(" ~/code/x/ ", home: "/home/kai") == .success("/home/kai/code/x"))
        #expect(ExtProject.resolve("/", home: nil) == .success("/"))
        #expect(ExtProject.resolve("code/x", home: "/home/kai") == .failure(.init("Use a full path on the hub that starts with / or ~/.")))
        #expect(ExtProject.resolve("~", home: nil) == .failure(.init("The hub did not say where its home folder is. Type the full path that starts with /.")))
        #expect(ExtProject.resolve("  ", home: nil) == .failure(.init("Type a folder path, for example /home/kai/code/conclave.")))
    }

    @Test func trustWordsAndProjectHookScope() throws {
        let t = try JSONDecoder().decode(ProjectTrustInfo.self, from: Data(#"{"cwd":"/p","trusted":false,"hooks":1,"allow":2,"mcpServers":0,"files":["/p/.claude/settings.json"]}"#.utf8))
        #expect(t.needsTrust)
        #expect(ExtProject.trustWhat(t) == "1 hook and 2 allow rules")
        #expect(ExtProject.inFolder(t.files[0], cwd: "/p/") == ".claude/settings.json")
        #expect(!ProjectTrustInfo(cwd: "/p", trusted: false).needsTrust)
        #expect(try JSONDecoder().decode(ProjectTrustInfo.self, from: Data(#"{"cwd":"/p","trusted":false,"hooks":0,"allow":0,"files":[],"hunt":true}"#.utf8)).needsTrust)

        let ov = try JSONDecoder().decode(HooksOverview.self, from: Data(#"{"events":[{"event":"PreToolUse","groups":[{"matcher":"Bash","source":"config","hooks":[{"type":"command","command":"a"}]},{"matcher":"Edit","source":"project","hooks":[{"type":"command","command":"b"}]},{"source":"project","hooks":[{"type":"command","command":"c"}]}]}]}"#.utf8))
        let proj = HookEdit.scope(ov, project: true)
        #expect(proj["PreToolUse"]?.array?.count == 2)
        #expect(HookEdit.userScope(ov)["PreToolUse"]?.array?.count == 1)
        #expect(HookEdit.index(ov.events[0], 2, project: true) == 1)
        let removed = HookEdit.remove(proj, at: HookRef(event: "PreToolUse", group: 1, handler: 0))
        #expect(removed["PreToolUse"]?.array?.count == 1)
    }
}
