package dev.conclave.client.logic

/**
 * The live progress row (#571), the same as the web's
 * features/next/chat/progress.ts: what a running command's own output says
 * about how far it is. Only explicit amounts count, "318/640 MB",
 * "318 MB of 640 MB", "(318/640)", "[12/40]", "12 of 40 files"; never a guess
 * from elapsed time or a bare percent.
 */
object Progress {
    data class Seen(
        val done: Double,
        val total: Double,
        /** True when the amounts are bytes, else a count. */
        val bytes: Boolean,
        /** Bytes a second the command printed itself ("21.0 MB/s"). */
        val rate: Double? = null,
        val line: String,
    )

    private val MULT = mapOf(
        "" to 1.0, "b" to 1.0, "k" to 1e3, "kb" to 1e3, "kib" to 1024.0, "m" to 1e6, "mb" to 1e6, "mib" to 1024.0 * 1024,
        "g" to 1e9, "gb" to 1e9, "gib" to 1024.0 * 1024 * 1024, "t" to 1e12, "tb" to 1e12, "tib" to 1024.0 * 1024 * 1024 * 1024,
    )
    private const val SIZE = """(\d+(?:[.,]\d+)?)\s*([KMGT]i?B|[KMGT]|B)?"""
    private val BYTES_PAIR = Regex("""(?:^|[\s(\[])$SIZE\s*(?:/|\bof\b)\s*(\d+(?:[.,]\d+)?)\s*([KMGT]i?B|B)(?![A-Za-z/])""", RegexOption.IGNORE_CASE)
    private val RATE = Regex("""(\d+(?:\.\d+)?)\s*([KMGT]i?B|[kMG]B?)/s\b""", RegexOption.IGNORE_CASE)
    private val COUNT_OF = Regex("""\b(\d+)\s+of\s+(\d+)\b""", RegexOption.IGNORE_CASE)
    private val COUNT_SLASH = Regex("""(?:^|[\s(\[])(\d+)/(\d+)(?=$|[\s)\],:])""")

    private fun num(s: String) = s.replace(',', '.').toDouble()
    private fun bytesOf(n: String, u: String?) = num(n) * (MULT[(u ?: "").lowercase()] ?: 1.0)

    private fun line(l: String): Seen? {
        BYTES_PAIR.find(l)?.let { b ->
            val g = b.groupValues
            val total = bytesOf(g[3], g[4])
            // "318/640 MB": the first amount takes the total's unit
            val done = bytesOf(g[1], g[2].ifEmpty { g[4] })
            if (total > 0 && done <= total) {
                val r = RATE.find(l)?.groupValues?.let { bytesOf(it[1], if (it[2].uppercase().endsWith("B")) it[2] else it[2] + "B") }
                return Seen(done, total, true, r, l)
            }
        }
        val c = COUNT_OF.find(l) ?: COUNT_SLASH.find(l) ?: return null
        val done = c.groupValues[1].toDouble()
        val total = c.groupValues[2].toDouble()
        return if (total > 0 && done <= total) Seen(done, total, false, null, l) else null
    }

    /** The newest explicit progress in a command's output (its last 20 lines; \r redraws count as lines). */
    fun parse(output: String): Seen? {
        val lines = output.split(Regex("\r\n|\r|\n")).filter { it.isNotBlank() }
        for (i in lines.indices.reversed().take(20)) line(lines[i])?.let { return it }
        return null
    }

    /** "Downloading", "Copying", "Installing"... from the command line. */
    fun verb(command: String?): String {
        val c = command.orEmpty()
        return when {
            Regex("""\b(curl|wget|aria2c|download|pull|fetch|clone|hf\s+download|huggingface-cli)\b""", RegexOption.IGNORE_CASE).containsMatchIn(c) -> "Downloading"
            Regex("""\b(rsync|scp|cp|copy|mv)\b""").containsMatchIn(c) -> "Copying"
            Regex("""\b(npm|pnpm|yarn|bun|pip|pip3|uv|apt|apt-get|brew|cargo|go)\s+(install|add|i|sync|get|fetch)\b""", RegexOption.IGNORE_CASE).containsMatchIn(c) -> "Installing"
            Regex("""\b(upload|push)\b""", RegexOption.IGNORE_CASE).containsMatchIn(c) -> "Uploading"
            Regex("""\b(tar|unzip|7z|zstd|gunzip|xz)\b""").containsMatchIn(c) -> "Unpacking"
            else -> "Working"
        }
    }

    /** "318 MB / 640 MB", "12 / 40" (a phone shows the verb, this and the percent, as the web's phone row). */
    fun amount(p: Seen): String = if (p.bytes) "${size(p.done)} / ${size(p.total)}" else "${p.done.toLong()} / ${p.total.toLong()}"

    fun percent(p: Seen): Int = (p.done / p.total * 100).toInt().coerceIn(0, 100)

    private fun size(b: Double): String = when {
        b >= 1e9 -> String.format(java.util.Locale.ROOT, "%.1f GB", b / 1e9)
        b >= 1e6 -> "${Math.round(b / 1e6)} MB"
        b >= 1e3 -> "${Math.round(b / 1e3)} KB"
        else -> "${b.toLong()} B"
    }
}
