package dev.conclave.client.logic

import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

sealed interface ToolResult<out T> {
    data class Ok<T>(val value: T) : ToolResult<T>
    data class Err(val error: String) : ToolResult<Nothing>
}

data class TimeView(val iso: String, val local: String, val seconds: Long, val millis: Long)

data class DiffRow(val kind: String, val left: Cell?, val right: Cell?) {
    data class Cell(val no: Int, val text: String)
}

/** Bounded desk tools. Pasted text stays local and is never evaluated or saved. */
object ReviewTools {
    const val JSON_MAX_CHARS = 200_000
    const val TIME_MAX_CHARS = 64
    const val DIFF_MAX_CHARS = 50_000
    const val DIFF_MAX_LINES = 500

    @OptIn(ExperimentalSerializationApi::class)
    private val pretty = Json { prettyPrint = true; prettyPrintIndent = "  " }

    fun formatJson(text: String, indent: Int = 2): ToolResult<String> {
        if (text.all(Char::isReviewSpace)) return ToolResult.Err("Paste some JSON first.")
        if (text.length > JSON_MAX_CHARS) return ToolResult.Err("Too long: the limit is 200,000 characters.")
        return try {
            // JsonElement keeps key order; unusual numbers can print differently from JS doubles.
            val json = if (indent == 0) Json else pretty
            ToolResult.Ok(json.encodeToString(JsonElement.serializer(), reviewJson(text)))
        } catch (e: Exception) {
            ToolResult.Err("Not valid JSON: ${e.message}")
        } catch (_: StackOverflowError) {
            ToolResult.Err("Not valid JSON: too deeply nested")
        }
    }

    private val unix = Regex("""-?([0-9]+)(?:\.[0-9]+)?""")
    private val localFormat = DateTimeFormatter.ofPattern("EEE MMM dd uuuu HH:mm:ss 'GMT'xx (zzzz)", Locale.US)
    private val utcTime = DateTimeFormatter.ofPattern("'T'HH:mm:ss.SSS'Z'", Locale.US)
    private const val MAX_MILLIS = 8_640_000_000_000_000L
    private const val BAD_TIME = "Not a time this can read. Try 1700000000 or 2026-01-31T12:00:00Z."

    fun convertTime(text: String, zone: ZoneId = ZoneId.systemDefault()): ToolResult<TimeView> {
        val t = text.trim(Char::isReviewSpace)
        if (t.isEmpty()) return ToolResult.Err("Type a Unix time or a date.")
        if (t.length > TIME_MAX_CHARS) return ToolResult.Err("Too long, the limit is $TIME_MAX_CHARS characters.")
        val number = unix.matchEntire(t)
        val ms = try {
            when {
                number != null -> (t.toDouble() * (if (number.groupValues[1].length >= 12) 1 else 1000)).toLong()
                !t.contains('T', ignoreCase = true) -> LocalDate.parse(t).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
                else -> {
                    val parsed = DateTimeFormatter.ISO_DATE_TIME.parse(t)
                    val offset = parsed.query(java.time.temporal.TemporalQueries.offset())
                    LocalDateTime.from(parsed).atZone(offset ?: zone).toInstant().toEpochMilli()
                }
            }
        } catch (_: DateTimeException) {
            return ToolResult.Err(BAD_TIME)
        } catch (_: ArithmeticException) {
            return ToolResult.Err(BAD_TIME)
        }
        if (ms !in -MAX_MILLIS..MAX_MILLIS) return ToolResult.Err(BAD_TIME)
        val instant = Instant.ofEpochMilli(ms)
        val utc = instant.atOffset(ZoneOffset.UTC)
        val date = if (utc.year in 0..9999) utc.toLocalDate().toString() else {
            String.format(Locale.US, "%+07d-%02d-%02d", utc.year, utc.monthValue, utc.dayOfMonth)
        }
        return ToolResult.Ok(TimeView(date + utcTime.format(utc), localFormat.format(instant.atZone(zone)), instant.epochSecond, ms))
    }

    /** Walk the same LCS as web makeDiff, pairing each unmatched run without building a patch. */
    fun sideBySide(a: String, b: String): ToolResult<List<DiffRow>> {
        for (side in listOf(a, b)) {
            if (side.length > DIFF_MAX_CHARS) return ToolResult.Err("Too long: each side holds at most 50,000 characters.")
            if (side.count { it == '\n' } >= DIFF_MAX_LINES) return ToolResult.Err("Too many lines: each side holds at most $DIFF_MAX_LINES.")
        }
        val left = a.replace("\r", "").split('\n')
        val right = b.replace("\r", "").split('\n')
        val dp = Array(left.size + 1) { IntArray(right.size + 1) }
        for (i in left.indices.reversed()) {
            for (j in right.indices.reversed()) {
                dp[i][j] = if (left[i] == right[j]) dp[i + 1][j + 1] + 1 else maxOf(dp[i + 1][j], dp[i][j + 1])
            }
        }
        val rows = mutableListOf<DiffRow>()
        var i = 0
        var j = 0
        while (i < left.size || j < right.size) {
            if (i < left.size && j < right.size && left[i] == right[j]) {
                rows.add(DiffRow("same", DiffRow.Cell(i + 1, left[i]), DiffRow.Cell(j + 1, right[j])))
                i++
                j++
                continue
            }
            var l = i
            var r = j
            while (i < left.size || j < right.size) {
                if (i < left.size && j < right.size && left[i] == right[j]) break
                if (j < right.size && (i == left.size || dp[i][j + 1] >= dp[i + 1][j])) j++ else i++
            }
            while (l < i || r < j) {
                val old = if (l < i) DiffRow.Cell(l + 1, left[l++]) else null
                val new = if (r < j) DiffRow.Cell(r + 1, right[r++]) else null
                val kind = if (old == null) "added" else if (new == null) "removed" else "changed"
                rows.add(DiffRow(kind, old, new))
            }
        }
        return ToolResult.Ok(rows)
    }
}
