package dev.conclave.client.logic

import dev.conclave.client.model.Routine
import dev.conclave.client.model.RoutineRun
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime

/*
 * Routine schedules in words, from words, and on today's 24 hour axis: a port
 * of web lib/schedule.ts, features/routines/scheduleWords.ts, words.tsx
 * (nextWords, otherZone, LastOutcome) and components/routines/DayAxis.tsx
 * dayMarks, with the same words. Understands 5 field cron, "@every 30m" and
 * "@once <iso date>", the forms the hub accepts.
 */

/** A parsed schedule field: the expression the hub gets, or the sentence why not. */
sealed class ParsedSchedule {
    data class Expr(val expr: String, val fromWords: Boolean) : ParsedSchedule()
    data class Error(val error: String) : ParsedSchedule()
}

/** A mark on today's axis: done, failed, running, scheduled (hollow) or tick (an interval routine). */
data class DayMark(val id: String, val at: Long, val kind: String, val name: String, val detail: String? = null)

object Schedules {
    private const val DAY = 86_400_000L
    private val DAY_NAMES = listOf("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")
    private val MONTHS = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

    data class Cron(val minute: Set<Int>, val hour: Set<Int>, val dom: Set<Int>, val month: Set<Int>, val dow: Set<Int>, val raw: List<String>)

    private fun field(spec: String, min: Int, max: Int): Set<Int>? {
        val out = sortedSetOf<Int>()
        for (part in spec.split(',')) {
            val bits = part.split('/')
            val stepStr = bits.getOrNull(1)
            val step = if (stepStr != null) stepStr.toIntOrNull() ?: return null else 1
            var lo = min
            var hi = max
            if (bits[0] != "*") {
                val ab = bits[0].split('-')
                val a = ab[0].toIntOrNull() ?: return null
                lo = a
                hi = ab.getOrNull(1)?.toIntOrNull() ?: if (stepStr != null) max else a
            }
            if (lo < min || hi > max || step <= 0) return null
            var i = lo
            while (i <= hi) {
                out.add(i)
                i += step
            }
        }
        return out
    }

    fun parseCron(expr: String): Cron? {
        val f = expr.trim().split(Regex("\\s+"))
        if (f.size != 5) return null
        return Cron(
            field(f[0], 0, 59) ?: return null,
            field(f[1], 0, 23) ?: return null,
            field(f[2], 1, 31) ?: return null,
            field(f[3], 1, 12) ?: return null,
            field(f[4].replace('7', '0'), 0, 6) ?: return null,
            f,
        )
    }

    /** "@every 30m" -> 30 * 60_000 */
    fun everyMs(schedule: String): Long? {
        val m = Regex("^@every\\s+(\\d+)\\s*(s|m|h|d)$").find(schedule.trim()) ?: return null
        val unit = when (m.groupValues[2]) { "s" -> 1000L; "m" -> 60_000L; "h" -> 3_600_000L; else -> DAY }
        return m.groupValues[1].toLong() * unit
    }

    private fun pad(n: Int) = n.toString().padStart(2, '0')

    private fun daysWords(dow: String): String? = when {
        dow == "*" -> null
        dow == "1-5" -> "Weekdays"
        dow == "0,6" || dow == "6,0" -> "Weekends"
        dow == "0-5" -> "Sunday to Friday"
        Regex("^\\d$").matches(dow) -> "${DAY_NAMES[dow.toInt() % 7]}s"
        dow.split(',').all { Regex("^\\d$").matches(it) } -> dow.split(',').joinToString(", ") { DAY_NAMES[it.toInt() % 7].take(3) }
        else -> null
    }

    /** "2026-10-20T09:00" (local), or an ISO instant, as a local date and time. */
    private fun onceAt(text: String, zone: ZoneId): LocalDateTime? = runCatching { LocalDateTime.parse(text) }.getOrNull()
        ?: runCatching { OffsetDateTime.parse(text).atZoneSameInstant(zone).toLocalDateTime() }.getOrNull()
        ?: runCatching { Instant.parse(text).atZone(zone).toLocalDateTime() }.getOrNull()

