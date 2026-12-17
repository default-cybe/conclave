import ConclaveKit
import Testing
@testable import Conclave

// A reopened meeting page takes the meeting's listener back: a second listener would start at a seq
// the first one still has to send, and the hub keeps only the first final of a seq.
@MainActor
struct MeetingListenerTests {
    private let client = ConclaveClient(baseURL: "http://127.0.0.1:1", token: "t")

    @Test func oneListenerPerMeeting() {
        let a = MeetingListener.of("mtg_test_a", client: client)
        #expect(MeetingListener.of("mtg_test_a", client: client) === a)
        #expect(MeetingListener.of("mtg_test_b", client: client) !== a)
    }

    @Test func endLetsTheMeetingGo() async {
        let a = MeetingListener.of("mtg_test_c", client: client)
        await a.end()
        #expect(!a.ending && a.phase == .idle)
        #expect(MeetingListener.of("mtg_test_c", client: client) !== a)
    }
}
