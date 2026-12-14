import Foundation
import Testing
@testable import ConclaveKit

// web conversation/units.ts replySources and replyResults.
struct ReplySourcesTests {
    @Test func citedFirstElseAllOnePerHost() throws {
        let list = try Wire.decoder().decode([Message].self, from: Data(#"""
        [{"id":"u","seq":1,"role":"user","content":[{"type":"text","text":"Caddy and Cloudflare?"}]},
         {"id":"a","seq":2,"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"WebSearch","input":{"query":"caddy"}},{"type":"tool_use","id":"t2","name":"WebFetch","input":{"url":"https://www.cloudflare.com/ips/"}}]},
         {"id":"r","seq":3,"role":"user","content":[{"type":"tool_result","toolUseId":"t1","content":"2","meta":{"results":[{"title":"Caddy docs","url":"https://caddyserver.com/docs/"},{"title":"Caddy forum","url":"https://caddy.community/t/1"},{"title":"More docs","url":"https://caddyserver.com/docs/caddyfile"}]}},{"type":"tool_result","toolUseId":"t2","content":"ok"}]},
         {"id":"b","seq":4,"role":"assistant","content":[{"type":"text","text":"See [the docs](https://caddyserver.com/docs) and <https://www.cloudflare.com/ips>."}]}]
        """#.utf8))
        let results = Dictionary(uniqueKeysWithValues: list.flatMap(\.content).compactMap(\.toolResult).map { ($0.toolUseId, $0) })
        let cited = ReplySources.forTurn(list, end: list[3], results: results)
        #expect(cited.map(\.host) == ["caddyserver.com", "cloudflare.com"])
        #expect(cited.map(\.n) == [1, 2])
        // nothing linked: every result, one per host
        let all = ReplySources.list("No links here.", ReplySources.results(list, results))
        #expect(all.map(\.host) == ["caddyserver.com", "caddy.community", "cloudflare.com"])
        #expect(ReplySources.list("x", []).isEmpty)
    }
}
