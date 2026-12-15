package dev.conclave.client

import dev.conclave.client.model.ChatInviteCard
import dev.conclave.client.model.ImportOffer
import kotlinx.serialization.builtins.ListSerializer

// Shared chats and import offers: the same calls as chatInvites ... dismissImportOffer in packages/core/src/client/index.ts.

/** Chats you were invited to: the chat's name and who added you, nothing else. */
suspend fun ConclaveClient.chatInvites(): List<ChatInviteCard> = get(p("api", "chats", "invites"), ListSerializer(ChatInviteCard.serializer()))

/** Chats you are in that someone else owns. */
suspend fun ConclaveClient.sharedChats(): List<ChatInviteCard> = get(p("api", "chats", "shared"), ListSerializer(ChatInviteCard.serializer()))

suspend fun ConclaveClient.acceptChatInvite(chatId: String) = sendUnit("POST", p("api", "chats", "invites", chatId, "accept"))

suspend fun ConclaveClient.declineChatInvite(chatId: String) = sendUnit("POST", p("api", "chats", "invites", chatId, "decline"))

/** Open offers to import a newly paired computer's past chats. */
suspend fun ConclaveClient.importOffers(): List<ImportOffer> = get(p("api", "import", "offers"), ListSerializer(ImportOffer.serializer()))

/** Not now: the hub closes the offer for good. */
suspend fun ConclaveClient.dismissImportOffer(device: String) = sendUnit("POST", p("api", "import", "offers", device, "dismiss"))