    /**
     * "Every 30 min", "Weekdays at 07:30", "Daily at 03:00", "Mondays at 09:00",
     * "Once on 19 Oct at 09:00". Falls back to the raw expression.
     */
    fun describe(schedule: String?, zone: ZoneId = ZoneId.systemDefault()): String {
        if (schedule.isNullOrBlank()) return ""
        val s = schedule.trim()
        everyMs(s)?.let { every ->
            val min = every / 60_000.0
            return when {
                min < 1 -> "Every ${every / 1000} s"
                min < 60 -> "Every ${fmt(min)} min"
                min % 1440 == 0.0 -> if (min == 1440.0) "Daily" else "Every ${fmt(min / 1440)} days"
                min % 60 == 0.0 -> if (min == 60.0) "Hourly" else "Every ${fmt(min / 60)} hours"
                else -> "Every ${fmt(min)} min"
            }
        }
        if (s.startsWith("@once")) {
            val t = onceAt(s.removePrefix("@once").trim(), zone) ?: return s
            return "Once on ${t.dayOfMonth} ${MONTHS[t.monthValue - 1]} at ${pad(t.hour)}:${pad(t.minute)}"
        }
        when (s) {
            "@hourly" -> return "Hourly"
            "@daily", "@midnight" -> return "Daily at 00:00"
            "@weekly" -> return "Sundays at 00:00"
        }
        val c = parseCron(s) ?: return s
        val (mi, h, dom, mon, dow) = c.raw
        val num = Regex("^\\d+$")
        Regex("^\\*/(\\d+)$").find(mi)?.let { if (h == "*" && dom == "*" && mon == "*" && dow == "*") return "Every ${it.groupValues[1]} min" }
        if (num.matches(mi) && h == "*" && dom == "*" && mon == "*" && dow == "*") return if (mi == "0") "Hourly" else "Hourly at :${pad(mi.toInt())}"
        Regex("^\\*/(\\d+)$").find(h)?.let { if (num.matches(mi) && dom == "*" && mon == "*") return "Every ${it.groupValues[1]} hours" }
        if (num.matches(mi) && Regex("^\\d+(,\\d+)*$").matches(h) && mon == "*") {
            val times = h.split(',').joinToString(" and ") { "${pad(it.toInt())}:${pad(mi.toInt())}" }
            if (dom == "*") return "${daysWords(dow) ?: "Daily"} at $times"
            if (num.matches(dom) && dow == "*") return "Monthly on day $dom at $times"
        }
        return s
    }

    private fun fmt(d: Double): String = if (d % 1 == 0.0) d.toLong().toString() else d.toString()

    /** Start of the local day for [now]. */
    fun dayStart(now: Long, zone: ZoneId = ZoneId.systemDefault()): Long =
        Instant.ofEpochMilli(now).atZone(zone).toLocalDate().atStartOfDay(zone).toInstant().toEpochMilli()

    /** Every time a schedule fires on the local day that contains [now]. [anchor] aligns @every intervals. */
    fun occurrencesToday(schedule: String, now: Long, anchor: Long? = null, zone: ZoneId = ZoneId.systemDefault()): List<Long> {
        val start = dayStart(now, zone)
        val end = start + DAY
        everyMs(schedule)?.let { every ->
            val base = anchor ?: start
            val first = base - Math.floorDiv(base - start, every) * every
            val out = mutableListOf<Long>()
            var t = first
            while (t < end && out.size < 2000) {
                if (t >= start) out.add(t)
                t += every
            }
            return out
        }
        if (schedule.trim().startsWith("@once")) {
            val t = onceAt(schedule.trim().removePrefix("@once").trim(), zone)?.atZone(zone)?.toInstant()?.toEpochMilli() ?: return emptyList()
            return if (t in start until end) listOf(t) else emptyList()
        }
        val c = parseCron(schedule) ?: return emptyList()
        val d = Instant.ofEpochMilli(start).atZone(zone)
        if (d.monthValue !in c.month || d.dayOfMonth !in c.dom || d.dayOfWeek.value % 7 !in c.dow) return emptyList()
        return c.hour.sorted().flatMap { h -> c.minute.sorted().map { m -> start + h * 3_600_000L + m * 60_000L } }
    }

    // ------------------------------------------------------------ words to a schedule (scheduleWords.ts)

    private val DAYS: List<Pair<Regex, Int>> = listOf(
        Regex("^sun(day)?s?$") to 0,
        Regex("^mon(day)?s?$") to 1,
        Regex("^tue(s|sday)?s?$") to 2,
        Regex("^wed(s|nesday)?s?$") to 3,
        Regex("^thu(r|rs|rsday)?s?$") to 4,
        Regex("^fri(day)?s?$") to 5,
        Regex("^sat(urday)?s?$") to 6,
    )
    private val UNIT = mapOf(
        "s" to 's', "sec" to 's', "secs" to 's', "second" to 's', "seconds" to 's',
        "m" to 'm', "min" to 'm', "mins" to 'm', "minute" to 'm', "minutes" to 'm',
        "h" to 'h', "hr" to 'h', "hrs" to 'h', "hour" to 'h', "hours" to 'h',
        "d" to 'd', "day" to 'd', "days" to 'd',
    )

