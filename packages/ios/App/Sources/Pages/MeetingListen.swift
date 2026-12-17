import AVFoundation
import ConclaveKit
import Speech
import SwiftUI
import UIKit

/// The mic, 16 kHz s16le frames out (desktop capture.rs and cloud.rs Framer). Not on the main actor:
/// the tap runs on the audio thread, so everything it reads lives here.
final class ListenAudio: @unchecked Sendable {
    /// Made at the first start: a view's @State init runs on every redraw, and stop before start never touches it.
    private lazy var engine = AVAudioEngine()
    private let out = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!
    private var conv: AVAudioConverter?
    private var rate = 48000.0
    private let lock = NSLock()
    private var pcm: (@Sendable (Data) -> Void)?
    private var rec: SFSpeechAudioBufferRecognitionRequest?
    /// The tap is installed: a second installTap traps ("nullptr == Tap()"), a stop before start touches nothing.
    private var running = false

    /// Where the frames go: the provider's socket, or the on-device recognizer's request.
    func route(pcm: (@Sendable (Data) -> Void)?, rec: SFSpeechAudioBufferRecognitionRequest?) {
        lock.lock()
        self.pcm = pcm
        self.rec = rec
        lock.unlock()
    }

    func start() throws {
        if running { stop() }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.record, mode: .measurement, options: [])
        try session.setActive(true)
        let input = engine.inputNode
        let fmt = input.outputFormat(forBus: 0)
        // no mic (Simulator, a route change, another app holds it): a 0 Hz format makes installTap throw an ObjC exception
        guard fmt.sampleRate > 0, fmt.channelCount > 0 else { throw SttError(message: "No microphone is available now.") }
        guard let c = AVAudioConverter(from: fmt, to: out) else { throw SttError(message: "The microphone's format cannot be converted.") }
        conv = c
        rate = fmt.sampleRate
        input.installTap(onBus: 0, bufferSize: 4096, format: fmt) { [self] buf, _ in feed(buf) }
        running = true
        engine.prepare()
        try engine.start()
    }

    private func feed(_ buf: AVAudioPCMBuffer) {
        lock.lock()
        let (pcm, rec) = (self.pcm, self.rec)
        lock.unlock()
        rec?.append(buf)
        guard let pcm, let conv else { return }
        let cap = AVAudioFrameCount(Double(buf.frameLength) * 16000 / rate) + 32
        guard let o = AVAudioPCMBuffer(pcmFormat: out, frameCapacity: cap) else { return }
        let once = Once(buf)
        var err: NSError?
        conv.convert(to: o, error: &err) { _, status in
            guard let b = once.take() else { status.pointee = .noDataNow; return nil }
            status.pointee = .haveData
            return b
        }
        guard err == nil, o.frameLength > 0, let ch = o.int16ChannelData else { return }
        pcm(Data(bytes: ch[0], count: Int(o.frameLength) * 2))
    }

    func stop() {
        route(pcm: nil, rec: nil)
        guard running else { return }
        running = false
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}

/// The converter's input block may run as @Sendable: the buffer goes in once, through a box.
private final class Once: @unchecked Sendable {
    private var buf: AVAudioPCMBuffer?
    init(_ b: AVAudioPCMBuffer) { buf = b }
    func take() -> AVAudioPCMBuffer? { defer { buf = nil }; return buf }
}

/// Listening on this device (desktop meeting/mod.rs, upload.rs): the mic to the provider's socket
/// with the hub's token, or Apple's on-device recognizer when the hub says Local; turns become
/// "them" segments posted every 250 ms. The first post moves a ready meeting to live.
@MainActor @Observable
final class MeetingListener {
    enum Phase { case idle, starting, listening, paused }
    private(set) var phase = Phase.idle
    private(set) var caption = ""
    private(set) var error: String?
    /// Apple's recognizer on this device (the hub chose Local).
    private(set) var onDevice = false
    /// Lines End could not send: the meeting stays open for Retry, or End without them.
    private(set) var unsent = 0
    /// End is sending the last lines: Resume and a second End wait for it.
    private(set) var ending = false

    let meetingId: String
    let client: ConclaveClient
    /// Stable per install: the hub binds the meeting to the first app that posts.
    static var clientId: String {
        if let id = UserDefaults.standard.string(forKey: "meeting-client") { return id }
        let id = "ios-" + UUID().uuidString.prefix(12).lowercased()
        UserDefaults.standard.set(id, forKey: "meeting-client")
        return id
    }

    @ObservationIgnored private let audio = ListenAudio()
    @ObservationIgnored private var socket: URLSessionWebSocketTask?
    @ObservationIgnored private var token: SttToken?
    @ObservationIgnored private var mapper: SttMapper?
    @ObservationIgnored private var seq = SegmentSeq()
    @ObservationIgnored private var outbox = SegmentOutbox()
    @ObservationIgnored private var t0: Int64 = 0
    @ObservationIgnored private var offset: Int64 = 0
    @ObservationIgnored private var uploader: Task<Void, Never>?
    @ObservationIgnored private var reader: Task<Void, Never>?
    @ObservationIgnored private var recognizer: SFSpeechRecognizer?
    @ObservationIgnored private var recTask: SFSpeechRecognitionTask?
    @ObservationIgnored private var turnStart: Int64?
    @ObservationIgnored private var failures = 0
    /// Bumped by leave, pause, end and close: a start or reconnect from before stops at its next step.
    @ObservationIgnored private var gen = 0

