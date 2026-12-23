package dev.conclave.client

import dev.conclave.client.logic.DeepLink
import dev.conclave.client.logic.Drawer
import dev.conclave.client.logic.Palette
import dev.conclave.client.logic.ReviewBoard
import dev.conclave.client.logic.ReviewDesk
import dev.conclave.client.logic.ReviewReport
import dev.conclave.client.logic.StartMode
import dev.conclave.client.model.ReviewPage
import dev.conclave.client.model.ReviewRow
import dev.conclave.client.model.Session
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ReviewBoardTest {
    private fun row(id: String, session: String = "s1", title: String = "XSS", location: String = "src/a.ts:12", state: String = "confirmed", at: Long = 1, device: String = "mac", cwd: String = "/w/app", fix: String = "", rev: Long = 0) =
        ReviewRow(id, session, "Hunt $session", device, cwd, at, title, state, location, "summary", "", fix, rev)

    @Test fun pagesMergeLatestFirstAndNeverGoBack() {
        val a = ReviewBoard.merge(emptyList(), listOf(row("1", at = 1, rev = 2), row("2", at = 5)))
        assertEquals(listOf("2", "1"), a.map { it.id })
        val b = ReviewBoard.merge(a, listOf(row("1", at = 1, rev = 1).copy(note = "old")))
        assertEquals("", b.first { it.id == "1" }.note)
        // no id or session: dropped; an unknown state reads partial
        assertEquals(listOf("2", "1"), ReviewBoard.merge(b, listOf(row(""), row("x", session = ""))).map { it.id })
        assertEquals("partial", ReviewBoard.merge(emptyList(), listOf(row("3", state = "weird")))[0].state)
    }

    @Test fun incognitoSessionsNeverShow() {
        val rows = listOf(row("1", session = "s1"), row("2", session = "inc"))
        val visible = ReviewBoard.visible(rows, listOf(Session(id = "inc", incognito = true)))
        assertEquals(listOf("1"), visible.map { it.id })
    }

    @Test fun projectIsDeviceAndFolder() {
        val rows = listOf(row("1", device = "mac"), row("2", device = "pc"), row("3", device = "mac", session = "s2"))
        assertEquals(2, ReviewBoard.projects(rows).size)
        val f = ReviewBoard.Filter(project = ReviewBoard.projectKey("mac", "/w/app"))
        assertEquals(listOf("1", "3"), ReviewBoard.pick(rows, f).map { it.id })
        assertEquals(listOf("3"), ReviewBoard.pick(rows, f.copy(session = "s2")).map { it.id })
        assertEquals(listOf("1", "3"), ReviewBoard.pick(rows, f.copy(query = "xss hunt")).map { it.id })
    }

    @Test fun assetsByResourceAndUnknownApart() {
        assertEquals("src/a.ts", ReviewBoard.resourceOf("src/a.ts:12:3"))
        assertEquals("src/a.ts", ReviewBoard.resourceOf("src/a.ts#L3-L9"))
        assertEquals("https://x.test:8443/p", ReviewBoard.resourceOf("https://x.test:8443/p#frag"))
        assertEquals("", ReviewBoard.resourceOf("  "))
        val g = ReviewBoard.assetGroups(listOf(row("1"), row("2", location = "src/a.ts:40"), row("3", location = "")))
        assertEquals(1, g.size)
        assertEquals(listOf("src/a.ts"), g[0].assets.map { it.resource })
        assertEquals(2, g[0].assets[0].rows.size)
        assertEquals(listOf("3"), g[0].unknown.map { it.id })
    }

    @Test fun compareSaysNotSeenNotFixedAndKeepsDuplicates() {
        val a = listOf(row("a1", "s1", "XSS", state = "partial"), row("a2", "s1", "SQLi", "db.ts:1"))
        val b = listOf(row("b1", "s2", "xss ", state = "confirmed", at = 3), row("b2", "s2", "XSS", at = 2), row("b3", "s2", "CSRF", "form.ts"))
        val res = ReviewBoard.compare(a, b, completeA = true, completeB = false)
        assertEquals(1, res.both.size)
        assertTrue(res.both[0].moved)
        assertEquals("partial", res.both[0].from)
        assertEquals("confirmed", res.both[0].to)
        assertTrue(res.both[0].duplicates)
        assertEquals(listOf("CSRF"), res.added.map { it.title })
        assertEquals(listOf("SQLi"), res.notSeen.map { it.title })
        assertTrue(res.partial)
        // a different location is a different finding
        assertEquals(0, ReviewBoard.compare(listOf(row("x", location = "a")), listOf(row("y", location = "b")), true, true).both.size)
    }

    @Test fun graphDrawsOnlyRecordedLinksAndSharedFixes() {
        val rows = listOf(row("1", fix = "Escape output"), row("2", location = "b.ts", fix = "escape output"), row("3", location = "", fix = "Escape output"), row("4", fix = "One-off"))
        val g = ReviewBoard.buildGraph(rows, emptySet())
        val kinds = g.nodes.groupBy { it.kind }
        assertEquals(1, kinds[ReviewBoard.Kind.PROJECT]?.size)
        // no "unknown" location node: row 3 hangs off its project
        assertEquals(2, kinds[ReviewBoard.Kind.ASSET]?.size)
        assertEquals(4, kinds[ReviewBoard.Kind.FINDING]?.size)
        // only the word-for-word fix shared by rows 1 and 3 is a node
        assertEquals(listOf("Escape output"), kinds[ReviewBoard.Kind.FIX]?.map { it.label })
        val f3 = kinds.getValue(ReviewBoard.Kind.FINDING).first { it.rows[0].id == "3" }
        assertTrue(g.edges.any { it.from == kinds.getValue(ReviewBoard.Kind.PROJECT)[0].id && it.to == f3.id })
        assertEquals(4, g.drawn)
        val folded = ReviewBoard.buildGraph(rows, setOf(kinds.getValue(ReviewBoard.Kind.PROJECT)[0].id))
        assertEquals(0, folded.drawn)
        assertTrue(folded.nodes.first().collapsed)
        assertEquals(2, ReviewBoard.buildGraph(rows, emptySet(), limit = 2).omitted)
    }

    @Test fun labelsDropBidiAndControls() {
        assertEquals("ab c", ReviewBoard.label("a\u202Eb\u0000\n c"))
        assertEquals(5, ReviewBoard.label("abcdefgh", 5).length)
    }

    @Test fun draftFencesUntrustedText() {
        val i = ReviewDesk.Item("k", "T\n# not a heading", "confirmed", dev.conclave.client.logic.StateTone.OK, "confirmed", "has ``` inside", "a.ts")
        val md = ReviewDesk.draftMarkdown("app", listOf(i), null, mapOf("k" to ReviewDesk.Note("my note", "my fix")))
        assertTrue("### T # not a heading" in md)
        assertTrue("````text\nhas ``` inside\n````" in md)
        assertTrue("Notes:" in md && "Remediation:" in md)
        val rep = ReviewReport("SARIF", listOf(ReviewReport.Item("r", "d", "review")), 2, null)
        val md2 = ReviewDesk.draftMarkdown("", emptyList(), ReviewDesk.Imported("f.sarif", rep, ReviewDesk.importItems(rep, 1)), emptyMap())
        assertTrue("2 more results in the file are not listed." in md2)
        assertEquals("review-draft-my-app.md", ReviewDesk.draftFileName("my app"))
    }

    @Test fun chatComesFirstWhenItNeedsYou() {
        assertTrue(ReviewDesk.needsChat(1, 0, false))
        assertTrue(ReviewDesk.needsChat(0, 1, false))
        assertTrue(ReviewDesk.needsChat(0, 0, true))
        assertFalse(ReviewDesk.needsChat(0, 0, false))
    }

    // an approval or question arriving while the desk shows: the chat takes over, so it never sits out of sight
    @Test fun theDeskGivesWayToANewRequestOrYourMessage() {
        val r = ReviewDesk.REVIEW
        assertTrue(ReviewDesk.switchToChat(r, wasNeeds = false, needs = true, wasLoaded = true, wasSent = "u1", sent = "u1"))
        assertTrue(ReviewDesk.switchToChat(r, wasNeeds = false, needs = false, wasLoaded = true, wasSent = "u1", sent = "u2"))
        // opening a session that already waits keeps the desk (its line says why); the first load is not a send
        assertFalse(ReviewDesk.switchToChat(r, wasNeeds = true, needs = true, wasLoaded = true, wasSent = "u1", sent = "u1"))
        assertFalse(ReviewDesk.switchToChat(r, wasNeeds = false, needs = false, wasLoaded = false, wasSent = null, sent = "u1"))
        // side by side the chat already shows
        assertFalse(ReviewDesk.switchToChat(ReviewDesk.SPLIT, wasNeeds = false, needs = true, wasLoaded = true, wasSent = null, sent = null))
        assertEquals(ReviewDesk.REVIEW, ReviewDesk.shownView(ReviewDesk.SPLIT, roomy = false))
        assertEquals(ReviewDesk.SPLIT, ReviewDesk.shownView(ReviewDesk.SPLIT, roomy = true))
    }

    @Test fun reviewPageIsSecurityOnlyAndLinked() {
        assertEquals(listOf(Drawer.Page.REVIEW, Drawer.Page.BUGS), Drawer.pages(StartMode.SECURITY, meetings = false))
        assertFalse(Drawer.Page.REVIEW in Drawer.pages(StartMode.CODE, meetings = true))
        // Search offers the desk only while Security is on
        assertTrue("review" in Palette.pages(owner = true, meetings = false, security = true).map { it.first })
        assertFalse("review" in Palette.pages(owner = false, meetings = false, security = false).map { it.first })
        // the web page is /security; app links say review: both open the desk
        listOf("conclave://review", "conclave://security", "/security", "/review", "https://hub.test/security?view=graph").forEach {
            assertEquals(DeepLink.Review, DeepLink.parse(it), it)
        }
        assertNull(DeepLink.parse("/security/extra"))
    }

    @Test fun pageDecodesWithoutNext() {
        val p = ConclaveJson.decodeFromString(ReviewPage.serializer(), """{"items":[{"id":"m1","sessionId":"s","state":"confirmed","revision":3}]}""")
        assertNull(p.next)
        assertEquals(3, p.items[0].revision)
    }
}