    /** A few phrases the field understands, for the help line. */
    val EXAMPLES = listOf("every weekday at 7:30", "every 30 min", "daily at 03:00", "Sundays at 20:00")

    /** "7", "7:30", "07.30", "7am", "7:30 pm", "19h", "noon", "midnight" -> hour to minute */
    fun parseTime(raw: String): Pair<Int, Int>? {
        val s = raw.trim().lowercase()
        if (s == "noon" || s == "midday") return 12 to 0
        if (s == "midnight") return 0 to 0
        val m = Regex("^(\\d{1,2})(?:[:.h](\\d{2}))?\\s*(am|pm|h)?$").find(s) ?: return null
        var h = m.groupValues[1].toInt()
        val min = m.groupValues[2].ifEmpty { "0" }.toInt()
        if (m.groupValues[3] == "pm" && h < 12) h += 12
        if (m.groupValues[3] == "am" && h == 12) h = 0
        if (h > 23 || min > 59) return null
        return h to min
    }

    private fun isRaw(s: String): Boolean {
        if (s.startsWith("@")) return true
        val f = s.split(Regex("\\s+"))
        return f.size == 5 && f.all { Regex("^[\\d*/,\\-]+$").matches(it) }
    }

    private fun localIso(d: LocalDateTime) = "${d.year}-${pad(d.monthValue)}-${pad(d.dayOfMonth)}T${pad(d.hour)}:${pad(d.minute)}"

