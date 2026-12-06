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
}
