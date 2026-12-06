import Foundation
import Testing
@testable import ConclaveKit

// web features/meeting/Prep.tsx and MeetingForm.tsx: prep words, new draft, framed steering.
struct MeetingPrepTests {
    let now: Int64 = 1_000_000_000_000

    @Test func prepViewAndWords() throws {
        let v = try JSONDecoder().decode(PrepView.self, from: Data(#"""
        {"state":"done","draft":"new","edited":"mine","at":1000000000000,"editedAt":999990000000,"sources":{"sessions":14,"commits":9,"files":3},"extra":["s9"]}
        """#.utf8))
        #expect(v.text == "mine" && v.extra == ["s9"] && !v.busy)
        #expect(PrepWords.newDraft(v, kept: nil))
        #expect(!PrepWords.newDraft(v, kept: v.at))
        #expect(PrepWords.meta(v, now: now + 7_200_000).hasSuffix("from 14 chats, 9 commits, 3 files"))
        #expect(PrepWords.meta(v, now: now + 7_200_000).hasPrefix("Edited "))

        let p = PrepProgress(phase: "map", done: 34, total: 120, startedAt: now - 60_000, medianMs: 6000)
        // 86 left * 6 s / 3 parallel = 172 s, rounded up to 3 min
        #expect(PrepWords.progress(p, now: now) == "Reading chats 34 of 120, about 3 min left")
        #expect(PrepWords.progress(PrepProgress(phase: "inventory", startedAt: now - 12_000), now: now) == "Finding your chats, workflows and commits, 12s")

        let e = try JSONDecoder().decode(PrepEstimate.self, from: Data(#"{"tokens":620000,"sessions":212,"model":"Opus 5.5","usd":3.1}"#.utf8))
        #expect(PrepWords.approval(e) == "This reads 212 chats, about 620K tokens on Opus 5.5 (about $3.10). Continue?")
    }

    @Test func steering() {
        #expect(PrepWords.framed(" Be brief. ", long: false).contains("---\nBe brief.\n---\nLength: 1 to 4 bullets"))
        #expect(PrepWords.steeringEdited("x", preset: nil))
        #expect(PrepWords.steeringEdited("", preset: "custom"))
        #expect(!PrepWords.steeringEdited("x", preset: "demo"))
        let rows = PrepWords.extraRows(ticked: ["a"], found: [Session(id: "a"), Session(id: "b")], titles: [:])
        #expect(rows.map(\.id) == ["a", "b"] && rows[0].title == "A ticked chat")
    }
}