    /// The on-device turn whose callbacks count: a cancelled turn's late error is ignored.
    @ObservationIgnored private var turn = 0
    @ObservationIgnored private var turnBegan: Int64 = 0
    @ObservationIgnored private var turnErrors = 0

    init(meetingId: String, client: ConclaveClient) {
        self.meetingId = meetingId
        self.client = client
    }

    /// One listener per meeting while the app runs: its outbox, seq and uploader outlive the page, so a
    /// reopen never sends a seq that still waits to go up, and a failed End keeps its lines for Retry.
    private static var held: [String: MeetingListener] = [:]
    static func of(_ meetingId: String, client: ConclaveClient) -> MeetingListener {
        if let l = held[meetingId] { return l }
        let l = MeetingListener(meetingId: meetingId, client: client)
        held[meetingId] = l
        return l
    }

    /// Start or resume listening: arm a scheduled meeting first, then the mic. Nothing records before this tap.
    func start(_ m: Meeting) async {
        guard !ending, phase == .idle || phase == .paused else { return }
        let resuming = phase == .paused || m.status == "paused"
        error = nil
        unsent = 0
        turnErrors = 0
        phase = .starting
        gen += 1
        let g = gen
        let mic = await AVAudioApplication.requestRecordPermission()
        guard g == gen else { return }
        guard mic else { return fail("Turn on Microphone for Conclave in the Settings app.") }
        do {
            if m.status == "scheduled" || m.status == "preparing" { _ = try await client.armMeeting(meetingId) }
            if resuming { try await client.setMeetingStatus(meetingId, "live") }
            // a reopen or a relaunch: the hub ignores a seq it already holds, so start after its last
            if resuming || m.status == "live" {
                let last = try await client.meetingLive(meetingId).lastSeq("them")
                seq.resume(after: last)
            }
            guard g == gen else { return }
            if t0 == 0 { t0 = nowMs() }
            // the stream first: Local checks this device can recognize on its own before the mic opens
            try await openStream(g)
            guard g == gen else { return }
            try audio.start()
        } catch {
            guard g == gen else { return }
            return fail(Self.words(error))
        }
        phase = .listening
        UIApplication.shared.isIdleTimerDisabled = true
        if uploader == nil { uploader = Task { [weak self] in await self?.uploadLoop() } }
    }

    /// The provider's socket, or the on-device recognizer when the hub says Local (409).
    private func openStream(_ g: Int) async throws {
        offset = nowMs() - t0
        let t: SttToken
        do {
            t = try await client.sttToken(meetingId)
        } catch let e where ListenWords.tokenLocal(e) {
            return try await startOnDevice(g)
        }
        guard g == gen else { throw CancellationError() }
        guard let req = t.request() else { throw SttError(message: "The speech to text address is not a websocket.") }
        onDevice = false
        token = t
        mapper = SttMapper(provider: t.provider, url: req.url)
        let ws = URLSession.shared.webSocketTask(with: req)
        socket = ws
        ws.resume()
        audio.route(pcm: { data in ws.send(.data(data)) { _ in } }, rec: nil)
        reader = Task { [weak self] in await self?.readLoop(ws) }
    }

    private func startOnDevice(_ g: Int) async throws {
        let allowed = await Speak.allowed()
        guard g == gen else { throw CancellationError() }
        let r = SFSpeechRecognizer()
        if let why = ListenWords.localBlock(authorized: allowed, onDevice: r?.supportsOnDeviceRecognition == true) { throw SttError(message: why) }
        guard let r, r.isAvailable else { throw SttError(message: "Speech recognition is not available on this device now.") }
        onDevice = true
        recognizer = r
        nextTurn()
    }

    /// One recognizer turn: its final (or its own time limit) ends it and the next starts.
    private func nextTurn() {
        guard let recognizer, phase != .idle else { return }
        recTask?.cancel()
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        // Local means this device only: never Apple's servers
        req.requiresOnDeviceRecognition = true
        audio.route(pcm: nil, rec: req)
        turnStart = nil
        turn += 1
        turnBegan = nowMs()
        let id = turn
        recTask = Speak.recognize(recognizer, req) { [weak self] text, final, failed in
            Task { @MainActor in self?.heardOnDevice(text ?? "", final: final, failed: failed, turn: id) }
        }
    }

    private func heardOnDevice(_ text: String, final: Bool, failed: Bool, turn id: Int) {
        guard id == turn, phase == .listening || phase == .starting, onDevice else { return }
        let now = nowMs() - t0
        if !text.isEmpty {
            let start = turnStart ?? now
            turnStart = start
            take(SttTurn(text: text, final: final, startMs: start, endMs: now), offset: 0)
        }
        guard final else { return }
        if ListenWords.turnEnded(&turnErrors, failed: failed, heard: turnStart != nil, afterMs: nowMs() - turnBegan) {
            return fail("Speech to text on this device stopped working. Resume to try again.")
        }
        nextTurn()
    }

