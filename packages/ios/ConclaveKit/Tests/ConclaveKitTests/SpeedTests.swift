import Foundation
import Testing
@testable import ConclaveKit

// web chat speed: rateWords, secs, the turn's exact figure; plus this device's live estimate.
struct SpeedTests {
    private func msg(_ id: String, seq: Int64, role: String = "assistant", usage: String? = nil) throws -> Message {
        try decode(#"{"id":"\#(id)","seq":\#(seq),"role":"\#(role)","content":[{"type":"text","text":"x"}]"# + (usage.map { #","usage":\#($0)"# } ?? "") + "}")
    }

    @Test func rateWords() {
        #expect(Speed.rateWords(0) == "")
        #expect(Speed.rateWords(0.4) == "")
        #expect(Speed.rateWords(41.6) == "42 tok/s")
        #expect(Speed.rateWords(.nan) == "")
        #expect(Speed.rateWords(.infinity) == "")
    }

    @Test func secs() {
        #expect(Speed.secs(4200) == "4.2")
        #expect(Speed.secs(12400) == "12")
    }

    @Test func usageDecodesTimings() throws {
        let m = try msg("a", seq: 1, usage: #"{"inputTokens":1,"outputTokens":300,"ttftMs":1400,"streamMs":6400}"#)
        #expect(m.usage?.ttftMs == 1400)
        #expect(m.usage?.streamMs == 6400)
        let old = try msg("b", seq: 2, usage: #"{"inputTokens":1,"outputTokens":3}"#)
        #expect(old.usage?.ttftMs == nil && old.usage?.streamMs == nil)
    }

    @Test func turnSumsMessagesWithTimings() throws {
        let list = [
            try msg("a", seq: 1, usage: #"{"outputTokens":300,"ttftMs":1400,"streamMs":6400}"#),
            // no timings: left out
            try msg("b", seq: 2, usage: #"{"outputTokens":999}"#),
            try msg("c", seq: 3, usage: #"{"outputTokens":200,"ttftMs":800,"streamMs":5800}"#),
        ]
        let t = try #require(Speed.turn(list))
        #expect(t.tokens == 500)
        #expect(t.genMs == 10_000)
        #expect(t.rate == 50)
        #expect(t.tooltip == "500 output tokens in 10 s, first token after 1.4 s")
        #expect(Speed.rateWords(t.rate) == "50 tok/s")
    }

    @Test func turnNilWhenTooShortOrMissing() throws {
        // 200 ms of generation
        let short = try msg("a", seq: 1, usage: #"{"outputTokens":30,"ttftMs":1000,"streamMs":1200}"#)
        let bare = try msg("b", seq: 2, usage: #"{"outputTokens":30}"#)
        let empty = try msg("c", seq: 3, usage: #"{"outputTokens":0,"ttftMs":0,"streamMs":5000}"#)
        #expect(Speed.turn([short]) == nil)
        #expect(Speed.turn([bare]) == nil)
        #expect(Speed.turn([empty]) == nil)
    }

    @Test func turnEndsAtTheAsker() throws {
        let list = [
            try msg("a", seq: 1, usage: #"{"outputTokens":900,"ttftMs":100,"streamMs":1100}"#),
            try msg("u", seq: 2, role: "user"),
            try msg("b", seq: 3, usage: #"{"outputTokens":100,"ttftMs":500,"streamMs":2500}"#),
        ]
        let t = try #require(Speed.turn(list, end: list[2]))
        #expect(t.tokens == 100 && t.rate == 50)
    }

    @Test func liveRateWindow() {
        var r = LiveRate()
        #expect(r.rate(at: 0) == 0)
        // 400 chars over 2 s: 100 tokens in 2 s
        r.add(200, at: 100)
        r.add(200, at: 102)
        #expect(r.rate(at: 102) == 50)
        // under 1 s counts as 1 s
        var q = LiveRate()
        q.add(40, at: 10)
        #expect(q.rate(at: 10.2) == 10)
        // nothing for over 5 s: 0
        #expect(r.rate(at: 108) == 0)
    }
}
