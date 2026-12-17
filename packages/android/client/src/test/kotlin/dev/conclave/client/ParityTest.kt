package dev.conclave.client

import dev.conclave.client.logic.AgentEdit
import dev.conclave.client.logic.ChatPeople
import dev.conclave.client.logic.DeviceFiles
import dev.conclave.client.logic.missingRoute
import dev.conclave.client.model.AgentDef
import dev.conclave.client.model.ChatParticipant
import dev.conclave.client.model.Contact
import dev.conclave.client.model.FileEntry
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The agent editor, memory review, shared-chat people, connected apps and device files: the calls as the hub takes them. */
class ParityTest {
    private lateinit var server: MockWebServer

    @BeforeTest
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @AfterTest
    fun tearDown() {
        server.close()
    }

    private fun client() = ConclaveClient(server.url("/").toString(), "tok")

    private fun obj(s: String) = Json.parseToJsonElement(s).jsonObject

    private val reviewer = """{"name":"reviewer","description":"Reviews","prompt":"Be terse.","model":"anthropic/claude","tools":["Read"],"source":"project","path":"/w/.claude/agents/reviewer.md","hooks":{"pre":"x"},"maxTurns":7}"""

    // An unchanged save sends back what the hub sent: the unknown fields too, never source/path, and the project scope kept
    @Test
    fun unchangedAgentRoundTrips() = runBlocking {
        val c = client()
        server.enqueue(MockResponse(body = "[$reviewer]"))
        val raw = c.agentsJson().single()
        server.takeRequest()
        val def = ConclaveJson.decodeFromJsonElement(AgentDef.serializer(), raw)
        assertEquals("project", AgentEdit.scope(def))

        server.enqueue(MockResponse(body = reviewer))
        c.saveAgentDef(def, AgentEdit.scope(def), raw)
        val req = server.takeRequest()
        assertEquals("PUT", req.method)
        assertEquals("/api/agents/reviewer", req.url.encodedPath)
        assertEquals(JsonObject(raw - "source" - "path" + ("scope" to JsonPrimitive("project"))), obj(req.body!!.utf8()))
    }

    // A user agent saves to user; a built-in is read only and its copy keeps the name (replacing it); an own copy gets -copy
    @Test
    fun agentCopyAndScope() {
        val builtin = AgentDef(name = "planner", source = "builtin", path = "/x")
        assertTrue(AgentEdit.readOnly(builtin.source))
        assertTrue(AgentEdit.readOnly("codex"))
        assertFalse(AgentEdit.readOnly("user"))
        assertFalse(AgentEdit.readOnly("account"))
        val copy = AgentEdit.copyOf(builtin)
        assertEquals("planner", copy.name)
        assertEquals("user", copy.source)
        assertNull(copy.path)
        assertEquals("mine-copy", AgentEdit.copyOf(AgentDef(name = "mine", source = "user")).name)
        assertEquals("user", AgentEdit.scope(AgentDef(name = "a", source = "account")))
        assertNull(AgentEdit.nameError("planner", listOf("planner"), replaces = "planner"))
        assertEquals("There is already an agent called mine.", AgentEdit.nameError("mine", listOf("mine")))
        assertEquals("Use lowercase letters, numbers and dashes.", AgentEdit.nameError("My Agent", emptyList()))
        val body = AgentEdit.body(copy, "user")
        assertFalse("source" in body || "path" in body || "plugin" in body)
        assertEquals(JsonPrimitive("user"), body["scope"])
    }

    // New/Copy check the hub's list as it is now: a name made elsewhere since the refresh is never overwritten
    @Test
    fun newAgentNeverOverwritesOneMadeElsewhere(): Unit = runBlocking {
        val c = client()
        server.enqueue(MockResponse(body = """[{"name":"mine","source":"user","prompt":"theirs"}]"""))
        val e = assertFailsWith<IllegalArgumentException> { c.saveAgentFrom(AgentDef(name = "mine"), "mine", isNew = true) }
        assertEquals("There is already an agent called mine.", e.message)
        assertEquals("GET", server.takeRequest().method)
        assertEquals(1, server.requestCount)

        // a copy of a read-only agent may take its name on purpose
        server.enqueue(MockResponse(body = """[{"name":"planner","source":"builtin"}]"""))
        server.enqueue(MockResponse(body = """{"name":"planner","source":"user"}"""))
        c.saveAgentFrom(AgentDef(name = "planner", source = "user"), "planner", isNew = true, replaces = "planner")
        server.takeRequest()
        assertEquals("PUT", server.takeRequest().method)

        // but not once someone made an own agent under that name
        server.enqueue(MockResponse(body = """[{"name":"planner","source":"user"}]"""))
        assertFailsWith<IllegalArgumentException> { c.saveAgentFrom(AgentDef(name = "planner", source = "user"), "planner", isNew = true, replaces = "planner") }
    }

