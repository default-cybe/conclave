package dev.conclave.client

import dev.conclave.client.model.ReviewNotePatch
import dev.conclave.client.model.ReviewPage
import dev.conclave.client.model.ReviewRow

// The Security review desk's hub routes. An older hub answers 404 to both:
// callers fall back to the open session's transcript and notes kept in memory.

/** One page of findings, latest first (100 a page); [sessionId] keeps one session's only. */
suspend fun ConclaveClient.reviewFindings(cursor: String? = null, sessionId: String? = null): ReviewPage =
    get(p("api", "review", "findings"), ReviewPage.serializer(), mapOf("cursor" to cursor, "sessionId" to sessionId))

/** Saves the note and the fix over [revision]; a stale revision throws ConclaveApiException 409. */
suspend fun ConclaveClient.saveReviewNote(messageId: String, note: String, fix: String, revision: Long): ReviewRow =
    send("PATCH", p("api", "review", "findings", messageId), ReviewNotePatch.serializer(), ReviewNotePatch(note, fix, revision), ReviewRow.serializer())
