import Foundation
import Testing
@testable import ConclaveKit

// One meeting's page (web MeetingPage.tsx, NotesPage.tsx): notes sections, the detail's transcript
// and files, answer timings, the moved calendar event, Edit meeting / Reschedule.
struct MeetingDetailTests {
    let now: Int64 = 1_000_000_000_000

    @Test func notesSplitMineAndTheirs() throws {
        let n = try JSONDecoder().decode(MeetingNotesDoc.self, from: Data(#"""
        {"summary":"Demo Friday.","decisions":["Ship it"],"actionItems":[{"who":"me","what":"Write threats","due":"Fri","taskId":"t1"},{"who":"Maya","what":"Book the room"}],"openQuestions":["Which build?"],"markdown":"x"}
        """#.utf8))
        #expect(n.hasSections && n.mine.map(\.taskId) == ["t1"] && n.theirs.map(\.who) == ["Maya"])
        let old = try JSONDecoder().decode(MeetingNotesDoc.self, from: Data(###"{"markdown":"## Notes"}"###.utf8))
        #expect(!old.hasSections && old.markdown == "## Notes")
    }

    @Test func detailReadsTranscriptAndFiles() throws {
        let d = try JSONDecoder().decode(MeetingLive.self, from: Data(#"""
        {"id":"m","status":"ended","segments":[{"seq":0,"channel":"them","text":"Hi"},{"seq":1,"channel":"me","text":"Hello"}],"files":[{"id":"f","name":"deck.pdf","size":2048}],"liveModel":{"ref":"x","note":"Not a fast model"},"briefMessageId":"b1","notesPath":".conclave/m.md"}
        """#.utf8))
        #expect(d.segments.map(\.channel) == ["them", "me"] && d.files.first?.name == "deck.pdf")
        #expect(d.liveNote == "Not a fast model" && d.meeting.briefMessageId == "b1" && d.meeting.notesPath == ".conclave/m.md")
    }

    @Test func timings() {
        var a = MeetingAnswer(id: "a", messageId: "m", createdAt: 1000)
        #expect(MeetingPageWords.timings(a) == nil)
        a.segmentEndAt = 1000
        a.firstTokenAt = 1800
        a.doneAt = 3400
        a.model = "groq/llama-4-scout"
        #expect(MeetingPageWords.timings(a) == "First word 0.8 s after they stopped, done in 2.4 s, llama-4-scout")
        #expect(MeetingPageWords.seconds(14_400) == "14 s")
    }

    @Test func movedEventAndEditWord() {
        var m = Meeting(id: "m", status: "scheduled", scheduledAt: now + 3_600_000, durationMin: 30)
        #expect(MeetingPageWords.movedTo(m, events: [.init(id: "e", start: now + 7_200_000)], now: now) == nil)
        m.calendarEventId = "e"
        #expect(MeetingPageWords.movedTo(m, events: [.init(id: "e", start: now + 7_200_000)], now: now) == now + 7_200_000)
        #expect(MeetingPageWords.movedTo(m, events: [.init(id: "e", start: now + 3_600_000)], now: now) == nil)
        #expect(MeetingPageWords.editWord(m, now: now) == "Edit meeting")
        #expect(MeetingPageWords.editWord(m, now: now + 30 * 3_600_000) == "Reschedule")
        m.startedAt = now
        #expect(MeetingPageWords.editWord(m, now: now) == nil)
    }
}