    /** Words or cron to a hub schedule. Null for an empty field, an error sentence when the words are not understood. */
    fun toSchedule(input: String, now: LocalDateTime = LocalDateTime.now()): ParsedSchedule? {
        val raw = input.trim()
        if (raw.isEmpty()) return null
        if (isRaw(raw)) return ParsedSchedule.Expr(raw.replace(Regex("\\s+"), " "), false)
        var s = raw.lowercase().replace(Regex("[,;]"), " ").replace(Regex("\\band\\b"), " ").replace(Regex("\\s+"), " ").trim()

        if (Regex("^(hourly|every hour|each hour)$").matches(s)) return ParsedSchedule.Expr("0 * * * *", true)
        if (Regex("^(every|each) (minute|min)$").matches(s)) return ParsedSchedule.Expr("@every 1m", true)
        Regex("^(?:every|each) (\\d+) ?([a-z]+)$").find(s)?.let { iv ->
            val u = UNIT[iv.groupValues[2]] ?: return@let
            val n = iv.groupValues[1].toLong()
            if (n == 0L) return ParsedSchedule.Error("Use a number above zero, like every 30 min.")
            if (u == 's' && n < 60) return ParsedSchedule.Error("Routines run at most once a minute. Try every 1 min.")
            return ParsedSchedule.Expr("@every $n$u", true)
        }

        var time: Pair<Int, Int>? = null
        val at = Regex("\\bat (\\S+(?: ?[ap]m)?)").find(s)
        if (at != null) {
            time = parseTime(at.groupValues[1]) ?: return ParsedSchedule.Error("Could not read the time \"${at.groupValues[1]}\". Write it like 7:30 or 18:00.")
            s = s.replaceFirst(at.value, " ").replace(Regex("\\s+"), " ").trim()
        } else {
            val tail = Regex("(\\d{1,2}(?:[:.]\\d{2})? ?(?:am|pm)?|noon|midnight)$").find(s)
            if (tail != null && !Regex("\\d{4}-\\d{2}-\\d{2}$").containsMatchIn(s)) {
                time = parseTime(tail.groupValues[1])
                if (time != null) s = s.dropLast(tail.value.length).trim()
            }
        }

        val date = Regex("(\\d{4}-\\d{2}-\\d{2})").find(s)
        val named = Regex("\\b(\\d{1,2}) (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\b").find(s)
        if (Regex("\\b(tomorrow|today|once)\\b").containsMatchIn(s) || date != null || named != null) {
            var d: LocalDate = if (date != null) runCatching { LocalDate.parse(date.groupValues[1]) }.getOrNull() ?: return ParsedSchedule.Error("Write the date like 2026-10-20.") else now.toLocalDate()
            if (named != null && date == null) {
                d = runCatching { LocalDate.of(now.year, MONTHS.indexOfFirst { it.lowercase() == named.groupValues[2] } + 1, named.groupValues[1].toInt()) }.getOrNull()
                    ?: return ParsedSchedule.Error("Write the date like 2026-10-20.")
                if (d.isBefore(now.toLocalDate())) d = d.plusYears(1)
            }
            if (Regex("\\btomorrow\\b").containsMatchIn(s)) d = d.plusDays(1)
            val (h, m) = time ?: (9 to 0)
            return ParsedSchedule.Expr("@once ${localIso(d.atTime(h, m))}", true)
        }

        if (time == null) {
            if (Regex("^(daily|every day|each day)$").matches(s)) return ParsedSchedule.Expr("0 9 * * *", true)
            return ParsedSchedule.Error("Add a time, like every weekday at 7:30, or an interval, like every 30 min.")
        }
        val (hh, mm) = time

        val dom = Regex("(?:day|the) (\\d{1,2})(?:st|nd|rd|th)?\\b").find(s) ?: Regex("\\b(\\d{1,2})(?:st|nd|rd|th)\\b").find(s)
        if (Regex("\\bmonth(ly)?\\b").containsMatchIn(s)) {
            val n = dom?.groupValues?.get(1)?.toInt() ?: 1
            if (n < 1 || n > 31) return ParsedSchedule.Error("Use a day of the month from 1 to 31.")
            return ParsedSchedule.Expr("$mm $hh $n * *", true)
        }

        fun day(w: String) = DAYS.firstOrNull { it.first.matches(w) }?.second
        s = Regex("\\b([a-z]+) (?:to|through|thru|until) ([a-z]+)\\b").replace(s) { m ->
            val (a, b) = m.destructured
            if (day(a) != null && day(b) != null) "$a-$b" else m.value
        }
        val skip = setOf("every", "each", "on", "the", "at", "run", "runs", "from")
        val words = s.split(' ').filter { it.isNotEmpty() && it !in skip }
        var dow = "*"
        if (words.any { Regex("^weekdays?$").matches(it) || it == "workdays" }) dow = "1-5"
        else if (words.any { Regex("^weekends?$").matches(it) }) dow = "0,6"
        else {
            val days = mutableListOf<Int>()
            for (w in words) {
                val range = w.split('-')
                val a = day(range[0])
                val b = if (range.size == 2) day(range[1]) else null
                if (a != null && b != null) {
                    var i: Int = a
                    while (i != (b + 1) % 7) {
                        days.add(i)
                        i = (i + 1) % 7
                    }
                } else if (a != null && range.size == 1) days.add(a)
                else if (!Regex("^(daily|day|days|night|nightly|morning|evening)$").matches(w)) {
                    return ParsedSchedule.Error("Could not read \"$w\". Try every weekday at 7:30, Sundays at 20:00 or a cron line.")
                }
            }
            if (days.isNotEmpty()) {
                val list = days.toSortedSet().toList()
                val run = list.size >= 3 && list.withIndex().all { (i, d) -> i == 0 || d == list[i - 1] + 1 }
                dow = if (run) "${list.first()}-${list.last()}" else list.joinToString(",")
            }
        }
        return ParsedSchedule.Expr("$mm $hh * * $dow", true)
    }

    /** Show a schedule as words in the field when the words read back to the same expression. */
    fun scheduleText(expr: String): String {
        val words = describe(expr)
        val back = toSchedule(words)
        return if (back is ParsedSchedule.Expr && back.expr == expr) words else expr
    }

    // ------------------------------------------------------------ list words (words.tsx)

    private fun hhmm(ts: Long, zone: ZoneId): String = Instant.ofEpochMilli(ts).atZone(zone).let { "${pad(it.hour)}:${pad(it.minute)}" }
    private fun weekdayShort(z: ZonedDateTime) = DAY_NAMES[z.dayOfWeek.value % 7].take(3)

    /** "now", "in 22 min", "in 3h" (web lib/format inTime). */
    fun inTime(ts: Long, now: Long): String {
        val d = ts - now
        if (d <= 30_000) return "now"
        if (d < 3_600_000) return "in ${maxOf(1, Math.round(d / 60_000.0))} min"
        return "in ${Format.durationShort(d)}"
    }

