import Foundation
import Testing
@testable import ConclaveKit

// web settings/reflectWords.ts: the report's words, and skill ideas on the learnings list.
struct ReflectReportTests {
    @Test func reportWordsAndIdeas() throws {
        let json = #"{"range":"week","start":0,"end":1,"generatedAt":0,"insights":"basic","headline":"h","totals":{"chats":1,"sessions":2,"hoursActive":31.5,"tokens":18400000,"costUsd":42.7,"projects":1},"rhythm":{"heatmap":[],"messages":30,"activeDays":1,"longestStreak":1,"busiestDay":{"date":"2026-11-03","count":40},"lateNightShare":0.3},"fun":{"topTool":{"name":"Bash","count":3},"memoriesAdded":2},"excluded":{"health":0,"incognito":2}}"#
        let r = try JSONDecoder().decode(ReflectReport.self, from: Data(json.utf8))
        #expect(!r.isEmpty)
        let big = ReflectReportWords.big(r.totals)
        #expect(big[0].0 == "3" && big[0].1 == "1 chat, 2 sessions" && big[1].0 == "32" && big[2].1 == "tokens, $42.70" && big[3].1 == "project")
        #expect(ReflectReportWords.heat(0, max: 10) == 0 && ReflectReportWords.heat(1, max: 10) == 1 && ReflectReportWords.heat(10, max: 10) == 4)
        #expect(ReflectReportWords.day("2026-11-03") == "Tue 3 Nov")
        // the late line says the share, so the rhythm line leaves it out
        #expect(ReflectReportWords.late(r.rhythm.lateNightShare, messages: r.rhythm.messages) != nil)
        #expect(ReflectReportWords.rhythm(r.rhythm) == "1 active day, longest streak 1 day, busiest Tue 3 Nov with 40 messages.")
        #expect(ReflectReportWords.fun(r.fun).map(\.0) == ["Most-used tool", "Memories added"])
        #expect(ReflectReportWords.excluded(r) == "Left out: 2 incognito chats. Only titles and short summaries are read, never mail, files or tool output.")
        let l = try JSONDecoder().decode(LearningsList.self, from: Data(#"{"items":[],"ideasAt":5,"ideas":[{"id":"i1","kind":"routine","name":"n","description":"d","examples":["a"]}]}"#.utf8))
        #expect(l.ideas.first?.kind == "routine" && l.ideasAt == 5)
    }
}
