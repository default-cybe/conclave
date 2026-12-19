import Testing
@testable import ConclaveKit

// The Files tab's type filter, the same cases as web core test/session/file-types.test.ts.
struct FileTypesTests {
    @Test func byExtension() {
        #expect(FileTypes.of("shot.PNG", mediaType: "application/octet-stream") == "image")
        #expect(FileTypes.of("report.pdf", mediaType: "") == "document")
        #expect(FileTypes.of("notes.md", mediaType: "") == "document")
        #expect(FileTypes.of("letter.docx", mediaType: "") == "document")
        #expect(FileTypes.of("app.tsx", mediaType: "") == "code")
        #expect(FileTypes.of("page.html", mediaType: "text/html") == "code")
        #expect(FileTypes.of("rows.csv", mediaType: "text/plain") == "data")
        #expect(FileTypes.of("sheet.xlsx", mediaType: "") == "data")
        #expect(FileTypes.of("song.mp3", mediaType: "") == "media")
        #expect(FileTypes.of("src.tar.gz", mediaType: "") == "archive")
        // the extension wins over the media type
        #expect(FileTypes.of("main.py", mediaType: "text/plain") == "code")
    }

    @Test func byMediaType() {
        #expect(FileTypes.of("picture", mediaType: "image/heic") == "image")
        #expect(FileTypes.of("voice", mediaType: "audio/webm;codecs=opus") == "media")
        #expect(FileTypes.of("doc", mediaType: "application/pdf") == "document")
        #expect(FileTypes.of("x", mediaType: "text/markdown; charset=utf-8") == "document")
        #expect(FileTypes.of("x", mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") == "data")
        #expect(FileTypes.of("x", mediaType: "application/zip") == "archive")
        #expect(FileTypes.of("x", mediaType: "text/x-rust") == "code")
        #expect(FileTypes.of("blob.bin", mediaType: "application/octet-stream") == "other")
        #expect(FileTypes.of(".env", mediaType: "") == "other")
    }

    @Test func countsFilterAndTapAgain() {
        let files = [SessionFile(key: "a", name: "a.png", mediaType: "image/png"), SessionFile(key: "b", name: "b.zip", mediaType: "application/zip"),
                     SessionFile(key: "c", name: "c.jpg", mediaType: "image/jpeg"), SessionFile(key: "d", name: "d.pdf", mediaType: "application/pdf")]
        #expect(FileTypes.counts(files).map { "\($0.label) \($0.count)" } == ["Images 2", "Documents 1", "Archives 1"])
        #expect(FileTypes.filter(files, "image").map(\.key) == ["a", "c"])
        #expect(FileTypes.filter(files, "all").count == 4)
        #expect(FileTypes.next("all", "image") == "image")
        #expect(FileTypes.next("image", "image") == "all")
    }

    @Test func viewCountsTheGroupAndNeverOpensBlank() {
        let shot = SessionFile(key: "s", group: .screenshot, name: "shot.png", mediaType: "image/png")
        let csv = SessionFile(key: "c", group: .generated, name: "rows.csv", mediaType: "text/csv")
        let inShots = FileTypes.view([shot, csv], group: "screenshot", type: "data")
        #expect(inShots.types.map { "\($0.label) \($0.count)" } == ["Images 1"])
        #expect(inShots.type == "all")
        #expect(inShots.files.map(\.key) == ["s"])
        let data = FileTypes.view([shot, csv], group: "all", type: "data")
        #expect(data.files.map(\.key) == ["c"])
        #expect(data.groups == ["generated"])
        let gone = FileTypes.view([csv], group: "screenshot", type: "data")
        #expect(gone.group == "all")
        #expect(gone.files.map(\.key) == ["c"])
    }
}
