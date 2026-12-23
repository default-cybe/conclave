package dev.conclave.client

import dev.conclave.client.SecurityProjectStore.Status
import dev.conclave.client.logic.SecurityLoginForm
import dev.conclave.client.logic.SecurityProjects
import dev.conclave.client.logic.StateTone
import dev.conclave.client.model.ReviewRow
import dev.conclave.client.model.ReviewSurface
import dev.conclave.client.model.SecurityProjectInput
import dev.conclave.client.model.SecurityProjectPatch
import dev.conclave.client.model.SecurityRetest
import dev.conclave.client.model.SecurityScope
import dev.conclave.client.model.SecurityTest
import dev.conclave.client.model.SurfaceEntry
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Security projects: the hub's answers, the page's views, and what the store does with late, wrong and refused answers. */
class SecurityProjectsTest {
    private lateinit var server: MockWebServer
    private lateinit var client: ConclaveClient

    /** Holds back the next answer after it was read, until completed. */
    private var hold: CompletableDeferred<Unit>? = null
    private val read = CompletableDeferred<Unit>()
    private val hub = object : HubCalls {
        override suspend fun <T> api(block: suspend (ConclaveClient) -> T): T {
            val gate = hold
            hold = null
            val answer = block(client)
            if (gate != null) {
                read.complete(Unit)
                gate.await()
            }
            return answer
        }
    }

    @BeforeTest
    fun setUp() {
        server = MockWebServer()
        server.start()
        client = ConclaveClient(server.url("/").toString(), "t")
    }

    @AfterTest
    fun tearDown() {
        server.close()
    }

    private fun answer(body: String, code: Int = 200) = server.enqueue(MockResponse(code = code, body = body))
    private fun project(name: String = "Acme", at: Long = 1, id: String = "p1") = """{"id":"$id","name":"$name","device":"mac","cwd":"/w/acme","brief":"b","inbox":"","archived":false,"createdAt":1,"updatedAt":$at}"""
    private fun detail(name: String = "Acme", at: Long = 1, id: String = "p1", logins: String = "[]") = """{"project":${project(name, at, id)},"sessions":[{"id":"s1"}],"logins":$logins}"""
    private fun row(id: String, state: String = "confirmed", severity: String? = null, status: String? = null, title: String = id, at: Long = 1, entry: String? = null, cwe: String? = null) =
        ReviewRow(id, "s1", createdAt = at, title = title, state = state, location = "src/$id.ts:1", severity = severity, status = status, entry = entry, cwe = cwe)

    // ------------------------------------------------------------ the hub's answers

    @Test
    fun readsAFullProject() = runBlocking {
        answer(
            """{"project":${project()},"scope":{"state":"ok","inScope":["a.test"],"outOfScope":["b.test"],"lab":[],"expires":"2027-01-01"},
            "sessions":[{"id":"s1","title":"Hunt","status":"running","model":"m","createdAt":1,"updatedAt":2,"findings":1}],
            "findings":[{"id":"f1","sessionId":"s1","title":"IDOR","state":"confirmed","status":"dismissed","statusReason":"Known","entry":"GET /a","cwe":"CWE-639","severity":"high"}],"more":true,
            "surface":[{"sessionId":"s1","createdAt":1,"entries":[{"entry":"GET /a","where":"a.ts:1"}]}],
            "sweeps":[{"huntClass":"idor","sites":4,"checked":2,"leads":1,"sessionId":"s1","at":1}],
            "bugs":[{"id":"b1","title":"Bug","status":"reported","severity":"high","cvss":7.5}],
            "tests":[{"entry":"GET /a","weakness":"CWE-639","role":"viewer","result":"vulnerable","evidence":"e","sessionId":"s1","at":3}],
            "retests":[{"id":"r1","subject":"f1","result":"still","evidence":"e","sessionId":"s1","at":4}],
            "logins":[{"id":"l1","label":"viewer","hosts":["a.test"],"username":"u","headers":["Cookie"],"password":true,"updatedAt":1}],"later":1}""",
        )
        val d = client.securityProject("p1")
        assertEquals("/api/security/projects/p1", server.takeRequest().url.encodedPath)
        assertEquals(listOf("a.test"), d.scope.inScope)
        assertEquals("Known", d.findings[0].statusReason)
        assertTrue(d.more)
        assertEquals("a.ts:1", d.surface[0].entries[0].where)
        assertEquals(7.5, d.bugs[0].cvss)
        assertEquals("viewer", d.tests!![0].role)
        assertEquals("still", d.retests!![0].result)
        assertTrue(d.logins!![0].password)
    }