    /** "in 22 min", "18:00", "tomorrow 08:00", "Mon 08:00", "19 Oct 09:00". */
    fun nextWords(ts: Long?, now: Long, zone: ZoneId = ZoneId.systemDefault()): String {
        if (ts == null || ts == 0L) return ""
        if (ts - now < 3_600_000) return inTime(ts, now)
        val today = dayStart(now, zone)
        val z = Instant.ofEpochMilli(ts).atZone(zone)
        return when {
            ts < today + DAY -> hhmm(ts, zone)
            ts < today + 2 * DAY -> "tomorrow ${hhmm(ts, zone)}"
            ts < today + 7 * DAY -> "${weekdayShort(z)} ${hhmm(ts, zone)}"
            else -> "${z.dayOfMonth} ${MONTHS[z.monthValue - 1]} ${hhmm(ts, zone)}"
        }
    }

    /**
     * The next run: the hub's nextRunAt while the routine is on.
     * shortcut: no local cron in the routine's zone (web nextRun), so a stale nextRunAt shows as is until the hub's next update.
     */
    fun nextRun(r: Routine): Long? = if (r.enabled) r.nextRunAt else null

    /** The routine's zone as a city name when it is not this device's zone ("Berlin"), else null. */
    fun otherZone(tz: String?, zone: ZoneId = ZoneId.systemDefault()): String? =
        if (tz.isNullOrBlank() || tz == zone.id) null else tz.substringAfterLast('/').replace('_', ' ')

    /** "today", "yesterday", "Tue", "9 Oct". */
    private fun dayWord(ts: Long, now: Long, zone: ZoneId): String {
        val today = dayStart(now, zone)
        val z = Instant.ofEpochMilli(ts).atZone(zone)
        return when {
            ts >= today -> "today"
            ts >= today - DAY -> "yesterday"
            ts >= today - 6 * DAY -> weekdayShort(z)
            else -> "${z.dayOfMonth} ${MONTHS[z.monthValue - 1]}"
        }
    }

    private fun whenWord(ts: Long, now: Long, zone: ZoneId) = if (ts >= dayStart(now, zone)) hhmm(ts, zone) else dayWord(ts, now, zone)

    /** A run's state word: running, failed, skipped, done. */
    fun runWord(run: RoutineRun): String = when (run.status) {
        "running" -> "running"
        "error" -> "failed"
        "skipped" -> "skipped"
        else -> "done"
    }

    /** The last outcome for a list row: "done 14:16", "failed yesterday", "running", "never ran". */
    fun lastOutcome(r: Routine, runs: List<RoutineRun>?, now: Long, zone: ZoneId = ZoneId.systemDefault()): String {
        val run = runs?.maxByOrNull { it.startedAt }
        if (run == null) return r.lastRunAt?.let { "done ${whenWord(it, now, zone)}" } ?: "never ran"
        val w = runWord(run)
        return if (w == "running") w else "$w ${whenWord(run.startedAt, now, zone)}"
    }

    // ------------------------------------------------------------ today's axis (DayAxis.tsx)

    /** Interval routines at or under this many minutes are drawn as ticks. */
    private const val TICK_MAX_MIN = 180

    /** Marks for today: today's runs filled, the rest of today's schedule hollow, interval routines as ticks. */
    fun dayMarks(routines: List<Routine>, runs: Map<String, List<RoutineRun>>, now: Long, zone: ZoneId = ZoneId.systemDefault()): List<DayMark> {
        val start = dayStart(now, zone)
        val out = mutableListOf<DayMark>()
        for (r in routines) {
            if (!r.enabled) continue
            val every = everyMs(r.schedule)
            val list = runs[r.id].orEmpty().filter { it.startedAt in start..now }
            if (every != null && every <= TICK_MAX_MIN * 60_000L) {
                occurrencesToday(r.schedule, now, r.nextRunAt ?: r.lastRunAt, zone).forEach { out.add(DayMark("${r.id}:$it", it, "tick", r.name)) }
                list.filter { it.status == "error" }.forEach { out.add(DayMark(it.id, it.startedAt, "failed", r.name, it.error ?: it.summary)) }
                continue
            }
            list.forEach { run ->
                val kind = when (run.status) { "error" -> "failed"; "running" -> "running"; else -> "done" }
                out.add(DayMark(run.id, run.startedAt, kind, r.name, run.error ?: run.summary))
            }
            val last = r.lastRunAt
            if (runs[r.id] == null && last != null && last in start..now) out.add(DayMark("${r.id}:last", last, "done", r.name))
            occurrencesToday(r.schedule, now, r.nextRunAt, zone).filter { it > now }.forEach { out.add(DayMark("${r.id}:$it", it, "scheduled", r.name)) }
        }
        return out.sortedBy { it.at }
    }
}
