import Foundation

/// A message sent while the session was idle, on screen until the hub stores it (Android ChatViewModels Pending).
public struct Outgoing: Sendable, Hashable {
    public var sessionId: String
    public var text: String
    public var files: [Attachment]
    /// Message ids held when it was sent: before the hub answers, a new user message with its words is its copy.
    public var known: Set<String>
    /// The stored message's id from the hub's answer (SendResult.messageId): then only that message is its copy.
    public var messageId: String?

    public init(sessionId: String, text: String, files: [Attachment], known: Set<String>, messageId: String? = nil) {
        self.sessionId = sessionId
        self.text = text
        self.files = files
        self.known = known
        self.messageId = messageId
    }

    /// Whether `m` is this send's stored copy. Another chat's message, or someone else's in a shared chat, never is.
    public func isAnswered(by m: Message) -> Bool {
        guard m.sessionId == sessionId, m.role == .user, m.kind == .normal else { return false }
        if let messageId { return m.id == messageId }
        return !known.contains(m.id) && !m.content.allSatisfy { $0.toolResult != nil } && m.content.visibleText == text
    }
}

/// A send the hub refused while the box already held new words or files: it stays as its own row
/// (Retry, Edit, Discard) instead of merging into them.
public struct FailedSend: Sendable, Hashable, Identifiable {
    public let id: String
    public var text: String
    public var files: [Attachment]
    public var why: String
    /// How it was sent: Retry sends it the same way, whatever the composer is set to now.
    public var justTalk: Bool
    public var steer: Bool
    /// The hub took it but no copy showed: set so the row leaves once that copy arrives.
    public var unconfirmed: Outgoing?

    public init(
        id: String = UUID().uuidString, text: String, files: [Attachment], why: String,
        justTalk: Bool = false, steer: Bool = false, unconfirmed: Outgoing? = nil
    ) {
        self.id = id
        self.text = text
        self.files = files
        self.why = why
        self.justTalk = justTalk
        self.steer = steer
        self.unconfirmed = unconfirmed
    }
}

/// A picture or document of a message the hub could not give back: Edit and Retry stop before the rewind.
public struct UnreadableFile: Error, Hashable {
    public let name: String
}

/// The send, Edit and Retry decisions of the chat (ChatModel+Send), kept here so they are tested.
public enum SendFlow {
    /// How long a sent bubble waits for the hub's copy on the socket before the chat reads its tail once.
    public static let echoWait: Duration = .seconds(8)

    /// A failed send goes back into the box only while the box is still empty.
    public static func restoresInline(draft: String, files: [Attachment]) -> Bool {
        draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && files.isEmpty
    }

    /// A send the hub took whose copy never showed (a hook may have blocked it): its words and files
    /// stay as a row, never sent again on their own.
    public static func unconfirmed(_ o: Outgoing, justTalk: Bool) -> FailedSend {
        FailedSend(
            text: o.text, files: o.files, why: "the hub has not shown it. Check the chat before you retry.",
            justTalk: justTalk, unconfirmed: o
        )
    }

    /// "Edit text only" is offered only when there are words to put back; else it would remove the message for nothing.
    public static func offersTextOnly(_ text: String) -> Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// What dictation writes for `heard`, or nil when the box changed since it last wrote `wrote`
    /// (an Edit or a send put other words there): those are never written over.
    public static func dictated(draft: String, wrote: String, lead: String, heard: String) -> String? {
        draft == wrote ? lead + heard : nil
    }

    /// The whole words of `m`: a text block a trimmed page cut (over 100 KB) is read back with `read`.
    /// Throws when one cannot be had, so Edit and Retry never rewind to a shortened message.
    public static func text(of m: Message, read: @Sendable (BlockRef) async throws -> String?) async throws -> String {
        let cut = Trimmed.cut(m)
        var content = m.content
        for i in content.indices where cut.contains(i) {
            guard case .text = content[i] else { continue }
            guard let full = try? await read(BlockRef(sessionId: m.sessionId, messageId: m.id, index: i)) else {
                throw UnreadableFile(name: "the message text")
            }
            content[i] = .text(full)
        }
        return content.visibleText
    }

    /// Every picture and document of `m` as attachments to send again; a trimmed one is read with `read`.
    /// Throws UnreadableFile when any one cannot be had, so nothing is dropped without asking.
    public static func attachments(of m: Message, read: @Sendable (BlockRef) async throws -> String?) async throws -> [Attachment] {
        var out: [Attachment] = []
        for b in m.content {
            let media: MediaBlock, name: String
            switch b {
            case .image(let x): media = x; name = "image"
            case .document(let x): media = x; name = x.title ?? "document"
            default: continue
            }
            var data = media.data
            if data == nil, let ref = BlockRef.of(media.url) { data = try? await read(ref) }
            guard let data else { throw UnreadableFile(name: name) }
            out.append(Attachment(mediaType: media.mediaType, data: data, name: name))
        }
        return out
    }

    /// The files of a waiting message this device can put back whole (`held`: what it sent), or nil when it cannot.
    public static func queuedFiles(_ item: QueuedMessage, held: [Attachment]?) -> [Attachment]? {
        if item.attachments.isEmpty { return [] }
        guard let held, held.count == item.attachments.count else { return nil }
        return held
    }
}
