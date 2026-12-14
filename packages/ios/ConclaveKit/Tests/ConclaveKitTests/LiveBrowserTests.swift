import Foundation
import Testing
@testable import ConclaveKit

// Port of the web's test/browser-live.test.ts cases, plus the tap and swipe mapping.
struct LiveBrowserTests {
    @Test func showsWhileABrowserCallRunsOrThePageIsOpen() {
        var m = Message(id: "m1", role: .assistant)
        m.content = [.toolUse(ToolUseBlock(id: "b1", name: "mcp__conclave__browser_navigate", input: [:])),
                     .toolUse(ToolUseBlock(id: "r1", name: "Read", input: [:]))]
        #expect(LiveBrowser.isBrowserTool("browser_click") && !LiveBrowser.isBrowserTool("Bash"))
        let idle = LiveBrowser.calls([m], running: ["r1"])
        #expect(idle.used && !idle.running)
        #expect(LiveBrowser.calls([m], running: ["b1"]).running)
        #expect(!LiveBrowser.show(used: true, running: false, live: BrowserLive(open: false, held: false)))
        #expect(LiveBrowser.show(used: true, running: false, live: BrowserLive(open: true, held: false)))
        #expect(!LiveBrowser.show(used: false, running: false, live: BrowserLive(open: true, held: false)))
        #expect(LiveBrowser.show(used: false, running: false, live: BrowserLive(open: false, held: true)))
        let page = BrowserLive(open: true, held: false, url: "https://www.example.com/a")
        #expect(LiveBrowser.words(page, running: true) == "Browser, working on example.com")
        #expect(LiveBrowser.words(page, running: false) == "Browser open on example.com")
        #expect(LiveBrowser.words(nil, running: true) == "Browser, working")
    }

    @Test func tapsAndSwipesMapToThePagePixels() {
        let f = BrowserFrame(seq: 1, url: "", width: 1280, height: 800, data: "")
        let click = LiveBrowser.click(x: 320, y: 100, box: (640, 400), frame: f)
        #expect(click.count == 3)
        #expect(click[1]["x"]?.number == 640 && click[1]["y"]?.number == 200 && click[1]["button"]?.string == "left")
        #expect(LiveBrowser.scroll(dy: 10, boxHeight: 400, frame: f) == nil)
        #expect(LiveBrowser.scroll(dy: 100, boxHeight: 400, frame: f)?.first?["deltaY"]?.number == 200)
        #expect(LiveBrowser.press("Enter").map { $0["action"]?.string } == ["down", "up"])
    }
}
