import Foundation
import Testing
@testable import ConclaveKit

// web features/preview/PreviewPane.tsx and chat/lineComments.ts formatComments with a pick.
struct AppPreviewTests {
    @Test func pickJoinsTheTrayAsItCame() throws {
        let p = try Wire.decoder().decode(AppPreviewPick.self, from: Data(#"""
        {"pick":{"selector":"button.save","source":"src/App.tsx:42","components":["Save","Form"],"url":"http://localhost:5173/","rect":{"x":1,"y":2,"width":3,"height":4}},"text":"<untrusted_web_content>Save</untrusted_web_content>"}
        """#.utf8))
        #expect(p.place == "src/App.tsx:42")
        #expect(p.comment("  ") == nil)
        let c = try #require(p.comment("Make it blue"))
        let diff = LineComment(path: "a.ts", line: 3, quote: "+x", text: "ok")
        #expect(LineComments.format([c]) == "A comment on the Preview:\n\nMake it blue\n<untrusted_web_content>Save</untrusted_web_content>")
        #expect(LineComments.format([diff, c]).hasPrefix("2 comments on the diff and the Preview:"))
        #expect(LineComments.whereWords([diff]) == "on the diff")
    }

    @Test func stateAndConsole() throws {
        let s = try Wire.decoder().decode(AppPreviewState.self, from: Data(#"{"running":false,"targets":[],"logs":0,"confirm":{"name":"web","command":"bun run dev"}}"#.utf8))
        #expect(!s.running && s.confirm?.command == "bun run dev")
        let logs = try Wire.decoder().decode([AppPreviewLog].self, from: Data(#"""
        [{"seq":1,"at":0,"kind":"console","level":"error","text":"boom","url":"http://x"},
         {"seq":2,"at":0,"kind":"response","text":"GET /api 502","url":"http://x/api","status":502},
         {"seq":3,"at":0,"kind":"console","level":"warning","text":"slow"}]
        """#.utf8))
        #expect(logs.map(\.isFault) == [true, true, false])
        #expect(logs[0].shownURL == nil && logs[1].shownURL == "http://x/api")
        #expect(AppPreview.help(picking: false, held: false, url: nil).hasPrefix("Live from the dev server"))
    }

    @Test func pagePoint() {
        let f = BrowserFrame(seq: 1, url: "u", width: 1440, height: 900, data: "")
        let p = LiveBrowser.pagePoint(x: 50, y: 25, box: (100, 50), frame: f)
        #expect(p.x == 720 && p.y == 450)
    }
}
