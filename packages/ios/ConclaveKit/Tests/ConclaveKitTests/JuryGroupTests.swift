import Foundation
import Testing
@testable import ConclaveKit

// web chat/Group.tsx analyzeJury and util.ts splitVerdict, verdictWord, jurorSummary.
struct JuryGroupTests {
    @Test func groupsBallotAndTally() throws {
        let list = try Wire.decoder().decode([Message].self, from: Data(#"""
        [{"id":"u","role":"user","content":[{"type":"text","text":"Caddy or Traefik?"}],"createdAt":1},
         {"id":"j1","role":"assistant","kind":"aside","group":"g1","model":"openai/gpt-5.5","content":[{"type":"text","text":"**Caddy.** Simplest config. Auto TLS."}],"stopReason":"end","createdAt":2},
         {"id":"j2","role":"assistant","kind":"aside","group":"g1","model":"zai/glm-5","content":[{"type":"text","text":"**Traefik** if you run Docker labels."}],"stopReason":"end","createdAt":3},
         {"id":"j3","role":"assistant","kind":"aside","group":"g1","model":"x/y","content":[{"type":"text","text":"(failed: timeout)"}],"meta":{"failed":true},"createdAt":4},
         {"id":"j4","role":"assistant","kind":"aside","group":"g1","model":"a/b","meta":{"vote":"Caddy","reason":"Less to learn."},"content":[{"type":"text","text":"x"}],"stopReason":"end","createdAt":5},
         {"id":"v","role":"assistant","group":"g1","model":"anthropic/claude","content":[{"type":"text","text":"**Use Caddy.** Three of four agree.\n\nMore here."}],"createdAt":6},
         {"id":"n","role":"assistant","content":[{"type":"text","text":"after"}],"createdAt":7}]
        """#.utf8))
        let units = JuryGroup.units(list, debateSession: false)
        #expect(units.map(\.message.id) == ["u", "j1", "n"])
        let g = try #require(units[1].group)
        #expect(g.members.map(\.id) == ["j1", "j2", "j3", "j4"] && g.verdict?.id == "v" && !g.debate)
        let rows = g.rows(running: false)
        #expect(g.question?.id == "u" && JuryWords.followWord(rows) == "all three" && JuryWords.followWord(Array(rows.prefix(2))) == "both")
        #expect(rows[0].pick == "Caddy" && rows[0].reason == "Simplest config. Auto TLS.")
        #expect(rows[1].pick == "Traefik" && rows[1].reason == "Traefik if you run Docker labels.")
        #expect(rows[2].failed && rows[2].reason == "timeout" && rows[2].pick == nil)
        #expect(rows[3].pick == "Caddy" && rows[3].reason == "Less to learn.")
        let t = g.tally(rows)
        #expect(t.winner == "Caddy" && t.tally.map(\.pick) == ["Caddy", "Traefik"] && t.tally[0].models.count == 2)
        let s = JuryWords.split(JuryWords.text(g.verdict!))
        #expect(s.sentence == "Use Caddy." && s.rest.hasPrefix("Three of four"))
        #expect(JuryWords.verdictWord(s.sentence) == "Caddy")
        #expect(JuryWords.split("Pick Traefik for labels. Then more.").sentence == "Pick Traefik for labels.")
    }
}
