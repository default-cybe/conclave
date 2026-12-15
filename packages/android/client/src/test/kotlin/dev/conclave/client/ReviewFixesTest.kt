package dev.conclave.client

import dev.conclave.client.logic.FolderBrowse
import dev.conclave.client.logic.IssuePick
import dev.conclave.client.logic.Launch
import dev.conclave.client.logic.Panel
import dev.conclave.client.logic.Start
import dev.conclave.client.logic.WorkflowLimits
import dev.conclave.client.model.PermissionMode
import dev.conclave.client.model.Project
import dev.conclave.client.model.ProjectLocation
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** PR #542 review: issue start order, Add and select, folder search names, settings load and routes, outgoing payloads. */
@OptIn(ExperimentalCoroutinesApi::class)
class ReviewFixesTest {
    private val setup = Start.Setup("coder", "opus", "mac", null)

    @Test
    fun `an issue start sends the note with the issue, Ultra or not`() {
        // Ultra with an issue: the hub starts the issue at once, so the note must be in that first turn
        val ultra = Start.firstSend("use the v2 api", files = false, ultra = true, issue = true, command = false)
        assertEquals("use the v2 api", ultra.prompt)
        assertFalse(ultra.later)
        // never sent twice: no second send when it went with the start
        assertEquals(Start.FirstSend("note", false), Start.firstSend("note", files = false, ultra = false, issue = true, command = false))
        // files go after the start with the note, as on the web
        assertEquals(Start.FirstSend(null, true), Start.firstSend("see the log", files = true, ultra = true, issue = true, command = false))
        // with no issue, Ultra still waits so the first turn runs in Ultra
        assertEquals(Start.FirstSend(null, true), Start.firstSend("go", files = false, ultra = true, issue = false, command = false))
    }

    @Test
    fun `the repo start payload carries the issue, and the next start without one does not`() {
        val pick = IssuePick("acme/widgets", 12)
        val first = Start.repoInput("acme/widgets", null, setup, "note", PermissionMode.DEFAULT, null, null, pick)
        val json = ConclaveJson.encodeToJsonElement(dev.conclave.client.model.RepoSessionInput.serializer(), first).jsonObject
        assertEquals(12, json["issue"]?.jsonPrimitive?.int)
        assertEquals("note", json["prompt"]?.jsonPrimitive?.content)
        // the pick is cleared after a start: the next one sends none
        val next = ConclaveJson.encodeToJsonElement(dev.conclave.client.model.RepoSessionInput.serializer(), Start.repoInput("acme/widgets", null, setup, "x", PermissionMode.DEFAULT, null, null, null)).jsonObject
        assertNull(next["issue"])
        // an issue of another repository is not sent
        assertNull(Start.repoInput("acme/other", null, setup, "x", PermissionMode.DEFAULT, null, null, pick).issue)
    }

    @Test
    fun `the workflow start payload carries the budget, folder and device`() {
        val json = ConclaveJson.encodeToJsonElement(dev.conclave.client.model.StartWorkflowInput.serializer(), Launch.startInput("review", JsonPrimitive("x"), "mac", " ~/w ", 2_000_000)).jsonObject
        assertEquals("review", json["name"]?.jsonPrimitive?.content)
        assertEquals("mac", json["device"]?.jsonPrimitive?.content)
        assertEquals("~/w", json["cwd"]?.jsonPrimitive?.content)
        assertEquals(2_000_000L, json["budget"]?.jsonObject?.get("tokens")?.jsonPrimitive?.long)
        val none = ConclaveJson.encodeToJsonElement(dev.conclave.client.model.StartWorkflowInput.serializer(), Launch.startInput("review", null, "local", "", 0)).jsonObject
        assertNull(none["budget"])
        assertNull(none["cwd"])
    }

    @Test
    fun `Add and select registers and selects the same folder`() = runTest {
        val b = FolderBrowse("/home/me/a")
        val gate = CompletableDeferred<Unit>()
        var added: String? = null
        val picked = async { b.addAndSelect({ added = it; gate.await() }, { it.message.orEmpty() }) }
        runCurrent()
        // tapping into another folder while it adds does nothing
        b.go("/home/me/b")
        gate.complete(Unit)
        assertEquals("/home/me/a", picked.await())
        assertEquals("/home/me/a", added)
        assertEquals("/home/me/a", b.state.value.path)
    }

    @Test
    fun `a failed Add as project does not block the folder`() = runTest {
        val b = FolderBrowse("/home/me/a")
        val picked = b.addAndSelect({ throw IllegalStateException("That name is taken.") }, { it.message.orEmpty() })
        assertNull(picked)
        // the folder still reads: Select and a second try stay on
        assertNull(b.state.value.error)
        assertEquals("That name is taken.", b.state.value.addError)
        assertTrue(b.canSelect("Widgets 2"))
        assertTrue(b.canSelect(null))
    }

    @Test
    fun `search finds a recent folder by its project name`() {
        val recent = listOf(Panel.FolderRow("/home/me/src/api", "api", null))
        val portal = Project("p1", "Portal", locations = listOf(ProjectLocation(device = "mac", path = "/home/me/src/api")))
        val hits = Panel.searchFolders(recent, listOf(portal), "mac", "/home/me", "Portal")
        assertEquals(listOf("/home/me/src/api"), hits.map { it.path })
        // listed once
        assertEquals(1, Panel.searchFolders(recent, listOf(portal), "mac", "/home/me", "").size)
    }

    @Test
    fun `settings read the routes again on routes updated`() {
        val e = (Frame.parse("""{"type":"routes.updated","seq":1,"ts":1}""") as Frame.Event).envelope.event
        assertTrue(WorkflowLimits.rereadsRoutes(e))
        assertTrue(WorkflowLimits.rereadsRoutes(dev.conclave.client.model.EngineEvent.ConfigUpdated()))
    }

    @Test
    fun `settings say why they could not load`() {
        assertEquals("Loading.", WorkflowLimits.loadNote(null))
        assertEquals("Could not read the hub's settings. Hub offline", WorkflowLimits.loadNote("Hub offline"))
    }
}