    // A cleared Tools says so: the hub merges over the saved agent, so a missing field would bring the old list back
    @Test
    fun clearingToolsReachesTheHub() = runBlocking {
        val c = client()
        server.enqueue(MockResponse(body = "[$reviewer]"))
        server.enqueue(MockResponse(body = reviewer))
        val def = ConclaveJson.decodeFromJsonElement(AgentDef.serializer(), obj(reviewer))
        c.saveAgentFrom(def.copy(tools = null), "reviewer", isNew = false)
        server.takeRequest()
        val body = obj(server.takeRequest().body!!.utf8())
        assertEquals(kotlinx.serialization.json.JsonNull, body["tools"])
        // an untouched list goes back as it was
        assertEquals(Json.parseToJsonElement("""["Read"]"""), AgentEdit.body(def, "project")["tools"])
    }

    @Test
    fun deletingAnAgent() = runBlocking {
        server.enqueue(MockResponse(body = """{"ok":true}"""))
        client().deleteAgent("mine")
        val r = server.takeRequest()
        assertEquals("DELETE", r.method)
        assertEquals("/api/agents/mine", r.url.encodedPath)
    }

    // The review queue: read it, then Accept all / Reject in one POST
    @Test
    fun memoryReviewQueue() = runBlocking {
        val c = client()
        server.enqueue(MockResponse(body = """[{"memory":{"id":"m1","content":"Uses pnpm"},"evidence":"I use pnpm","seenCount":1,"sessionTitle":"Build"}]"""))
        val q = c.memoryReview()
        assertEquals("m1", q.single().memory.id)
        assertEquals("Build", q.single().sessionTitle)
        assertEquals("/api/memory/review", server.takeRequest().url.encodedPath)

        server.enqueue(MockResponse(body = """{"accepted":1,"rejected":1}"""))
        val r = c.answerMemoryReview(listOf("m1"), listOf("m2"))
        assertEquals(1, r.accepted)
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/memory/review", req.url.encodedPath)
        assertEquals(obj("""{"accept":["m1"],"reject":["m2"]}"""), obj(req.body!!.utf8()))
    }

    // The people sheet: contacts, invite (joined-only by default in the UI), change access or history, remove, leave
    @Test
    fun sharedChatPeople() = runBlocking {
        val c = client()
        server.enqueue(MockResponse(body = """[{"party":"account:ana","name":"Ana"}]"""))
        assertEquals("account:ana", c.contacts().single().party)
        assertEquals("/api/contacts", server.takeRequest().url.encodedPath)

        server.enqueue(MockResponse(code = 201, body = """{"accountId":"ana","name":"Ana","state":"invited","access":"viewer","history":"joined"}"""))
        val p = c.inviteChatParticipant("s1", "account:ana", "viewer", "joined")
        assertEquals("invited", p.state)
        var req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/sessions/s1/participants", req.url.encodedPath)
        assertEquals(obj("""{"party":"account:ana","access":"viewer","history":"joined"}"""), obj(req.body!!.utf8()))

        server.enqueue(MockResponse(body = """{"accountId":"ana","access":"viewer","history":"all"}"""))
        c.updateChatParticipant("s1", "ana", history = "all")
        req = server.takeRequest()
        assertEquals("PATCH", req.method)
        assertEquals("/api/sessions/s1/participants/ana", req.url.encodedPath)
        assertEquals(obj("""{"history":"all"}"""), obj(req.body!!.utf8()))

        server.enqueue(MockResponse(body = """{"accountId":"ana","state":"removed"}"""))
        c.removeChatParticipant("s1", "ana")
        req = server.takeRequest()
        assertEquals("DELETE", req.method)
        assertEquals("/api/sessions/s1/participants/ana", req.url.encodedPath)

        server.enqueue(MockResponse(body = """{"accountId":"me","state":"left"}"""))
        c.leaveChat("s1")
        req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/sessions/s1/leave", req.url.encodedPath)
    }

