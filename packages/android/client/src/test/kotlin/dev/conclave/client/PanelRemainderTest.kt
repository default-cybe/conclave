package dev.conclave.client

import dev.conclave.client.logic.Canvas
import dev.conclave.client.logic.CanvasFile
import dev.conclave.client.logic.Drawer
import dev.conclave.client.logic.GroupBy
import dev.conclave.client.logic.GroupTarget
import dev.conclave.client.logic.Lists
import dev.conclave.client.logic.SortBy
import dev.conclave.client.logic.Start
import dev.conclave.client.logic.StartMode
import dev.conclave.client.model.MePreferences
import dev.conclave.client.model.ModesPreference
import dev.conclave.client.model.SearchHit
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionKind
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.WorkflowRun
import java.time.LocalDateTime
import java.time.ZoneOffset
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** Security mode, the group "+" and All conversations (#485). */
class PanelRemainderTest {
    private fun at(day: Int, h: Int): Long = LocalDateTime.of(2026, 10, day, h, 0).toInstant(ZoneOffset.UTC).toEpochMilli()
    private val now = at(22, 18)

    private fun s(id: String, updated: Long, agent: String = "coder", cwd: String = "/w/$id", status: SessionStatus = SessionStatus.IDLE, pinned: Boolean = false) =
        Session(id, title = id, agent = agent, device = "mac", cwd = cwd, status = status, pinned = pinned, updatedAt = updated)

    @Test
    fun securityIsItsOwnMode() {
        assertEquals(StartMode.SECURITY, Start.modeOf(s("h", now, agent = "security")))
        assertEquals(StartMode.CODE, Start.modeOf(s("c", now)))
        assertEquals(false, Start.customAgent("security"))
        val off = MePreferences(modes = ModesPreference(security = false, canvas = true, meetings = true))
        assertEquals(listOf(StartMode.CHAT, StartMode.ASSISTANT, StartMode.CODE), Start.shownModes(off))
        assertEquals(StartMode.entries, Start.shownModes(off, StartMode.SECURITY))
        assertEquals(StartMode.entries, Start.shownModes(null))
        // a hunt always runs the security agent, whatever was picked for Code
        assertEquals("security", Start.code(Start.CodeInput(agent = "reviewer", security = true)).agent)
    }

    @Test
    fun incognitoOnlyInChatAndCode() {
        assertEquals(listOf(StartMode.CHAT, StartMode.CODE), StartMode.entries.filter { Start.offersIncognito(it) })
    }

    @Test
    fun twoRunsOfOneWorkflowHaveTheirOwnKeys() {
        val runs = listOf(
            WorkflowRun("wfr_1", "review", createdAt = 2),
            WorkflowRun("wfr_2", "review", createdAt = 1),
        )
        val files = Canvas.workflowFiles(emptyList(), runs)
        val keys = files.map { Canvas.rowKey(CanvasFile.Group.RUNS.label, it) }
        assertEquals(2, keys.toSet().size)
    }

    @Test
    fun pinnedOnlyHoldsForMessageHits() {
        val list = listOf(s("pin", now, pinned = true), s("loose", now))
        val hits = listOf(SearchHit("pin"), SearchHit("loose"), SearchHit("unknown"))
        assertEquals(listOf("pin"), Lists.allHits(hits, list, pinnedOnly = true).map { it.sessionId })
        assertEquals(listOf("pin", "loose", "unknown"), Lists.allHits(hits, list, pinnedOnly = false).map { it.sessionId })
    }

    @Test
    fun projectGroupPlusStartsWhereTheNewestIs() {
        // two folders named app in one group; by name the older row is first, so only picking the newest passes
        val list = listOf(s("a-old", at(20, 9), cwd = "/w/one/app"), s("b-new", at(22, 9), cwd = "/w/two/app"), s("home", at(22, 10), cwd = "~"))
        val groups = Drawer.groups(list, StartMode.CODE, GroupBy.PROJECT, sort = SortBy.NAME, now = now, zone = ZoneOffset.UTC)
        val app = groups.first { it.title == "app" }
        assertEquals(listOf("a-old", "b-new"), app.items.map { it.id })
        assertEquals(GroupTarget("mac", cwd = "/w/two/app"), app.target)
        assertNull(groups.first { it.key == Drawer.NO_PROJECT }.target)
        // by time, no +
        assertNull(Drawer.groups(list, StartMode.CODE, GroupBy.TIME, now = now, zone = ZoneOffset.UTC).firstNotNullOfOrNull { it.target })
    }

    @Test
    fun allConversationsGroupsSortsAndPinnedOnly() {
        val list = listOf(
            s("waits", at(22, 9), status = SessionStatus.WAITING_INPUT),
            s("pin", at(10, 9), pinned = true),
            s("today", at(22, 8)),
            Session("chat", title = "chat", kind = SessionKind.CHAT, updatedAt = at(19, 9)),
            s("old", at(1, 9)),
        )
        val recent = Lists.all(list, Lists.AllGroup.DATE, now = now, zone = ZoneOffset.UTC)
        assertEquals(listOf("Waiting on you", "Pinned", "Today", "This week", "Earlier"), recent.map { it.title })
        assertEquals(listOf("pin"), Lists.all(list, Lists.AllGroup.DATE, pinnedOnly = true, now = now, zone = ZoneOffset.UTC).flatMap { g -> g.sessions.map { it.id } })
        assertEquals("coder", Lists.all(list, Lists.AllGroup.AGENT, now = now).first().title)
        assertEquals(listOf("old", "pin", "today", "waits"), Lists.all(list.filter { !it.isChat }, Lists.AllGroup.DEVICE, sort = SortBy.NAME).single().sessions.map { it.id })
        assertNull(Lists.viewNote(Lists.AllGroup.DATE, SortBy.ACTIVITY, false))
        assertEquals("All sessions, by project, name, pinned only.", Lists.viewNote(Lists.AllGroup.PROJECT, SortBy.NAME, true))
    }

    @Test
    fun allConversationsArchived() {
        val list = listOf(s("live", at(22, 9)), s("gone", at(22, 8)).copy(archived = true))
        assertEquals(listOf("gone"), Lists.all(list, Lists.AllGroup.DATE, archived = true, now = now, zone = ZoneOffset.UTC).flatMap { g -> g.sessions.map { it.id } })
        assertEquals(listOf("live"), Lists.all(list, Lists.AllGroup.DATE, now = now, zone = ZoneOffset.UTC).flatMap { g -> g.sessions.map { it.id } })
        assertEquals("Archived sessions.", Lists.viewNote(Lists.AllGroup.DATE, SortBy.ACTIVITY, false, archived = true))
    }

    @Test
    fun logsWords() {
        assertEquals("conclave-logs-2026-12-15.zip", LogsWords.fileName("attachment; filename=\"conclave-logs-2026-12-15.zip\""))
        assertEquals("conclave-logs.zip", LogsWords.fileName("attachment; filename=\"../..\""))
        assertEquals("conclave-logs.zip", LogsWords.fileName(null))
        assertEquals("No files yet", LogsWords.files(LogsStatus()))
        assertEquals("2 files, 4.0 KB, 2026-12-14 to 2026-12-15", LogsWords.files(LogsStatus(files = 2, bytes = 4096, oldest = "2026-12-14", newest = "2026-12-15")))
        assertEquals("3h 5m", LogsWords.durationShort(185 * 60_000L))
    }
}
