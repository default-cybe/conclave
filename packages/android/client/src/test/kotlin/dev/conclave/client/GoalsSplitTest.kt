package dev.conclave.client

import dev.conclave.client.logic.ColumnStores
import dev.conclave.client.logic.GoalWords
import dev.conclave.client.logic.Panel
import dev.conclave.client.logic.RecentDot
import dev.conclave.client.logic.Split
import dev.conclave.client.logic.SplitSaves
import dev.conclave.client.model.Goal
import dev.conclave.client.model.GoalDetail
import dev.conclave.client.model.GoalEntry
import dev.conclave.client.model.Session
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class GoalsSplitTest {
    @Test
    fun goalLineAndAreas() {
        val g = Goal("g1", "Run a 10k", "health", nextStep = "Buy shoes", targetDate = "2027-03-01", subgoals = listOf(Goal("s1")), openTasks = 2)
        assertEquals("Buy shoes. Due 1 Mar 2027. 1 subgoal. 2 open tasks", GoalWords.line(g))
        assertNull(GoalWords.due("bad"))
        assertEquals("Homelab and projects", GoalWords.area("homelab"))
        val grouped = GoalWords.byArea(listOf(Goal("b", "b", "study"), Goal("a", "A", "study"), Goal("h", "h", "career")))
        assertEquals(listOf("study", "career"), grouped.map { it.first })
        assertEquals(listOf("A", "b"), grouped[0].second.map { it.title })
    }

    @Test
    fun entryWords() {
        val d = GoalDetail(Goal("g1"), subgoals = listOf(Goal("s1", "Base miles")))
        assertEquals("2026-12-14. You.", GoalWords.entry(GoalEntry("e", "g1", "2026-12-14"), d))
        assertEquals("2026-12-14. The assistant, on Base miles.", GoalWords.entry(GoalEntry("e", "s1", "2026-12-14", source = "assistant"), d))
    }

    @Test
    fun splitAddRemoveShown() {
        assertEquals(listOf("b", "c", "d", "e"), Split.add(listOf("a", "b", "c", "d"), "e"))
        assertEquals(listOf("b", "a"), Split.add(listOf("a", "b"), "a"))
        assertEquals(listOf("b"), Split.remove(listOf("a", "b"), "a"))
        val sessions = listOf(Session(id = "x"), Session(id = "y"))
        assertEquals(listOf("x"), Split.shown(listOf("gone", "x"), sessions))
    }

    @Test
    fun splitColumnsByWindowWidth() {
        // a 1024dp tablet: the 300dp side panel leaves 723dp, but the window decides
        assertTrue(Split.columns(1024))
        assertTrue(Split.columns(840))
        assertFalse(Split.columns(723))
    }

    @Test
    fun lateRefusalKeepsTheNewerPick() = runTest {
        val saves = SplitSaves()
        val first = CompletableDeferred<Unit>()
        val sent = mutableListOf<List<String>>()
        // a -> a,b (slow, refused), then a,b -> a,b,c (taken)
        val n1 = saves.begin("p1", listOf("a"))
        val one = async { runCatching { saves.inTurn { sent += listOf("a", "b"); first.await(); throw IOException("offline") } } }
        val n2 = saves.begin("p1", listOf("a", "b"))
        val two = async { saves.inTurn { sent += listOf("a", "b", "c") } }
        yield()
        // the second PATCH waits for the first: the hub gets them in pick order
        assertEquals(listOf(listOf("a", "b")), sent)
        first.complete(Unit)
        assertTrue(one.await().isFailure)
        assertNull(saves.end(n1, "p1", listOf("a", "b"), ok = false, pairingNow = "p1"))
        two.await()
        assertNull(saves.end(n2, "p1", listOf("a", "b", "c"), ok = true, pairingNow = "p1"))
        assertEquals(2, sent.size)
    }

    @Test
    fun refusalPutsBackWhatTheHubTook() {
        val saves = SplitSaves()
        val n1 = saves.begin("p1", listOf("a"))
        val n2 = saves.begin("p1", listOf("a", "b"))
        // both refused: the newest goes back to the hub's list, not to its own before
        assertNull(saves.end(n1, "p1", listOf("a", "b"), ok = false, pairingNow = "p1"))
        assertEquals(listOf("a"), saves.end(n2, "p1", listOf("a", "b", "c"), ok = false, pairingNow = "p1"))
    }

    @Test
    fun refusalAfterAccountChangeLeavesTheNewAccount() {
        val saves = SplitSaves()
        val n1 = saves.begin("p1", listOf("a"))
        // signed in as another account while it saved
        assertNull(saves.end(n1, "p1", listOf("a", "b"), ok = false, pairingNow = "p2"))
        val m1 = saves.begin("p1", listOf("a"))
        val m2 = saves.begin("p2", listOf("x"))
        assertNull(saves.end(m1, "p1", listOf("a", "b"), ok = false, pairingNow = "p2"))
        assertEquals(listOf("x"), saves.end(m2, "p2", listOf("x", "y"), ok = false, pairingNow = "p2"))
    }

    @Test
    fun removedColumnStopsTakingReplies() = runTest {
        // each column's store holds a model that collects the hub's events (ChatViewModel) and marks replies seen
        val events = MutableSharedFlow<String>()
        val seen = mutableListOf<String>()
        val stores = ColumnStores(make = { Job() }, clear = { it.cancel() })
        fun column(id: String) = launch(stores.of(id)) { events.collect { if (it == id) seen += id } }
        column("a")
        column("b")
        yield()
        stores.keep(listOf("b"))
        events.emit("a")
        events.emit("b")
        assertEquals(listOf("b"), seen)
        // the same store while the column stays
        assertTrue(stores.of("b") === stores.of("b"))
        stores.clearAll()
    }

    @Test
    fun noteTypedWhileSavingStays() {
        assertEquals("", GoalWords.afterAdd("ran 5k ", "ran 5k"))
        assertEquals("ran 5k, then", GoalWords.afterAdd("ran 5k, then", "ran 5k"))
    }

    @Test
    fun failedReloadAfterAWorkingChangeShows() = runTest {
        var line: String? = "Could not save. old"
        GoalWords.change({ line = it }, { "Could not save. ${it.message}" }) {
            // the change worked; its reload (load) fails and says so itself
            line = "Could not load it. offline"
        }
        assertEquals("Could not load it. offline", line)
        GoalWords.change({ line = it }, { "Could not save. ${it.message}" }) { throw IOException("refused") }
        assertEquals("Could not save. refused", line)
        GoalWords.change({ line = it }, { "x" }) {}
        assertNull(line)
    }

    @Test
    fun subgoalActions() {
        assertEquals("done", GoalWords.toggled(Goal("s1")))
        assertEquals("Complete", GoalWords.subgoalAction(Goal("s1")))
        assertEquals("active", GoalWords.toggled(Goal("s1", status = "done")))
        assertEquals("Reopen", GoalWords.subgoalAction(Goal("s1", status = "done")))
    }

    @Test
    fun stateWords() {
        assertEquals("running", Panel.stateWord(RecentDot.RUNNING))
        assertEquals("waiting", Panel.stateWord(RecentDot.WAITING))
        assertNull(Panel.stateWord(RecentDot.NONE))
    }
}