    private func readLoop(_ ws: URLSessionWebSocketTask) async {
        var keep = Date()
        while !Task.isCancelled, socket === ws {
            if let k = token?.keepAlive, Date().timeIntervalSince(keep) > 5 { ws.send(.string(k)) { _ in }; keep = Date() }
            do {
                let msg = try await ws.receive()
                guard case .string(let s) = msg else { continue }
                if let t = try mapper?.on(s) { take(t, offset: offset) }
                failures = 0
            } catch {
                guard socket === ws, phase == .listening else { return }
                failures += 1
                // a dropped socket opens again with a new token; three in a row stop listening
                if failures >= 3 { return fail("Speech to text stopped. " + Self.words(error)) }
                try? await Task.sleep(for: .seconds(1))
                // paused, ended or left while it waited: no new socket
                guard !Task.isCancelled, socket === ws, phase == .listening else { return }
                do { try await openStream(gen) } catch { if !(error is CancellationError) { fail(Self.words(error)) } }
                return
            }
        }
    }

    private func take(_ t: SttTurn, offset: Int64) {
        caption = t.text
        outbox.push(seq.segment(t, offsetMs: offset, now: nowMs()))
    }

    private func uploadLoop() async {
        var wait = 0.25
        // paused or left: it sends what waits, then stops (Resume starts it again)
        while !Task.isCancelled, phase == .listening || phase == .starting || !outbox.items.isEmpty {
            try? await Task.sleep(for: .seconds(wait))
            if Task.isCancelled { break }
            let batch = outbox.take()
            if batch.isEmpty { continue }
            do {
                let ack = try await client.postSegments(meetingId, clientId: Self.clientId, t0: t0, segments: batch)
                seq.resume(after: ack.lastSeq["them"] ?? -1)
                wait = 0.25
            } catch {
                // ended, deleted, or another app holds it: stop
                if ListenWords.stops(error) { return fail(Self.words(error)) }
                outbox.putBack(batch)
                wait = min(8, wait * 2)
            }
        }
        if !Task.isCancelled { uploader = nil }
    }

    /// Leaving the page or the app: a start still on its way stops before the mic opens; listening pauses.
    func leave() async {
        if phase == .starting {
            gen += 1
            stopAudio()
            phase = .idle
        } else {
            await pause()
        }
    }

    func pause() async {
        guard phase == .listening else { return }
        gen += 1
        stopAudio()
        keepOpenTurn()
        phase = .paused
        do { try await client.setMeetingStatus(meetingId, "paused") } catch { self.error = Self.words(error) }
    }

    /// End the meeting: every waiting line goes up first, a batch at a time, then the hub writes the
    /// notes. A batch that fails keeps the meeting open with the rest: Retry, or End without them (`force`).
    func end(force: Bool = false) async {
        // a second tap, or Resume while the last lines go up, would overwrite the outbox
        guard !ending else { return }
        ending = true
        defer { ending = false }
        error = nil
        gen += 1
        stopAudio()
        keepOpenTurn()
        if phase != .idle { phase = .paused }
        // the uploader's batch in flight goes back in the outbox when it stops
        uploader?.cancel()
        await uploader?.value
        uploader = nil
        if !force {
            var rest = outbox
            let (c, id, cid, t0) = (client, meetingId, Self.clientId, t0)
            do {
                try await rest.drain { _ = try await c.postSegments(id, clientId: cid, t0: t0, segments: $0) }
                outbox = rest
            } catch {
                outbox = rest
                phase = .paused
                unsent = rest.items.count
                self.error = "\(unsent) lines did not reach the hub. \(Self.words(error)) Retry, or end without them."
                return
            }
        }
        unsent = 0
        closeAll()
        Self.held[meetingId] = nil
        do { try await client.endMeeting(meetingId) } catch { self.error = Self.words(error) }
    }

    /// The turn the mic was cut in goes up as said so far.
    private func keepOpenTurn() {
        if let s = seq.close(now: nowMs()) { outbox.push(s) }
    }

    private func stopAudio() {
        audio.stop()
        if let s = socket {
            s.send(.string(token?.closeMessage ?? "")) { _ in }
            s.cancel(with: .normalClosure, reason: nil)
        }
        socket = nil
        reader?.cancel()
        reader = nil
        recTask?.cancel()
        recTask = nil
        UIApplication.shared.isIdleTimerDisabled = false
    }

    /// Leaving the page stops the mic: it never runs hidden.
    func closeAll() {
        gen += 1
        stopAudio()
        uploader?.cancel()
        uploader = nil
        phase = .idle
    }

    private func fail(_ why: String) {
        closeAll()
        error = why
    }

    private static func words(_ e: Error) -> String { (e as? ConclaveAPIError)?.message ?? (e as? SttError)?.message ?? e.localizedDescription }
}