    @Test
    fun peopleSheetWords() {
        val rows = listOf(
            ChatParticipant("ana", "Ana", state = "active", access = "viewer", history = "all"),
            ChatParticipant("bo", "Bo", state = "invited"),
            ChatParticipant("cy", "Cy", state = "left"),
        )
        assertEquals(listOf("ana", "bo"), ChatPeople.shown(rows).map { it.accountId })
        // the owner has no row; an active participant does not get the owner's controls
        assertTrue(ChatPeople.ownerView(rows, "owner"))
        assertFalse(ChatPeople.ownerView(rows, "ana"))
        assertEquals("Viewer, sees earlier messages", ChatPeople.line(rows[0]))
        assertEquals("Invited as participant, not joined yet", ChatPeople.line(rows[1]))
        assertEquals("bo", ChatPeople.taken(Contact("account:bo"), rows)?.accountId)
        assertNull(ChatPeople.taken(Contact("account:dee"), rows))
        // the hub refuses friend: parties, and someone already in is not offered again
        val contacts = listOf(Contact("account:bo"), Contact("account:dee"), Contact("friend:f1"))
        assertEquals(listOf("account:dee"), ChatPeople.invitable(contacts, ChatPeople.shown(rows)).map { it.party })
    }

    // Just talk follows the people: on stays on while someone is in, goes off when the last one leaves
    @Test
    fun justTalkFollowsPeople() {
        val gone = listOf(ChatParticipant("ana", state = "removed"))
        assertFalse(ChatPeople.justTalk(gone, on = true))
        assertTrue(ChatPeople.justTalk(listOf(ChatParticipant("ana", state = "invited")), on = true))
        assertFalse(ChatPeople.justTalk(listOf(ChatParticipant("ana")), on = false))
    }

    @Test
    fun connectedAppsAndRevoke() = runBlocking {
        val c = client()
        server.enqueue(MockResponse(body = """[{"id":"app1","name":"Claude","host":"claude.ai","kind":"dcr","scopes":[{"id":"memory:read","label":"Read memory"}],"createdAt":5}]"""))
        val apps = c.connectedApps()
        assertEquals("claude.ai", apps.single().host)
        assertEquals("memory:read", apps.single().scopes.single().id)
        assertEquals("/api/oauth/apps", server.takeRequest().url.encodedPath)

        server.enqueue(MockResponse(body = """{"ok":true}"""))
        c.revokeConnectedApp("app1")
        val req = server.takeRequest()
        assertEquals("DELETE", req.method)
        assertEquals("/api/oauth/apps/app1", req.url.encodedPath)
    }

    // Files: browse and read take the device and the path; a hub without the route says "not found"
    @Test
    fun deviceFiles() = runBlocking {
        val c = client()
        server.enqueue(MockResponse(body = """[{"name":"a.txt","path":"/h/a.txt","type":"file","size":3}]"""))
        c.browse("studio", "/h")
        var req = server.takeRequest()
        assertEquals("/api/devices/studio/files", req.url.encodedPath)
        assertEquals("/h", req.url.queryParameter("path"))

        server.enqueue(MockResponse(body = """{"content":"hey","truncated":false}"""))
        assertEquals("hey", c.readDeviceFile("studio", "/h/a.txt").content)
        req = server.takeRequest()
        assertEquals("/api/devices/studio/file", req.url.encodedPath)
        assertEquals("/h/a.txt", req.url.queryParameter("path"))

        server.enqueue(MockResponse(code = 404, body = """{"error":"not found"}"""))
        assertTrue(missingRoute(assertFailsWith<ConclaveApiException> { c.browse("studio", "/h") }))
        server.enqueue(MockResponse(code = 404, body = """{"error":"unknown device studio"}"""))
        assertFalse(missingRoute(assertFailsWith<ConclaveApiException> { c.browse("studio", "/h") }))
    }

    @Test
    fun deviceFilesWords() {
        assertTrue(DeviceFiles.offLimits("local", "member"))
        assertFalse(DeviceFiles.offLimits("local", "owner"))
        assertFalse(DeviceFiles.offLimits("studio", "member"))
        assertFalse(DeviceFiles.enabled(FileEntry("sock", type = "other")))
        assertTrue(DeviceFiles.enabled(FileEntry("a", type = "symlink")))
        val sorted = DeviceFiles.sorted(listOf(FileEntry("b.txt"), FileEntry("Zed", type = "dir"), FileEntry("a.txt")))
        assertEquals(listOf("Zed", "a.txt", "b.txt"), sorted.map { it.name })
        assertEquals("/h", DeviceFiles.parent("/h/code/"))
        assertEquals("/", DeviceFiles.parent("/h"))
        assertNull(DeviceFiles.parent("/"))
        assertEquals("~", DeviceFiles.parent("~/code"))
        // every root is a way in, home-relative ones expanded; no roots, the home
        assertEquals(listOf("/home/kai/code", "/srv"), DeviceFiles.starts(listOf("~/code", "/srv"), "/home/kai"))
        assertEquals(listOf("/home/kai"), DeviceFiles.starts(emptyList(), "/home/kai"))
    }
}
