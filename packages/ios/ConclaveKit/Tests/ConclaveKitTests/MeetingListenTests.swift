import Foundation
import Testing
@testable import ConclaveKit

// desktop src-tauri meeting/cloud.rs and upload.rs tests
struct MeetingListenTests {
    @Test func tokenRequests() {
        let a = SttToken(provider: "assemblyai", url: "wss://streaming.assemblyai.com/v3/ws?format_turns=true", token: "tok", expiresAt: 1)
        let ra = a.request()
        let qa = URLComponents(url: ra!.url!, resolvingAgainstBaseURL: false)!.queryItems!
        #expect(qa.contains(URLQueryItem(name: "token", value: "tok")))
        #expect(qa.contains(URLQueryItem(name: "encoding", value: "pcm_s16le")))
        #expect(ra?.value(forHTTPHeaderField: "Authorization") == nil)
        #expect(a.keepAlive == nil)
        let jwt = SttToken(provider: "deepgram", url: "wss://api.deepgram.com/v1/listen?sample_rate=16000", token: "a.b.c", expiresAt: 1)
        #expect(jwt.request()?.value(forHTTPHeaderField: "Authorization") == "Bearer a.b.c")
        let key = SttToken(provider: "deepgram", url: "wss://api.deepgram.com/v1/listen", token: "k", expiresAt: 1)
        #expect(key.request()?.value(forHTTPHeaderField: "Authorization") == "Token k")
        #expect(key.closeMessage.contains("CloseStream"))
        #expect(SttToken(provider: "deepgram", url: "https://x", token: "k", expiresAt: 1).request() == nil)
    }

