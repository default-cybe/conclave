package dev.conclave.client

import dev.conclave.client.logic.BugBoard
import dev.conclave.client.logic.DeepLink
import dev.conclave.client.logic.Palette
import dev.conclave.client.model.SecurityBug
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The Bug dashboard: the hub's answer, and its counts, filters, search and order (web BugDashboard.tsx). */
class BugBoardTest {
    private fun bug(id: String, status: String = "reported", severity: String = "high", cvss: Double? = null, reportedAt: String = "") =
        SecurityBug(id = id, title = "Bug $id", status = status, severity = severity, cvss = cvss, reportedAt = reportedAt)

    private fun ids(list: List<SecurityBug>) = list.map { it.id }

    @Test fun readsTheHubsBugsAndTellsAHubWithoutThem() = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            val client = ConclaveClient(server.url("/").toString(), "t")
            server.enqueue(MockResponse(body = """{"items":[{"id":"b1","title":"T","cvss":null,"url":"https://a.test/1","reportedAt":"2026-12-01","later":1}]}"""))
            val b = client.bugs().single()
            assertEquals("/api/bugs", server.takeRequest().url.encodedPath)
            assertNull(b.cvss)
            assertEquals("2026-12-01", b.reportedAt)
            server.enqueue(MockResponse(code = 404, body = """{"error":"not found"}"""))
            assertTrue(assertFailsWith<ConclaveApiException> { client.bugs() }.isMissingRoute())
        } finally {
            server.close()
        }
    }

    @Test fun sortsByStatusThenWorstAndPutsUnknownWordsLast() {
        val list = listOf(bug("new", "later"), bug("closed", "closed", "critical"), bug("low", severity = "low"), bug("h7", cvss = 7.0), bug("h", cvss = null), bug("h8", cvss = 8.1), bug("todo", "to-report", "low"))
        assertEquals(listOf("todo", "h8", "h7", "h", "low", "closed", "new"), ids(BugBoard.sorted(list)))
        assertEquals(listOf("closed", "h8", "h7", "new", "h", "low", "todo"), ids(BugBoard.sorted(list, BugBoard.Sort.SEVERITY)))
    }

    @Test fun latestReportedComesFirstAndNotReportedLast() {
        val list = listOf(bug("none"), bug("old", reportedAt = "2026-08-14"), bug("new", reportedAt = "2026-12-15"))
        assertEquals(listOf("new", "old", "none"), ids(BugBoard.sorted(list, BugBoard.Sort.REPORTED)))
    }

    @Test fun everyWordOfTheSearchMustMatch() {
        val b = SecurityBug("b", title = "Reset link stays valid", target = "Portal", vendor = "Initech", cwe = "CWE-640", ref = "INI-882", note = "secret")
        listOf("", "  ", "portal RESET", "initech cwe-640", "ini-882").forEach { assertTrue(BugBoard.matches(b, it), it) }
        assertFalse(BugBoard.matches(b, "portal cookie"))
        assertFalse(BugBoard.matches(b, "secret"))
        assertEquals(listOf("x"), ids(BugBoard.shown(listOf(bug("x"), bug("y", "fixed")), "reported", "bug", BugBoard.Sort.STATUS)))
    }

    @Test fun countsAndSummary() {
        val list = listOf(bug("1", "accepted"), bug("2", "to-report"), bug("3", "fixed"), bug("4", "to-report"))
        assertEquals(listOf("All 4", "To report 2", "Accepted 1", "Fixed 1"), BugBoard.filters(list).map { "${it.label} ${it.count}" })
        assertEquals("4 bugs, 1 with a vendor, 2 to report", BugBoard.summary(list))
        assertEquals("1 bug, 0 with vendors, 0 to report", BugBoard.summary(listOf(bug("1", "fixed"))))
    }

    @Test fun onlyHttpsOpens() {
        val b = bug("b").copy(url = "https://bugs.acme.test/1")
        assertEquals("https://bugs.acme.test/1", BugBoard.link(b))
        assertEquals("bugs.acme.test", BugBoard.reference(b))
        assertEquals("A-1", BugBoard.reference(b.copy(ref = "A-1")))
        listOf("", "http://a.test", "javascript:alert(1)", "https://", "not a url").forEach { assertNull(BugBoard.link(b.copy(url = it)), it) }
        assertEquals("9.0", BugBoard.cvss(bug("b", cvss = 9.0)))
    }

    @Test fun thePageIsFoundWhileSecurityIsOn() {
        assertTrue(Palette.pages(owner = false, meetings = false).any { it.first == "bugs" })
        assertFalse(Palette.pages(owner = true, meetings = false, security = false).any { it.first == "bugs" })
        listOf("conclave://bugs", "/bugs", "https://hub.test/bugs").forEach { assertEquals(DeepLink.Bugs, DeepLink.parse(it), it) }
    }
}