    @Test
    fun anOlderHubsProjectStillReads() = runBlocking {
        answer("""{"project":{"id":"p1","name":"Acme"},"findings":[{"id":"f1","sessionId":"s1"}]}""")
        val d = client.securityProject("p1")
        assertNull(d.project.inbox)
        assertNull(d.tests)
        assertNull(d.retests)
        assertNull(d.logins)
        assertNull(d.findings[0].status)
        assertEquals("none", d.scope.state)
    }

    @Test
    fun writesOnlyWhatChanged() = runBlocking {
        answer(project())
        client.updateSecurityProject("p1", SecurityProjectPatch(brief = "", updatedAt = 7))
        val patch = server.takeRequest()
        assertEquals("PATCH", patch.method)
        assertEquals("""{"brief":"","updatedAt":7}""", patch.body?.utf8())
        answer(project())
        client.createSecurityProject(SecurityProjectInput("Acme", "mac", "/w/acme", inScope = listOf("a.test")))
        val made = server.takeRequest()
        assertEquals("POST", made.method)
        assertEquals("""{"name":"Acme","device":"mac","cwd":"/w/acme","inScope":["a.test"],"outOfScope":[]}""", made.body?.utf8())
        // a note saved without a status names none, so the hub leaves it
        answer("""{"id":"f1"}""")
        client.saveReviewNote("f1", "n", "", 2)
        assertEquals("""{"note":"n","fix":"","revision":2}""", server.takeRequest().body?.utf8())
        answer("""{"id":"f1"}""")
        client.saveReviewNote("f1", "n", "", 2, "dismissed", "Known")
        assertEquals("""{"note":"n","fix":"","revision":2,"status":"dismissed","statusReason":"Known"}""", server.takeRequest().body?.utf8())
    }

    @Test
    fun untouchedSecretsAreLeftOutOfTheRequest() = runBlocking {
        val login = """{"id":"l1","label":"viewer"}"""
        answer(login)
        client.saveSecurityLogin("p1", SecurityLoginForm.input("viewer", "a.test", "", "", false, null, editing = true), "l1")
        val kept = server.takeRequest()
        assertEquals("/api/security/projects/p1/logins/l1", kept.url.encodedPath)
        assertEquals("""{"label":"viewer","hosts":["a.test"],"username":""}""", kept.body?.utf8())
        answer(login)
        client.saveSecurityLogin("p1", SecurityLoginForm.input("viewer", "a.test", "", "", true, emptyList(), editing = true), "l1")
        assertEquals("""{"label":"viewer","hosts":["a.test"],"username":"","password":null,"headers":{}}""", server.takeRequest().body?.utf8())
        answer(login)
        client.saveSecurityLogin("p1", SecurityLoginForm.input("viewer", "a.test", "u", " pw ", false, listOf(SecurityLoginForm.Header("Cookie", "c=1")), editing = false))
        val added = server.takeRequest()
        assertEquals("POST", added.method)
        assertEquals("""{"label":"viewer","hosts":["a.test"],"username":"u","password":" pw ","headers":{"Cookie":"c=1"}}""", added.body?.utf8())
    }

    // ------------------------------------------------------------ the views

    @Test
    fun needsWorkIsOpenWorstFirstAndOnce() {
        val rows = listOf(
            row("low", severity = "low", at = 9), row("high", severity = "high"), row("partial", state = "partial", severity = "high", at = 8),
            row("no", state = "refuted", severity = "high"), row("done", severity = "high", status = "fixed"),
            row("high", severity = "medium", at = 0),
        )
        assertEquals(listOf("high", "partial", "low"), SecurityProjects.needsWork(rows).map { it.id })
        // the newest record of the same finding says it is closed: the older one needs no work
        assertEquals(emptyList(), SecurityProjects.needsWork(listOf(row("a", at = 2, status = "fixed"), row("a", at = 1))))
        assertEquals("1 confirmed, 0 partial, 0 refuted, 1 closed, 0 entry points, 0 not tested", SecurityProjects.countsLine(listOf(row("a"), row("b", status = "fixed")), emptyList(), tested = true))
    }

