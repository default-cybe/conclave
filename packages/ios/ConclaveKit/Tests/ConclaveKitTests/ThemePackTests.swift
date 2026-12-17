import Foundation
import Testing
@testable import ConclaveKit

// The Next look's theme pack on iOS (r8 DESIGN 4.11) and the live progress parse (#571); the same cases
// as Android's ThemePackTest.kt.
struct ThemePackTests {
    private let body = #"""
        {"theme":{},"rev":"abc123def456","warnings":[],
         "native":{"schema":1,"id":"kai-night","name":"Kai night","extends":"black",
           "colors":{"light":{"page":"#fdf9fdff"},"dark":{"page":"#1a1220ff","base":"#f08be0ff"}},
           "shape":{"radius":{"composer":14,"send":10},"border":{"composer":1}},
           "space":{"density":"compact","rowTouch":44},
           "fonts":{"faces":[{"family":"Literata","src":["fonts/L.ttf"],"weight":"200 900"}],"roles":{"ui":{"family":"Source Sans 3"}}},
           "type":{"meta":{"size":12.5,"line":17}},
           "slots":{"composer.card.right":["mic","send"],"composer.bottom.right":["options","preview"]},
           "motion":{"use":{"message.arrive":"none"}},"icons":{"map":{}},"panels":[],"future":{"x":1}}}
        """#

    @Test func readsNativeAndIgnoresTheRest() throws {
        let p = try #require(ThemePack.fromResponse(Data(body.utf8)))
        #expect(p.id == "kai-night")
        #expect(p.rev == "abc123def456")
        #expect(p.colors?.dark?["page"] == "#1a1220ff")
        #expect(p.radius("composer") == 14)
        #expect(p.space?.rowTouch == 44)
        #expect(p.fonts?.roles?["ui"]?.family == "Source Sans 3")
    }

    @Test func invalidPackIsNil() {
        #expect(ThemePack.fromResponse(Data(#"{"theme":{},"resolved":null,"native":null,"errors":[]}"#.utf8)) == nil)
        #expect(ThemePack.fromResponse(Data("junk".utf8)) == nil)
    }

    @Test func hex() {
        #expect(ThemePack.rgba("#1a1220ff")?.rgb == 0x1A1220)
        #expect(ThemePack.rgba("#1a122080")?.alpha == Double(0x80) / 255)
        #expect(ThemePack.rgba("#1a1220")?.rgb == 0x1A1220)
        #expect(ThemePack.rgba("#fff")?.rgb == 0xFFFFFF)
        #expect(ThemePack.rgba("oklch(0.5 0.1 200)") == nil)
        #expect(ThemePack.mix(0x000000, 0xFFFFFF, 0.5) == 0x808080)
        #expect(ThemePack.mix(0x102030, 0x102030, 0.3) == 0x102030)
    }

    @Test func composerSlotsKeepEssentials() throws {
        let d = ThemePack.composer(nil)
        #expect(d[ThemePack.cardLeft] == ["plus", "model"])
        #expect(d[ThemePack.bottomLeft] == ["edits", "usage"])
        #expect(d[ThemePack.bottomRight]?.suffix(2) == ["options", "context"])
        let p = try #require(ThemePack.fromResponse(Data(body.utf8)))
        let s = ThemePack.composer(p)
        // the pack's order; unknown "preview" skipped; talk comes back
        #expect(s[ThemePack.cardRight] == ["mic", "send"])
        #expect(s[ThemePack.bottomRight] == ["options", "talk"])
        #expect(s[ThemePack.cardLeft] == ["plus", "model"])
        #expect(s[ThemePack.bottomLeft]?.first == "edits")
        // an id in two slots stays in the first
        var dup = p
        dup.slots = [ThemePack.cardLeft: ["plus", "send", "model"], ThemePack.cardRight: ["send"]]
        let t = ThemePack.composer(dup)
        #expect(t[ThemePack.cardLeft] == ["plus", "send", "model"])
        #expect(t[ThemePack.cardRight] == [])
    }

    @Test func packIdAndPrefs() throws {
        #expect(ThemePack.id(of: NextPrefs(theme: "magenta")) == "magenta")
        let p = try decode(#"{"look":"next","theme":"black","pack":"kai-night"}"#, as: NextPrefs.self)
        #expect(ThemePack.id(of: p) == "kai-night")
        #expect(p.patch == ["next": .object(["look": .string("next"), "theme": .string("black"), "adaptive": .bool(false), "pack": .string("kai-night")])])
        #expect(ThemePack.isBuiltin("bindery") && ThemePack.isBuiltin("adaptive") && !ThemePack.isBuiltin("kai-night"))
    }

    @Test func progressBytes() throws {
        let p = try #require(ProgressParse.parse("Downloading model\n 318/640 MB  21.0 MB/s"))
        #expect(p.bytes && p.done == 318e6 && p.total == 640e6)
        #expect(ProgressParse.percent(p) == 49)
        #expect(ProgressParse.amount(p) == "318 MB / 640 MB")
        #expect(ProgressParse.parse("got 1.5 GiB of 3 GiB")?.done == 1.5 * 1_073_741_824)
    }

    @Test func progressCounts() {
        #expect(ProgressParse.parse("[12/40] Compiling foo")?.done == 12)
        #expect(ProgressParse.parse("copied 12 of 40 files")?.total == 40)
        #expect(ProgressParse.parse("50% done") == nil)
        #expect(ProgressParse.parse("41/40") == nil)
        #expect(ProgressParse.parse("see src/main/foo") == nil)
        // \r redraws: the newest wins
        #expect(ProgressParse.parse("10/100 MB\r20/100 MB\r30/100 MB")?.done == 30e6)
        #expect(ProgressParse.amount(ProgressParse.Seen(done: 12, total: 40, bytes: false)) == "12 / 40")
    }
}
