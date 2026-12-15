package dev.conclave.client

import dev.conclave.client.logic.LiveBrowser
import dev.conclave.client.model.BrowserFrame
import dev.conclave.client.model.BrowserLiveState
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// The live view of a session's browser (web BrowserLive.tsx, iPad LiveBrowser.swift): the same
// calls as browserLive, browserLiveFrame, browserLiveInput, browserControl and closeBrowserLive
// in packages/core/src/client/index.ts.

/** Whether the session has a tab open on the hub and whether the owner holds it. */
suspend fun ConclaveClient.browserLive(sessionId: String): BrowserLiveState =
    get(p("api", "browser", "sessions", sessionId), BrowserLiveState.serializer())

/** The newest frame after [after]; null when there is none newer (204). */
suspend fun ConclaveClient.browserLiveFrame(sessionId: String, after: Int): BrowserFrame? {
    val (bytes, _) = getBytes(p("api", "browser", "sessions", sessionId, "frame"), mapOf("after" to after))
    return LiveBrowser.frameOf(bytes.decodeToString(), json)
}

/** Input to the tab; the hub takes it only while the owner holds the browser. */
suspend fun ConclaveClient.browserLiveInput(sessionId: String, events: List<JsonElement>) =
    sendUnit("POST", p("api", "browser", "sessions", sessionId, "input"), buildJsonObject { put("events", JsonArray(events)) })

/** Take over (the session's browser tools wait) or give back. */
suspend fun ConclaveClient.browserControl(sessionId: String, take: Boolean): BrowserLiveState =
    sendJson("POST", p("api", "browser", "sessions", sessionId, "control"), buildJsonObject { put("take", JsonPrimitive(take)) }, BrowserLiveState.serializer())

/** Stop watching: the frames stop and a held browser goes back to the agent. */
suspend fun ConclaveClient.closeBrowserLive(sessionId: String) =
    sendUnit("DELETE", p("api", "browser", "sessions", sessionId, "frame"))
