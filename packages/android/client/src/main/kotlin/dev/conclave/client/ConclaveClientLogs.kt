package dev.conclave.client

import kotlinx.serialization.Serializable

/** GET /api/logs (owner only): the hub's log files (web settings/logs.tsx, iPad LogsView). */
@Serializable
data class LogsStatus(
    val dir: String = "",
    val files: Int = 0,
    val bytes: Long = 0,
    val oldest: String? = null,
    val newest: String? = null,
    val keepDays: Int = 0,
    val maxMB: Int = 0,
    val errorsToday: Int = 0,
    val errorsWeek: Int = 0,
    val warningsToday: Int = 0,
    /** Debug lines are written until then (epoch ms). Unset or past: off. */
    val debugUntil: Long? = null,
    /** Writing failed (a full disk, no permission). */
    val problem: String? = null,
)

@Serializable
private data class DebugInput(val hours: Int)

suspend fun ConclaveClient.logs(): LogsStatus = get(p("api", "logs"), LogsStatus.serializer())

/** PUT /api/logs/debug: debug lines for [hours], 0 turns them off. */
suspend fun ConclaveClient.setLogsDebug(hours: Int): LogsStatus =
    send("PUT", p("api", "logs", "debug"), DebugInput.serializer(), DebugInput(hours), LogsStatus.serializer())

/** GET /api/logs/export?days=: the zip's name and its bytes. */
suspend fun ConclaveClient.exportLogs(days: Int): Pair<String, ByteArray> =
    getFile(p("api", "logs", "export"), mapOf("days" to days), "content-disposition").let { (bytes, d) -> LogsWords.fileName(d) to bytes }

/** The Logs page's words, as the iPad's LogsWords. */
object LogsWords {
    /** Debug lines stay on this long, then turn off on their own. */
    const val DEBUG_HOURS = 24

    fun plural(n: Int, word: String) = "$n ${if (n == 1) word else word + "s"}"

    /** "812 B", "4.2 KB", "1.3 MB", "2.0 GB". */
    fun bytes(n: Long): String = when {
        n < 1024 -> "$n B"
        n < 1024L * 1024 -> "%.1f KB".format(n / 1024.0)
        n < 1024L * 1024 * 1024 -> "%.1f MB".format(n / 1024.0 / 1024)
        else -> "%.1f GB".format(n / 1024.0 / 1024 / 1024)
    }

    /** "12 files, 4.2 MB, 2026-10-14 to 2026-10-21"; "No files yet". */
    fun files(s: LogsStatus): String {
        if (s.files <= 0) return "No files yet"
        val span = if (s.oldest != null && s.newest != null) (if (s.oldest == s.newest) ", ${s.oldest}" else ", ${s.oldest} to ${s.newest}") else ""
        return "${plural(s.files, "file")}, ${bytes(s.bytes)}$span"
    }

    /** "45s", "12m", "3h 5m", "2d 4h". */
    fun durationShort(ms: Long): String {
        val s = maxOf(0L, Math.round(ms / 1000.0))
        if (s < 60) return "${s}s"
        val m = s / 60
        if (m < 60) return "${m}m"
        val h = m / 60
        if (h < 24) return if (m % 60 > 0) "${h}h ${m % 60}m" else "${h}h"
        val d = h / 24
        return if (h % 24 > 0) "${d}d ${h % 24}h" else "${d}d"
    }

    fun debugHelp(s: LogsStatus, now: Long): String {
        val u = s.debugUntil
        return if (u != null && u > now) "More detail, to look into a problem. Off in ${durationShort(u - now)}." else "More detail, to look into a problem. It turns off on its own after $DEBUG_HOURS hours."
    }

    /** The zip's name from content-disposition, else conclave-logs.zip; its last part only, plain characters, so it cannot point out of the folder. */
    fun fileName(disposition: String?): String {
        val part = disposition?.let { Regex("filename=\"?([^\";]+)\"?").find(it)?.groupValues?.get(1) } ?: return "conclave-logs.zip"
        val last = part.split('/', '\\').last()
        return if (Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$").matches(last)) last else "conclave-logs.zip"
    }
}