    @Test
    fun endpointsMergeAcrossChatsWithTheirTests() {
        val surface = listOf(
            ReviewSurface("s1", 1, listOf(SurfaceEntry("GET /orders/:id", "a.ts:1"), SurfaceEntry("POST /login", "b.ts:1"))),
            ReviewSurface("s2", 2, listOf(SurfaceEntry("GET /orders/{orderId}", "a.ts:9"))),
        )
        val tests = listOf(
            SecurityTest("GET /orders/42", "CWE-639", "viewer", "clean", at = 1),
            SecurityTest("GET /orders/42", "CWE-639", "viewer", "vulnerable", at = 2),
            SecurityTest("GET /orders/42", "CWE-79", "", "clean", at = 2),
            SecurityTest("GET /health", "CWE-200", "", "blocked", at = 1),
        )
        val list = SecurityProjects.endpoints(surface, listOf(row("f1", severity = "high", entry = "GET /orders/7")), tests)
        assertEquals(listOf("GET /orders/:id", "GET /health", "POST /login"), list.map { it.entry })
        assertEquals(listOf("a.ts:1", "a.ts:9"), list[0].where)
        assertEquals(listOf("f1"), list[0].rows.map { it.id })
        assertEquals("1 vulnerable, 1 clean", SecurityProjects.coverage(list[0].tests))
        assertEquals(listOf("POST /login"), list.filter { it.tests.isEmpty() }.map { it.entry })
        assertEquals("GET" to "/health", list[1].method to list[1].path)
    }

    @Test
    fun weaknessesLeaveOutRefutedAndPutUnnamedLast() {
        val rows = listOf(row("a"), row("b", cwe = "CWE-79", severity = "low"), row("c", title = "cwe-639 in orders", severity = "high"), row("d", state = "refuted", cwe = "CWE-22"))
        assertEquals(listOf("CWE-639", "CWE-79", null), SecurityProjects.weaknesses(rows).map { it.cwe })
    }

    @Test
    fun retestsAreOfOneSubjectNewestFirst() {
        val list = listOf(SecurityRetest("1", "f1", at = 1), SecurityRetest("2", "f1", at = 2), SecurityRetest("3", "f2", at = 3))
        assertEquals(listOf("2", "1"), SecurityProjects.retestsOf(list, "f1").map { it.id })
        assertEquals(emptyList(), SecurityProjects.retestsOf(null, "f1"))
        assertEquals("still there" to StateTone.FAULT, SecurityProjects.retestWord("still"))
    }

    @Test
    fun scopeSaysWhenHuntsCannotRelyOnIt() {
        val line = { s: SecurityScope -> SecurityProjects.scopeLine(s, "Mac", "2026-12-23") }
        assertTrue(line(SecurityScope("offline")).text.startsWith("Mac is offline"))
        assertTrue(line(SecurityScope("ok", inScope = listOf("a"), expires = "2026-12-22")).warn)
        assertEquals("In scope: a, b, c and 1 more, until 2026-12-23", line(SecurityScope("ok", inScope = listOf("a", "b", "c", "d"), expires = "2026-12-23")).text)
        assertFalse(line(SecurityScope("ok")).warn)
    }

    @Test
    fun aHomeFolderIsTheSamePlace() {
        assertTrue(SecurityProjects.samePlace("mac", "~/hunts/acme", "mac", "/Users/me/hunts/acme/"))
        assertFalse(SecurityProjects.samePlace("mac", "~/hunts/acme", "pc", "~/hunts/acme"))
        assertFalse(SecurityProjects.samePlace("mac", "/home/a/x", "mac", "/home/b/x"))
    }

