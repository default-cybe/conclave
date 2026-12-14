package dev.conclave.client

import dev.conclave.client.model.PreviewLog
import dev.conclave.client.model.PreviewPick
import dev.conclave.client.model.PreviewState
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// A Code session's Preview (web features/preview/PreviewPane.tsx, hub routes-preview.ts): the same
// calls as previewState, previewStart, previewStop, previewReload, previewView, previewLogs and
// previewPick in packages/core/src/client/index.ts. The frames come from the live browser calls.

suspend fun ConclaveClient.previewState(sessionId: String): PreviewState =
    get(p("api", "sessions", sessionId, "preview"), PreviewState.serializer())

/** Start it. An untrusted folder answers `confirm` first; send its command back to run it. */
suspend fun ConclaveClient.previewStart(sessionId: String, command: String? = null): PreviewState =
    sendJson("POST", p("api", "sessions", sessionId, "preview", "start"), buildJsonObject { if (command != null) put("command", command) }, PreviewState.serializer())

suspend fun ConclaveClient.previewStop(sessionId: String): PreviewState =
    sendJson("POST", p("api", "sessions", sessionId, "preview", "stop"), buildJsonObject { }, PreviewState.serializer())

suspend fun ConclaveClient.previewReload(sessionId: String) =
    sendUnit("POST", p("api", "sessions", sessionId, "preview", "reload"))

/** The tab's width in CSS pixels and its color scheme. */
suspend fun ConclaveClient.previewView(sessionId: String, width: Int, dark: Boolean) =
    sendUnit("POST", p("api", "sessions", sessionId, "preview", "view"), buildJsonObject {
        put("width", width)
        put("colorScheme", if (dark) "dark" else "light")
    })

@Serializable
private data class PreviewLogs(val entries: List<PreviewLog> = emptyList())

suspend fun ConclaveClient.previewLogs(sessionId: String): List<PreviewLog> =
    get(p("api", "sessions", sessionId, "preview", "logs"), PreviewLogs.serializer(), mapOf("after" to 0)).entries

/** The element at x, y in the page's pixels. */
suspend fun ConclaveClient.previewPick(sessionId: String, x: Int, y: Int): PreviewPick =
    sendJson("POST", p("api", "sessions", sessionId, "preview", "pick"), buildJsonObject {
        put("x", JsonPrimitive(x))
        put("y", JsonPrimitive(y))
    }, PreviewPick.serializer())
