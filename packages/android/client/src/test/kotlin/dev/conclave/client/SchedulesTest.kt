package dev.conclave.client

import dev.conclave.client.logic.ParsedSchedule
import dev.conclave.client.logic.RoutineSuggest
import dev.conclave.client.logic.Schedules
import dev.conclave.client.model.Device
import dev.conclave.client.model.Routine
import dev.conclave.client.model.RoutineRun
import dev.conclave.client.model.RoutineSuggestion
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals

/** Routine schedules on the phone: the same words as web scheduleWords.ts and lib/schedule.ts (outputs taken from the web code). */
class SchedulesTest {
    private val now = LocalDateTime.of(2026, 12, 14, 10, 0)

    private fun expr(words: String) = (Schedules.toSchedule(words, now) as ParsedSchedule.Expr).expr
    private fun error(words: String) = (Schedules.toSchedule(words, now) as ParsedSchedule.Error).error

    @Test
    fun wordsToSchedule() {
        assertEquals("30 7 * * 1-5", expr("every weekday at 7:30"))
        assertEquals("@every 30m", expr("every 30 min"))
        assertEquals("0 3 * * *", expr("daily at 03:00"))
        assertEquals("0 20 * * 0", expr("Sundays at 20:00"))
        assertEquals("0 * * * *", expr("hourly"))
        assertEquals("0 9 * * 1-5", expr("mon to fri at 9am"))
        assertEquals("@once 2026-12-15T08:00", expr("tomorrow at 8"))
        assertEquals("@once 2026-12-20T09:00", expr("2026-12-20 at 9:00"))
        assertEquals("@once 2026-12-20T09:00", expr("20 dec at 9"))
        assertEquals("0 6 15 * *", expr("monthly on the 15th at 6:00"))
        assertEquals("0 18 * * 1,3,5", expr("every mon wed fri at 18:00"))
        assertEquals("0 9 * * *", expr("every day"))
        assertEquals(ParsedSchedule.Expr("30 7 * * 1-5", false), Schedules.toSchedule("30 7 * * 1-5", now))
        assertEquals(null, Schedules.toSchedule("  ", now))
        assertEquals("Routines run at most once a minute. Try every 1 min.", error("every 10 s"))
        assertEquals("Could not read \"blah\". Try every weekday at 7:30, Sundays at 20:00 or a cron line.", error("blah at 7"))
        assertEquals("Could not read the time \"25:00\". Write it like 7:30 or 18:00.", error("daily at 25:00"))
    }

    @Test
    fun scheduleInWords() {
        val cases = mapOf(
            "30 7 * * 1-5" to "Weekdays at 07:30",
            "0 3 * * *" to "Daily at 03:00",
            "0 20 * * 0" to "Sundays at 20:00",
            "@every 30m" to "Every 30 min",
            "@every 2h" to "Every 2 hours",
            "@every 1d" to "Daily",
            "*/15 * * * *" to "Every 15 min",
            "5 * * * *" to "Hourly at :05",
            "0 9,18 * * *" to "Daily at 09:00 and 18:00",
            "0 6 15 * *" to "Monthly on day 15 at 06:00",
            "0 18 * * 1,3,5" to "Mon, Wed, Fri at 18:00",
            "0 0 * * 0,6" to "Weekends at 00:00",
            "@once 2026-10-19T09:00" to "Once on 19 Oct at 09:00",
            "1 2 3 4 5" to "1 2 3 4 5",
        )
        cases.forEach { (s, words) -> assertEquals(words, Schedules.describe(s), s) }
        // the field shows words only when they read back to the same expression
        assertEquals("Weekdays at 07:30", Schedules.scheduleText("30 7 * * 1-5"))
        assertEquals("1 2 3 4 5", Schedules.scheduleText("1 2 3 4 5"))
    }

    @Test
    fun todayAxisAndListWords() {
        val zone = ZoneId.of("UTC")
        val day = LocalDateTime.of(2026, 12, 14, 0, 0).atZone(zone).toInstant().toEpochMilli()
        val noon = day + 12 * 3_600_000L
        val daily = Routine(id = "r1", name = "Brief", schedule = "0 18 * * *", enabled = true)
        val often = Routine(id = "r2", name = "Ping", schedule = "@every 3h", enabled = true, nextRunAt = noon + 3 * 3_600_000L)
        val off = Routine(id = "r3", name = "Off", schedule = "0 9 * * *", enabled = false)
        val failed = RoutineRun(id = "x1", routineId = "r1", status = "error", trigger = "manual", startedAt = day + 8 * 3_600_000L, error = "boom")
        val marks = Schedules.dayMarks(listOf(daily, often, off), mapOf("r1" to listOf(failed)), noon, zone)
        assertEquals(listOf("tick", "tick", "tick", "failed", "tick", "tick", "tick", "scheduled", "tick", "tick"), marks.map { it.kind })
        assertEquals(day + 18 * 3_600_000L, marks.first { it.kind == "scheduled" }.at)
        assertEquals("failed 08:00", Schedules.lastOutcome(daily, listOf(failed), noon, zone))
        assertEquals("never ran", Schedules.lastOutcome(off, null, noon, zone))
        assertEquals("in 22 min", Schedules.nextWords(noon + 22 * 60_000L, noon, zone))
        assertEquals("18:00", Schedules.nextWords(day + 18 * 3_600_000L, noon, zone))
        assertEquals("tomorrow 08:00", Schedules.nextWords(day + 32 * 3_600_000L, noon, zone))
        assertEquals("Berlin", Schedules.otherZone("Europe/Berlin", zone))
        assertEquals(null, Schedules.otherZone("UTC", zone))
    }

    @Test
    fun suggestionWords() {
        assertEquals("Reads the notes.", RoutineSuggest.whatWords("Sundays 04:10 on the workstation: reads the notes."))
        assertEquals("Basic Memory", RoutineSuggest.shortNeed("Basic Memory MCP server (0.24 or newer)"))
        assertEquals("When its webhook is called", RoutineSuggest.whenWords("@once 2099-01-01T00:00"))
        val devices = listOf(Device("local", "conclave", online = true), Device("d1", "arch-desktop", online = true), Device("d2", "pve", online = false))
        val s = RoutineSuggestion(id = "s", deviceRole = "workstation")
        assertEquals("on arch-desktop", RoutineSuggest.whereWords(s, devices, true))
        assertEquals("on pve", RoutineSuggest.whereWords(s.copy(deviceRole = "proxmox"), devices, true))
        assertEquals("on your laptop", RoutineSuggest.whereWords(s.copy(deviceRole = "laptop"), devices, true))
        assertEquals("on arch-desktop and pve", RoutineSuggest.whereWords(s.copy(deviceRole = "each", eachOf = listOf("workstation", "proxmox")), devices, true))
    }
}
