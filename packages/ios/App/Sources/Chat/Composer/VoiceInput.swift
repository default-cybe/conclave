import AVFoundation
import ConclaveKit
import Speech
import SwiftUI

/// The composer's mic (Android VoiceInput): speech recognition streams words into the box while you
/// talk; a second tap, or a pause the recognizer calls final, stops it. On device when the language
/// has an on-device model, so nothing leaves the iPad or iPhone then.
@MainActor @Observable
final class VoiceInput {
    private(set) var listening = false
    private(set) var error: String?
    /// Between the tap and the mic running (the permission asks wait): a second tap does nothing.
    @ObservationIgnored private var starting = false
    /// The meeting page's mic: its tap runs off the main actor (Swift 6 traps a main-actor closure there).
    @ObservationIgnored private let audio = ListenAudio()
    @ObservationIgnored private var task: SFSpeechRecognitionTask?
    /// Bumped on every start and stop: a result from an older run never writes into the box.
    @ObservationIgnored private var run = 0
    /// What this run last put in the box.
    @ObservationIgnored private var wrote = ""
    /// Lazy: ComposerView's @State init runs on every redraw of its parent.
    @ObservationIgnored private lazy var recognizer = SFSpeechRecognizer()

    var available: Bool { recognizer?.isAvailable ?? false }

    /// `read` gives what the box holds; the words heard follow what it held before, through `write`.
    func toggle(read: @escaping @MainActor () -> String, write: @escaping @MainActor (String) -> Void) async {
        if listening { stop(); return }
        guard !starting else { return }
        starting = true
        defer { starting = false }
        error = nil
        let asked = run
        guard await Speak.allowed() else {
            error = "Turn on Microphone and Speech Recognition for Conclave in the Settings app."
            return
        }
        // a send or leaving the chat while the permission asks waited: do not start on the old words
        guard run == asked else { return }
        do { try start(read: read, write: write) } catch {
            stop()
            self.error = (error as? SttError)?.message ?? "The microphone did not start."
        }
    }

    func stop() {
        audio.stop()
        task?.cancel()
        task = nil
        listening = false
        run += 1
    }

    private func start(read: @escaping @MainActor () -> String, write: @escaping @MainActor (String) -> Void) throws {
        guard let recognizer, recognizer.isAvailable else { error = "Speech recognition is not available now."; return }
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        if recognizer.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true }
        try audio.start()
        audio.route(pcm: nil, rec: req)
        listening = true
        run += 1
        let mine = run
        let prefix = read()
        wrote = prefix
        let lead = prefix.isEmpty || prefix.hasSuffix(" ") || prefix.hasSuffix("\n") ? prefix : prefix + " "
        task = Speak.recognize(recognizer, req) { [weak self] text, done, _ in
            Task { @MainActor in
                // a late result after Stop or a mode switch must not write into the box
                guard let self, self.listening, self.run == mine else { return }
                if let text {
                    // an Edit or a send changed the box: stop, so those words are never written over
                    guard let next = SendFlow.dictated(draft: read(), wrote: self.wrote, lead: lead, heard: text) else { return self.stop() }
                    self.wrote = next
                    write(next)
                }
                if done { self.stop() }
            }
        }
    }
}

/// Speech callbacks come on the recognizer's own queue. Closures made in these nonisolated
/// functions carry no main-actor isolation, so Swift 6 does not trap when iOS calls them there.
enum Speak {
    nonisolated static func allowed() async -> Bool {
        let speech = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0 == .authorized) } }
        guard speech else { return false }
        return await AVAudioApplication.requestRecordPermission()
    }

    /// `heard(text, final, failed)`: the best words so far, true when the turn ended (final or an error),
    /// and true when it ended in an error.
    nonisolated static func recognize(
        _ r: SFSpeechRecognizer, _ req: SFSpeechAudioBufferRecognitionRequest, heard: @escaping @Sendable (String?, Bool, Bool) -> Void
    ) -> SFSpeechRecognitionTask {
        r.recognitionTask(with: req) { result, err in
            heard(result?.bestTranscription.formattedString, (result?.isFinal ?? false) || err != nil, err != nil)
        }
    }
}