    @Test func assemblyTurns() throws {
        var m = SttMapper(provider: "assemblyai", url: URL(string: "wss://x/ws?format_turns=true"))
        let partial = #"{"type":"Turn","end_of_turn":false,"transcript":"is the","words":[{"text":"is","start":100,"end":200},{"text":"the","start":210,"end":300},{"text":"demo","start":310,"end":400}]}"#
        #expect(try m.on(partial) == SttTurn(text: "is the demo", final: false, startMs: 100, endMs: 400))
        // the unformatted end of turn is not the final while format_turns is on
        let raw = #"{"type":"Turn","end_of_turn":true,"turn_is_formatted":false,"transcript":"is the demo ready","words":[{"text":"is","start":100,"end":200}]}"#
        #expect(try m.on(raw)?.final == false)
        let done = #"{"type":"Turn","end_of_turn":true,"turn_is_formatted":true,"transcript":"Is the demo ready?","words":[{"text":"Is","start":100,"end":200},{"text":"ready?","start":500,"end":700}]}"#
        #expect(try m.on(done) == SttTurn(text: "Is the demo ready?", final: true, startMs: 100, endMs: 700))
        #expect(try m.on(#"{"type":"Begin"}"#) == nil)
        var threw = false
        do { _ = try m.on(#"{"error":"bad token"}"#) } catch { threw = error is SttError }
        #expect(threw)
    }

    @Test func deepgramJoinsPieces() throws {
        var m = SttMapper(provider: "deepgram", url: nil)
        func r(_ t: String, _ s: Double, _ d: Double, final: Bool, speech: Bool = false) -> String {
            #"{"type":"Results","start":\#(s),"duration":\#(d),"is_final":\#(final),"speech_final":\#(speech),"channel":{"alternatives":[{"transcript":"\#(t)"}]}}"#
        }
        #expect(try m.on(r("is the", 1, 0.5, final: false)) == SttTurn(text: "is the", final: false, startMs: 1000, endMs: 1500))
        #expect(try m.on(r("is the demo", 1, 1, final: true)) == SttTurn(text: "is the demo", final: false, startMs: 1000, endMs: 2000))
        #expect(try m.on(r("ready", 2, 0.5, final: false))?.text == "is the demo ready")
        #expect(try m.on(r("ready", 2, 0.5, final: true, speech: true)) == SttTurn(text: "is the demo ready", final: true, startMs: 1000, endMs: 2500))
        #expect(try m.on(#"{"type":"UtteranceEnd"}"#) == nil)
    }

    @Test func segmentsAndOutbox() {
        var seq = SegmentSeq()
        let p = seq.segment(SttTurn(text: "is the", final: false, startMs: 0, endMs: 100), offsetMs: 50, now: 9)
        let f = seq.segment(SttTurn(text: "is the demo", final: true, startMs: 0, endMs: 300), offsetMs: 50, now: 9)
        let n = seq.segment(SttTurn(text: "next", final: false, startMs: 400, endMs: 500), offsetMs: 50, now: 9)
        #expect(p.seq == 0 && f.seq == 0 && n.seq == 1)
        #expect(f.startMs == 50 && f.endMs == 350 && f.finalAt == 9 && p.finalAt == nil)
        var box = SegmentOutbox()
        box.push(p)
        box.push(f)
        box.push(n)
        // the final replaced its waiting partial
        #expect(box.items.map(\.seq) == [0, 1] && box.items[0].final)
        let batch = box.take()
        #expect(batch.count == 2 && box.items.isEmpty)
        box.putBack(batch)
        #expect(box.items.count == 2)
        var big = SegmentOutbox()
        for i in 0..<300 { big.push(MeetingSegment(seq: i, startMs: 0, endMs: 0, text: "x", final: true)) }
        #expect(big.items.count == SegmentOutbox.capacity && big.dropped == 44 && big.items.first?.seq == 44)
        #expect(big.take().count == 32)
    }

    @Test func liveDetailAndWho() throws {
        let j = #"{"id":"mt0","sessionId":"smt","status":"live","createdAt":1,"audioClientId":"cli_desktop","answers":[{"id":"a1","messageId":"ma1","question":"Ready?","state":"streaming","createdAt":2}]}"#
        let l = try JSONDecoder().decode(MeetingLive.self, from: Data(j.utf8))
        #expect(l.meeting.status == "live" && l.answers.first?.messageId == "ma1" && l.audioClientId == "cli_desktop")
        #expect(!ListenWords.canListen(l.meeting, holder: "cli_desktop", me: "ios-1"))
        #expect(ListenWords.canListen(l.meeting, holder: "ios-1", me: "ios-1"))
        #expect(ListenWords.canListen(Meeting(id: "x", status: "scheduled"), holder: nil, me: "ios-1"))
        #expect(!ListenWords.canListen(Meeting(id: "x", status: "ended"), holder: nil, me: "ios-1"))
        #expect(ListenWords.tokenLocal(ConclaveAPIError(status: 409, message: "Local")))
        #expect(!ListenWords.tokenLocal(ConclaveAPIError(status: 412, message: "No key")))
        #expect(ListenWords.stops(ConclaveAPIError(status: 404, message: "")) && !ListenWords.stops(ConclaveAPIError(status: 502, message: "")))
    }

    // a new listener on a meeting with finals 0...99 starts at 100: the hub ignores a seq it already holds
    @Test func resumeAfterTheHubsLastSeq() throws {
        let j = #"{"id":"mt0","status":"paused","createdAt":1,"segments":[{"seq":98,"channel":"them","text":"a"},{"seq":99,"channel":"them","text":"b"},{"seq":120,"channel":"me","text":"c"}]}"#
        let l = try JSONDecoder().decode(MeetingLive.self, from: Data(j.utf8))
        #expect(l.lastSeq("them") == 99 && l.lastSeq("me") == 120)
        var seq = SegmentSeq()
        seq.resume(after: l.lastSeq("them"))
        #expect(seq.segment(SttTurn(text: "new", final: true, startMs: 0, endMs: 1), offsetMs: 0, now: 1).seq == 100)
        // never back: a later, lower lastSeq leaves it
        seq.resume(after: 5)
        #expect(seq.next == 101)
        var fresh = SegmentSeq()
        fresh.resume(after: try JSONDecoder().decode(MeetingLive.self, from: Data(#"{"id":"m","status":"ready"}"#.utf8)).lastSeq("them"))
        #expect(fresh.next == 0)
    }

    @Test func ackCarriesLastSeq() throws {
        let a = try JSONDecoder().decode(SegmentAck.self, from: Data(#"{"accepted":2,"lastSeq":{"me":-1,"them":99}}"#.utf8))
        #expect(a.accepted == 2 && a.lastSeq["them"] == 99 && a.lastSeq["me"] == -1)
        // an older hub without lastSeq still decodes
        #expect(try JSONDecoder().decode(SegmentAck.self, from: Data(#"{"accepted":1}"#.utf8)).lastSeq.isEmpty)
    }

    private actor Posts {
        var batches: [[Int]] = []
        var failAt: Int?
        init(failAt: Int?) { self.failAt = failAt }
        func post(_ b: [MeetingSegment]) throws {
            if batches.count == failAt { failAt = nil; throw ConclaveAPIError(status: 502, message: "down") }
            batches.append(b.map(\.seq))
        }
    }

    // End sends the whole outbox, a batch at a time, not one best-effort batch
    @Test func drainSendsEveryBatch() async throws {
        var box = SegmentOutbox()
        for i in 0..<SegmentOutbox.capacity { box.push(MeetingSegment(seq: i, startMs: 0, endMs: 0, text: "x", final: true)) }
        let ok = Posts(failAt: nil)
        try await box.drain { try await ok.post($0) }
        let sent = await ok.batches
        #expect(sent.count == 8 && sent.flatMap { $0 } == Array(0..<SegmentOutbox.capacity) && box.items.isEmpty)
    }

    // a failed batch stays with the rest, in order, for Retry
    @Test func drainKeepsTheBacklogOnFailure() async {
        var box = SegmentOutbox()
        for i in 0..<100 { box.push(MeetingSegment(seq: i, startMs: 0, endMs: 0, text: "x", final: true)) }
        let flaky = Posts(failAt: 1)
        var threw = false
        do { try await box.drain { try await flaky.post($0) } } catch { threw = true }
        #expect(threw)
        #expect(await flaky.batches == [Array(0..<32)])
        #expect(box.items.map(\.seq) == Array(32..<100))
        try? await box.drain { try await flaky.post($0) }
        let all = await flaky.batches.flatMap { $0 }
        #expect(box.items.isEmpty && all == Array(0..<100))
    }

    // Local never falls back to Apple's servers: no permission or no on-device support records nothing
    @Test func localNeedsOnDeviceSpeech() {
        #expect(ListenWords.localBlock(authorized: true, onDevice: true) == nil)
        #expect(ListenWords.localBlock(authorized: false, onDevice: true)?.contains("Speech Recognition") == true)
        let why = ListenWords.localBlock(authorized: true, onDevice: false) ?? ""
        #expect(why.contains("nothing was recorded") && why.contains("Settings > Meetings"))
    }

    @Test func fileFormIsOneFileField() {
        let b = String(decoding: MeetingFileForm.body(name: "a\"b\r\n.txt", type: "text/plain", data: Data("hi".utf8), boundary: "XX"), as: UTF8.self)
        #expect(b == "--XX\r\nContent-Disposition: form-data; name=\"file\"; filename=\"ab.txt\"\r\nContent-Type: text/plain\r\n\r\nhi\r\n--XX--\r\n")
        #expect(String(decoding: MeetingFileForm.body(name: "", type: "", data: Data(), boundary: "B"), as: UTF8.self).contains("filename=\"file\"\r\nContent-Type: application/octet-stream"))
        let f = try? JSONDecoder().decode(MeetingLive.MeetingFile.self, from: Data(#"{"id":"mfl_1","name":"a.pdf","size":3,"note":"No pdftotext"}"#.utf8))
        #expect(f?.note == "No pdftotext")
    }

    @Test func fileOverTheHubsLimitIsRefused() {
        #expect(MeetingFileForm.refuse(name: "a.pdf", size: MeetingFileForm.maxBytes) == nil)
        #expect(MeetingFileForm.refuse(name: "a.pdf", size: MeetingFileForm.maxBytes + 1)?.contains("a.pdf is over 10 MB") == true)
    }

    // End or Pause mid-turn: the words so far go up as that turn's final, the next turn starts after it
    @Test func closeFinalizesTheOpenTurn() {
        var seq = SegmentSeq()
        _ = seq.segment(SttTurn(text: "one", final: true, startMs: 0, endMs: 10), offsetMs: 0, now: 1)
        #expect(seq.close(now: 2) == nil)
        _ = seq.segment(SttTurn(text: "two so", final: false, startMs: 20, endMs: 30), offsetMs: 0, now: 3)
        let s = seq.close(now: 4)
        #expect(s?.seq == 1 && s?.final == true && s?.text == "two so" && s?.finalAt == 4)
        #expect(seq.next == 2 && seq.close(now: 5) == nil)
        var box = SegmentOutbox()
        box.push(MeetingSegment(seq: 1, startMs: 20, endMs: 30, text: "two so", final: false))
        box.push(s!)
        #expect(box.items == [s!])
    }

    // an error on each new on-device turn would restart the mic for ever; silence also ends a turn with one
    @Test func onDeviceErrorsStopAfterThreeFastOnes() {
        var row = 0
        #expect(!ListenWords.turnEnded(&row, failed: true, heard: false, afterMs: 100))
        #expect(!ListenWords.turnEnded(&row, failed: true, heard: false, afterMs: 100))
        #expect(ListenWords.turnEnded(&row, failed: true, heard: false, afterMs: 100))
        row = 0
        for _ in 0..<5 { #expect(!ListenWords.turnEnded(&row, failed: true, heard: false, afterMs: 60_000)) }
        _ = ListenWords.turnEnded(&row, failed: true, heard: false, afterMs: 100)
        #expect(!ListenWords.turnEnded(&row, failed: false, heard: true, afterMs: 100) && row == 0)
    }

    // each line heard is a meeting.segment: the prep panel reads again only when the meeting or its prep changed
    @Test func prepReloadsOnlyOnPrepEvents() {
        #expect(MeetingWords.touchesPrep("meeting.prep") && MeetingWords.touchesPrep("meeting.updated"))
        #expect(!MeetingWords.touchesPrep("meeting.segment") && !MeetingWords.touchesPrep("meeting.answer"))
    }
}
