package dev.conclave.client

import dev.conclave.client.logic.IssueRef
import dev.conclave.client.logic.IssueRefs
import dev.conclave.client.logic.WorkflowLimits
import dev.conclave.client.model.RouteDto
import dev.conclave.client.model.RunWait
import dev.conclave.client.model.WorkflowRun
import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The web's words for workflow limits, races and issue links (RunLimits.tsx, settings/workflows.tsx, Race.tsx, lib/github.ts). */
class WorkflowLimitsTest {
    @Test
    fun `wait strip groups by route with the longest backoff`() {
        val lines = WorkflowLimits.waitStrip(listOf(RunWait(1, "a", "Claude plans", 3, 40_000), RunWait(2, "a", "Claude plans", 4, 1200), RunWait(3, "b", "GPT key", 0)))
        assertEquals(listOf("2 waiting on Claude plans, backing off 40 s", "1 waiting on GPT key"), lines)
        assertTrue(WorkflowLimits.waitStrip(null).isEmpty())
    }

    @Test
    fun `race and branch words match the web`() {
        val win = dev.conclave.client.model.RaceArm(arm = "a", ran = true, passed = true, files = 1, score = 9.0)
        assertEquals("Check passed, 1 file changed, score 9, wf/a", WorkflowLimits.winnerLine(win, "wf/a"))
        assertEquals("made no change", WorkflowLimits.armWord(dev.conclave.client.model.RaceArm(arm = "b")))
        assertEquals("check passed, score 7.5", WorkflowLimits.armWord(dev.conclave.client.model.RaceArm(ran = true, passed = true, score = 7.5)))
        assertEquals("check failed", WorkflowLimits.armWord(dev.conclave.client.model.RaceArm(ran = true)))
        assertEquals("Apply a's change to the run folder?", WorkflowLimits.keepTitle("apply", "a", ""))
        assertEquals(
            "Its branch is merged into feat/x, pushed, and a pull request opens. Nothing merges on GitHub. After that, the other 2 branches are deleted.",
            WorkflowLimits.keepBody("pr", "feat/x", 2),
        )
        assertEquals("Opened pull request #4" to "Deleted the other branch.", WorkflowLimits.kept(dev.conclave.client.model.KeepWinnerResult(ok = true, discarded = 1, pr = dev.conclave.client.model.RacePr(4)), "a"))
        assertEquals("Delete", WorkflowLimits.branchConfirm("discard", "wf/b").third)
        assertEquals("Fix, 2 files changed, 0123456789", WorkflowLimits.branchLine("Fix", 2, "0123456789abc"))
        assertEquals("Cherry-pick did not apply", WorkflowLimits.branchDone("cherry-pick", "wf/b", false))
    }

    @Test
    fun `limit values follow the hub's range`() {
        val conc = WorkflowLimits.ROWS[0]
        val hub = WorkflowLimits.ROWS[2]
        assertNull(WorkflowLimits.limitValue(conc, " "))
        assertEquals(WorkflowLimits.INVALID, WorkflowLimits.limitValue(hub, ""))
        assertEquals(12, WorkflowLimits.limitValue(hub, "12"))
        assertEquals(WorkflowLimits.INVALID, WorkflowLimits.limitValue(hub, "0"))
        assertEquals(WorkflowLimits.INVALID, WorkflowLimits.limitValue(hub, "1025"))
        assertEquals(WorkflowLimits.INVALID, WorkflowLimits.limitValue(hub, "1.5"))
    }

    @Test
    fun `route state words`() {
        assertEquals("backing off 40 s", WorkflowLimits.routeState(RouteDto(state = "backing_off", until = 40_000), now = 0))
        assertEquals("ok", WorkflowLimits.routeState(RouteDto(state = "ok")))
    }

    @Test
    fun `family order puts the owner's first`() {
        assertEquals(listOf("gemini", "anthropic", "openai"), WorkflowLimits.familyOrder(listOf("gemini", "nope")).map { it.first }.take(3))
        assertEquals(listOf("b", "a", "c"), WorkflowLimits.moveFamily(listOf("a", "b", "c"), 1, 0))
    }

    @Test
    fun `race block of a result`() {
        val r = WorkflowLimits.raceOf(Json.parseToJsonElement("""{"race":{"winner":3,"reasons":["fewest files"],"arms":[{"arm":"opus","ran":true,"passed":true,"seq":3,"files":2}]}}"""))
        assertEquals(3, r?.winner)
        assertEquals("opus", r?.arms?.first()?.arm)
        assertNull(WorkflowLimits.raceOf(Json.parseToJsonElement("\"text\"")))
    }

    @Test
    fun `run decodes controls and waits`() {
        val run = ConclaveJson.decodeFromString(WorkflowRun.serializer(), """{"id":"wfr_1","controls":{"priority":"high","concurrency":4},"waits":[{"seq":2,"route":"a","label":"L","ahead":6}]}""")
        assertEquals("high", run.controls?.priority)
        assertEquals(6, run.waits?.first()?.ahead)
    }

    @Test
    fun `issue refs`() {
        assertEquals(IssueRef("acme/widgets", 12), IssueRefs.parse("https://github.com/acme/widgets/issues/12"))
        assertEquals(IssueRef("acme/w", 3), IssueRefs.parse("acme/w#3"))
        assertEquals(IssueRef("acme/widgets", 7), IssueRefs.parse("#7", "acme/widgets"))
        assertNull(IssueRefs.parse("7"))
        assertTrue(IssueRefs.sameRepo("Acme/Widgets", "acme/widgets"))
        assertEquals("bug, ui · 1 comment", IssueRefs.detail(dev.conclave.client.model.GithubIssue(labels = listOf("bug", "ui"), comments = 1)))
        assertEquals("3 comments", IssueRefs.detail(dev.conclave.client.model.GithubIssue(comments = 3)))
    }
}
