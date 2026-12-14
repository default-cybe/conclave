import Testing
@testable import ConclaveKit

// The viewer's choices (App Media/MediaViewer.swift, Android Media.kind): audio, PDF and text open in
// the viewer as pictures and video do; anything else keeps Quick Look.
struct MediaViewerWordsTests {
    @Test func eachTypeHasItsView() {
        #expect(FileWords.viewerKind("image/png") == .picture)
        #expect(FileWords.viewerKind("video/mp4") == .video)
        #expect(FileWords.viewerKind("audio/mpeg", name: "song.mp3") == .audio)
        #expect(FileWords.viewerKind("application/pdf") == .pdf)
        #expect(FileWords.viewerKind("application/octet-stream", name: "plan.pdf") == .pdf)
        #expect(FileWords.viewerKind("text/markdown; charset=utf-8", name: "notes.md") == .text)
        #expect(FileWords.viewerKind("application/json") == .text)
        #expect(FileWords.viewerKind("application/zip", name: "a.zip") == nil)
        // the bar's facts under the name
        #expect(FileWords.facts("audio/mpeg", size: 2048, name: "song.mp3") == "MPEG, 2.0 KB")
    }
}