    @Test
    fun aValueInTheHeaderNameIsRefusedAndNotRepeated() {
        val p = assertNotNull(SecurityLoginForm.problem("viewer", "a.test", listOf(SecurityLoginForm.Header("Cookie: secret=1", ""))))
        assertEquals(SecurityLoginForm.Field.HEADERS, p.field)
        assertFalse("secret" in p.text)
        assertEquals(SecurityLoginForm.Field.HOSTS, SecurityLoginForm.problem("viewer", " ", null)?.field)
        assertNull(SecurityLoginForm.problem("viewer", "a.test", null))
    }

    // ------------------------------------------------------------ the store

    @Test
    fun aReadThatBeganBeforeASaveKeepsTheSavedValues() = runBlocking {
        val store = SecurityProjectStore("p1", hub)
        answer(detail(logins = """[{"id":"l1","label":"old"}]"""))
        store.load()
        answer(detail(logins = """[{"id":"l1","label":"old"}]"""))
        val gate = CompletableDeferred<Unit>()
        hold = gate
        val late = launch { store.load() }
        read.await()
        answer(project("Renamed", at = 5))
        store.patch(SecurityProjectPatch(name = "Renamed", updatedAt = 1))
        answer("", code = 204)
        store.removeLogin("l1")
        gate.complete(Unit)
        late.join()
        val d = assertNotNull(store.state.value.detail)
        assertEquals("Renamed", d.project.name)
        assertEquals(emptyList(), d.logins)
    }

    @Test
    fun aConflictReadsTheLatestAndThrows() = runBlocking {
        val store = SecurityProjectStore("p1", hub)
        answer(detail())
        store.load()
        answer("""{"error":"The project changed"}""", code = 409)
        answer(detail("Theirs", at = 9))
        val e = assertFailsWith<ConclaveApiException> { store.patch(SecurityProjectPatch(name = "Mine", updatedAt = 1)) }
        assertEquals(409, e.status)
        assertEquals("Theirs", store.state.value.detail?.project?.name)
    }

    @Test
    fun anAnswerForAnotherProjectNeverLands() = runBlocking {
        val store = SecurityProjectStore("p1", hub)
        answer(detail("Other", id = "p2"))
        store.load()
        assertEquals(Status.ERROR, store.state.value.status)
        assertNull(store.state.value.detail)
        answer(detail())
        store.load()
        answer(project("Other", at = 9, id = "p2"))
        assertFailsWith<IllegalStateException> { store.patch(SecurityProjectPatch(name = "x")) }
        assertEquals("Acme", store.state.value.detail?.project?.name)
    }

    @Test
    fun aMissingProjectIsNotAnOldHub() = runBlocking {
        val gone = SecurityProjectStore("p1", hub)
        answer("{}", code = 404)
        answer("""{"items":[]}""")
        gone.load()
        assertEquals(Status.GONE, gone.state.value.status)
        val old = SecurityProjectStore("p1", hub)
        answer("{}", code = 404)
        answer("{}", code = 404)
        old.load()
        assertEquals(Status.UNAVAILABLE, old.state.value.status)
    }

    @Test
    fun aFailedReadKeepsWhatIsShown() = runBlocking {
        val store = SecurityProjectStore("p1", hub)
        answer(detail())
        store.load()
        answer("{}", code = 500)
        store.load()
        assertEquals("Acme", store.state.value.detail?.project?.name)
        assertNotNull(store.state.value.error)
        Unit
    }

    @Test
    fun aLoginValueIsNotKept() = runBlocking {
        val store = SecurityProjectStore("p1", hub)
        answer(detail())
        store.load()
        answer("""{"id":"l1","label":"viewer","headers":["Cookie"],"password":true}""")
        val input = SecurityLoginForm.input("viewer", "a.test", "", "hunter2", false, listOf(SecurityLoginForm.Header("Cookie", "hunter2")), editing = false)
        store.saveLogin(input, null)
        assertEquals("viewer", store.state.value.detail?.logins?.single()?.label)
        assertFalse("hunter2" in store.state.value.toString())
        assertFalse("hunter2" in input.toString())
        // refused: the error has none either
        answer("""{"error":"Bad host"}""", code = 400)
        val e = assertFailsWith<ConclaveApiException> { store.saveLogin(input, null) }
        assertFalse("hunter2" in e.toString())
    }
}
