import Foundation
import Testing
@testable import ConclaveKit

// A send is acknowledged only by its own chat's stored copy; a failed send never merges into the next
// draft; Edit, Retry and a queued Edit never drop a file they could not put back (audit ios-2, ios-3, ios-12).
struct SendFlowTests {
    private func msg(_ id: String, _ role: Role = .user, session: String = "s1", _ content: [ContentBlock] = [.text("hi")]) -> Message {
        Message(id: id, sessionId: session, seq: 1, role: role, kind: .normal, content: content, createdAt: 1)
    }

    private func sent(messageId: String? = nil) -> Outgoing {
        Outgoing(sessionId: "s1", text: "hi", files: [], known: ["old"], messageId: messageId)
    }

    @Test func theNewUserMessageWithItsWordsIsItsCopy() {
        let o = sent()
        #expect(o.isAnswered(by: msg("new")))
        #expect(!o.isAnswered(by: msg("old")))
        #expect(!o.isAnswered(by: msg("new", .assistant)))
        // a tool result rides in a user message and is not yours
        #expect(!o.isAnswered(by: msg("new", .user, [.toolResult(ToolResultBlock(toolUseId: "t1"))])))
    }

    @Test func anotherChatsMessageNeverAnswersIt() {
        #expect(!sent().isAnswered(by: msg("new", session: "s2")))
        #expect(!sent(messageId: "m9").isAnswered(by: msg("m9", session: "s2")))
    }

    @Test func someoneElsesWordsInASharedChatDoNotAnswerIt() {
        #expect(!sent().isAnswered(by: msg("new", .user, [.text("from a coauthor")])))
    }

    @Test func onceTheHubNamedItsIdOnlyThatMessageAnswersIt() {
        let o = sent(messageId: "m9")
        #expect(o.isAnswered(by: msg("m9")))
        // same words, other id: someone else's or an older copy
        #expect(!o.isAnswered(by: msg("m8")))
    }

    @Test func aFailedSendGoesBackOnlyIntoAnEmptyBox() {
        let doc = Attachment(mediaType: "application/pdf", data: "AAAA", name: "b.pdf")
        #expect(SendFlow.restoresInline(draft: "", files: []))
        #expect(SendFlow.restoresInline(draft: "  \n", files: []))
        #expect(!SendFlow.restoresInline(draft: "next message", files: []))
        // the next draft's file alone keeps the failed files out of it
        #expect(!SendFlow.restoresInline(draft: "", files: [doc]))
    }

    @Test func editAndRetryReadEveryFileBack() async throws {
        let ref = BlockRef(sessionId: "s1", messageId: "u1", index: 1)
        let m = msg("u1", .user, [
            .text("look"),
            .image(MediaBlock(mediaType: "image/png", data: "PNG")),
            .document(MediaBlock(mediaType: "application/pdf", url: ref.url, title: "spec.pdf")),
        ])
        let files = try await SendFlow.attachments(of: m) { r in r == ref ? "PDF" : nil }
        #expect(files == [
            Attachment(mediaType: "image/png", data: "PNG", name: "image"),
            Attachment(mediaType: "application/pdf", data: "PDF", name: "spec.pdf"),
        ])
    }

    @Test func aFileThatCannotBeReadStopsEditAndRetry() async {
        let ref = BlockRef(sessionId: "s1", messageId: "u1", index: 1)
        let m = msg("u1", .user, [.text("look"), .document(MediaBlock(mediaType: "application/pdf", url: ref.url, title: "spec.pdf"))])
        struct Down: Error {}
        await #expect(throws: UnreadableFile(name: "spec.pdf")) {
            try await SendFlow.attachments(of: m) { _ in throw Down() }
        }
        await #expect(throws: UnreadableFile(name: "spec.pdf")) {
            try await SendFlow.attachments(of: m) { _ in nil }
        }
        // no data and no block to read it from
        let bare = msg("u2", .user, [.image(MediaBlock(mediaType: "image/png"))])
        await #expect(throws: UnreadableFile(name: "image")) {
            try await SendFlow.attachments(of: bare) { _ in "X" }
        }
    }

    @Test func aSendTheHubNeverShowedStaysAsARowWithItsFilesAndMode() {
        let doc = Attachment(mediaType: "application/pdf", data: "AAAA", name: "b.pdf")
        let o = Outgoing(sessionId: "s1", text: "hi", files: [doc], known: ["old"])
        let row = SendFlow.unconfirmed(o, justTalk: true)
        #expect(row.text == "hi" && row.files == [doc] && row.justTalk && !row.steer)
        // its late copy takes the row off; someone else's message does not
        #expect(row.unconfirmed?.isAnswered(by: msg("new")) == true)
        #expect(row.unconfirmed?.isAnswered(by: msg("new", .user, [.text("other")])) == false)
    }

    @Test func aFailedRowRemembersHowItWasSent() {
        let f = FailedSend(text: "hi", files: [], why: "x", justTalk: true, steer: true)
        #expect(f.justTalk && f.steer)
        let plain = FailedSend(text: "hi", files: [], why: "x")
        #expect(!plain.justTalk && !plain.steer && plain.unconfirmed == nil)
    }

    @Test func editTextOnlyIsOfferedOnlyWithWords() {
        #expect(SendFlow.offersTextOnly("look"))
        // a file-only message: the offer would remove it and put nothing back
        #expect(!SendFlow.offersTextOnly(""))
        #expect(!SendFlow.offersTextOnly(" \n"))
    }

    @Test func dictationNeverWritesOverWordsAnEditPutInTheBox() {
        #expect(SendFlow.dictated(draft: "B so", wrote: "B so", lead: "B ", heard: "so far") == "B so far")
        // Edit put failed A above B while the mic ran
        #expect(SendFlow.dictated(draft: "A\nB so", wrote: "B so", lead: "B ", heard: "so far") == nil)
    }

    @Test func editAndRetryReadTheWholeOfACutText() async throws {
        let long = String(repeating: "a", count: 100_001)
        let m = Message(
            id: "u1", sessionId: "s1", seq: 1, role: .user, kind: .normal,
            content: [.text(String(long.prefix(100_000))), .text("tail")], meta: ["trimmed": [["index": 0, "bytes": 100_003]]]
        )
        let text = try await SendFlow.text(of: m) { r in r.index == 0 && r.messageId == "u1" ? long : nil }
        #expect(text == [ContentBlock.text(long), .text("tail")].visibleText)
        #expect(text.count > m.content.visibleText.count)
        struct Down: Error {}
        await #expect(throws: UnreadableFile.self) { try await SendFlow.text(of: m) { _ in throw Down() } }
        // an uncut message is never read again
        let plain = try await SendFlow.text(of: msg("u2")) { _ in throw Down() }
        #expect(plain == "hi")
    }

    @Test func aQueuedEditPutsItsFilesBackOrStaysQueued() {
        let doc = Attachment(mediaType: "application/pdf", data: "AAAA", name: "b.pdf")
        var item = PendingQueue.item("a_1", text: "", attachments: [doc], whenBusy: "queue", at: 1)
        #expect(SendFlow.queuedFiles(item, held: [doc]) == [doc])
        // queued from another device, or this app no longer holds it
        #expect(SendFlow.queuedFiles(item, held: nil) == nil)
        #expect(SendFlow.queuedFiles(item, held: []) == nil)
        item.attachments = []
        #expect(SendFlow.queuedFiles(item, held: nil) == [])
    }
}
