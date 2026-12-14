package dev.conclave.client

import dev.conclave.client.logic.GoalWords
import dev.conclave.client.logic.Panel
import dev.conclave.client.logic.RecentDot
import dev.conclave.client.logic.Split
import dev.conclave.client.model.Goal
import dev.conclave.client.model.GoalDetail
import dev.conclave.client.model.GoalEntry
import dev.conclave.client.model.Session
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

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
    fun stateWords() {
        assertEquals("running", Panel.stateWord(RecentDot.RUNNING))
        assertEquals("waiting", Panel.stateWord(RecentDot.WAITING))
        assertNull(Panel.stateWord(RecentDot.NONE))
    }
}
