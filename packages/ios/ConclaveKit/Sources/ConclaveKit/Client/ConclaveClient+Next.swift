import Foundation

// The Next look's routes (server routes-folders.ts, routes-assistant.ts). A hub answers 404 to the
// folder routes unless the caller is its owner with ui.next on.
extension ConclaveClient {
    public func chatFolders() async throws -> [ChatFolder] { try await get(["api", "chat-folders"]) }

    public func createChatFolder(name: String, color: String? = nil) async throws -> ChatFolder {
        var body: JSONObject = ["name": .string(name)]
        if let color { body["color"] = .string(color) }
        return try await send("POST", ["api", "chat-folders"], JSONValue.object(body))
    }

    /// name, color or icon; null clears color or icon.
    public func updateChatFolder(_ id: String, _ patch: JSONObject) async throws -> ChatFolder {
        try await send("PATCH", ["api", "chat-folders", id], JSONValue.object(patch))
    }

    /// The chats in it stay; they go back to the regular list.
    public func deleteChatFolder(_ id: String) async throws { try await sendUnit("DELETE", ["api", "chat-folders", id]) }

    /// Every folder id in the new order; the fresh list comes back.
    public func reorderChatFolders(_ ids: [String]) async throws -> [ChatFolder] {
        try await send("PUT", ["api", "chat-folders", "order"], JSONValue.object(["ids": .array(ids.map(JSONValue.string))]))
    }

    /// Put a chat in a folder, or take it out with nil; the fresh list comes back.
    public func fileChat(_ sessionId: String, folderId: String?) async throws -> [ChatFolder] {
        try await send("PUT", ["api", "chat-folders", "items", sessionId], JSONValue.object(["folderId": folderId.map(JSONValue.string) ?? .null]))
    }

    /// GET /api/next/themes/:id (r8 DESIGN 4.4): the pack's `native` block with its rev; nil when it is invalid.
    public func nextTheme(_ id: String) async throws -> NativePack? {
        let b: ThemePack.ThemeBody = try await get(["api", "next", "themes", id])
        return b.pack
    }

    /// GET /api/assistant/home: the one Assistant conversation, made on first use.
    public func assistantHome() async throws -> Session { try await get(["api", "assistant", "home"]) }
}
