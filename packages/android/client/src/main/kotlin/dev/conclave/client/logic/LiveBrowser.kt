package dev.conclave.client.logic

import dev.conclave.client.model.BrowserFrame
import dev.conclave.client.model.BrowserLiveState
import dev.conclave.client.model.Message
import dev.conclave.client.model.ToolUseBlock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.math.abs
import kotlin.math.roundToInt

/*
 * The live view of a session's browser (web features/chat/liveBrowser.ts,
 * iPad LiveBrowser.swift): when the line above the composer shows, its words,
 * and the input events Take over sends to the page.
 */
object LiveBrowser {
    /** The hub's browser tools, also when a harness hands them on as mcp__server__browser_x. */
    fun isBrowserTool(name: String): Boolean {
        val bare = if (name.startsWith("mcp__")) name.split("__").drop(2).joinToString("__") else name
        return bare.startsWith("browser_")
    }

    /** Whether the session used the browser, and whether a browser call runs now. */
    fun calls(messages: List<Message>, running: Set<String>): Pair<Boolean, Boolean> {
        var used = false
        for (m in messages) for (b in m.content) {
            if (b !is ToolUseBlock || !isBrowserTool(b.name)) continue
            used = true
            if (b.id in running) return true to true
        }
        return used to false
    }

    /** The line shows while a browser call runs, or the session's page is open on the hub, or the owner holds it. */
    fun show(used: Boolean, running: Boolean, live: BrowserLiveState?): Boolean {
        if (live?.held == true) return true
        if (!used) return false
        return running || live?.open == true
    }

    /**
     * Ask the hub again in a few seconds: a browser call runs, the page is open or held, the owner watches it,
     * or the last read [failed] for a while only (offline, busy; never confirmed closed). Else asking waits for the next browser call, Watch or the app coming back.
     */
    fun keepAsking(running: Boolean, live: BrowserLiveState?, watching: Boolean, failed: Throwable? = null): Boolean =
        running || watching || (if (failed != null) !Asks.refused(failed) else live?.open == true || live?.held == true)

    /** "Browser, working on example.com", "Browser open on example.com", "Browser: you have it, the assistant waits". */
    fun words(live: BrowserLiveState?, running: Boolean): String {
        val host = host(live?.url)
        if (live?.held == true) return "Browser: you have it, the assistant waits"
        if (running) return host?.let { "Browser, working on $it" } ?: "Browser, working"
        return host?.let { "Browser open on $it" } ?: "Browser open"
    }

    internal fun host(url: String?): String? {
        val h = url?.let { runCatching { java.net.URI(it).host }.getOrNull() }?.ifEmpty { null } ?: return null
        return h.removePrefix("www.")
    }

    /** A frame from the hub's answer; null for 204 (no newer frame). */
    fun frameOf(text: String, json: Json): BrowserFrame? = if (text.isBlank()) null else json.decodeFromString(BrowserFrame.serializer(), text)

    /** A tap on the picture, at x, y in a box of w by h: the page's pixels (move, down, up). */
    fun click(x: Double, y: Double, w: Double, h: Double, frame: BrowserFrame): List<JsonElement> {
        val px = (x * frame.width / maxOf(w, 1.0)).roundToInt()
        val py = (y * frame.height / maxOf(h, 1.0)).roundToInt()
        fun mouse(action: String, button: Boolean) = buildJsonObject {
            put("type", "mouse")
            put("action", action)
            put("x", px)
            put("y", py)
            if (button) put("button", "left")
        }
        return listOf(mouse("move", false), mouse("down", true), mouse("up", true))
    }

    /** A swipe scrolls the page: a wheel at the page's centre (a phone has no wheel). Null for a short drag. */
    fun scroll(dy: Double, boxHeight: Double, frame: BrowserFrame): List<JsonElement>? {
        if (abs(dy) < 24) return null
        return listOf(
            buildJsonObject {
                put("type", "mouse")
                put("action", "wheel")
                put("x", (frame.width / 2).toInt())
                put("y", (frame.height / 2).toInt())
                put("deltaX", 0)
                put("deltaY", (dy * frame.height / maxOf(boxHeight, 1.0)).roundToInt())
            },
        )
    }

    fun press(key: String): List<JsonElement> = listOf("down", "up").map { a ->
        buildJsonObject {
            put("type", "key")
            put("action", a)
            put("key", key)
        }
    }

    fun type(text: String): List<JsonElement> = listOf(buildJsonObject { put("type", "text"); put("text", JsonPrimitive(text)) })
}
