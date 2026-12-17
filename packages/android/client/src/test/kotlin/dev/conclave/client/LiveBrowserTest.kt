package dev.conclave.client

import dev.conclave.client.logic.LiveBrowser
import dev.conclave.client.model.BrowserFrame
import dev.conclave.client.model.BrowserLiveState
import dev.conclave.client.model.Message
import dev.conclave.client.model.ToolUseBlock
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

// The same rules as web test/browser-live.test.ts and iPad LiveBrowserTests.swift.
class LiveBrowserTest {
    private val nav = Message("m1", content = listOf(ToolUseBlock("b1", "mcp__hub__browser_navigate", JsonObject(emptyMap()))))

    @Test
    fun theLineShowsWhileTheBrowserWorksOrIsOpen() {
        assertEquals(true to false, LiveBrowser.calls(listOf(nav), emptySet()))
        assertEquals(true to true, LiveBrowser.calls(listOf(nav), setOf("b1")))
        assertEquals(false, LiveBrowser.show(used = false, running = false, live = BrowserLiveState(open = true)))
        assertEquals(true, LiveBrowser.show(used = false, running = false, live = BrowserLiveState(held = true)))
        assertEquals(true, LiveBrowser.show(used = true, running = false, live = BrowserLiveState(open = true)))
        assertEquals(false, LiveBrowser.show(used = true, running = false, live = BrowserLiveState()))
        assertEquals("Browser, working on example.com", LiveBrowser.words(BrowserLiveState(url = "https://www.example.com/x"), running = true))
        assertEquals("Browser open", LiveBrowser.words(null, running = false))
        assertEquals("Browser: you have it, the assistant waits", LiveBrowser.words(BrowserLiveState(held = true), running = false))
    }

    @Test
    fun askingStopsOnceTheBrowserIsClosedAndNotWatched() {
        assertEquals(false, LiveBrowser.keepAsking(running = false, live = BrowserLiveState(), watching = false))
        assertEquals(false, LiveBrowser.keepAsking(running = false, live = null, watching = false))
        assertEquals(true, LiveBrowser.keepAsking(running = true, live = BrowserLiveState(), watching = false))
        assertEquals(true, LiveBrowser.keepAsking(running = false, live = BrowserLiveState(open = true), watching = false))
        assertEquals(true, LiveBrowser.keepAsking(running = false, live = BrowserLiveState(held = true), watching = false))
        assertEquals(true, LiveBrowser.keepAsking(running = false, live = BrowserLiveState(), watching = true))
    }

    @Test
    fun aFailedReadIsNoClosedBrowser() {
        // offline or busy: ask again, the page may be open
        assertEquals(true, LiveBrowser.keepAsking(running = false, live = null, watching = false, failed = java.io.IOException("offline")))
        assertEquals(true, LiveBrowser.keepAsking(running = false, live = null, watching = false, failed = ConclaveApiException(503, "busy")))
        // an older hub without the route, or refused: asking again will not help
        assertEquals(false, LiveBrowser.keepAsking(running = false, live = null, watching = false, failed = ConclaveApiException(404, "no")))
        assertEquals(false, LiveBrowser.keepAsking(running = false, live = BrowserLiveState(open = true), watching = false, failed = ConclaveApiException(401, "no")))
    }

    @Test
    fun aTapLandsOnThePagesPixels() {
        val f = BrowserFrame(1, "", 1280.0, 800.0, "")
        val down = LiveBrowser.click(160.0, 50.0, 320.0, 200.0, f)[1].jsonObject
        assertEquals("down", down["action"]!!.jsonPrimitive.content)
        assertEquals(640, down["x"]!!.jsonPrimitive.int)
        assertEquals(200, down["y"]!!.jsonPrimitive.int)
        assertNull(LiveBrowser.scroll(10.0, 200.0, f))
        assertEquals(400, LiveBrowser.scroll(100.0, 200.0, f)!![0].jsonObject["deltaY"]!!.jsonPrimitive.int)
        assertNull(LiveBrowser.frameOf("", ConclaveJson))
    }
}
