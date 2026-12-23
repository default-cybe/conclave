package dev.conclave.client.logic

import dev.conclave.client.model.SecurityBug
import java.net.URI
import java.util.Locale

/** The Bug dashboard, pure (web features/review/BugDashboard.tsx and core client/bugs.ts): counts, filters, search, order and words. */
object BugBoard {
    /** In the order the dashboard lists them. */
    private val STATUSES = listOf("to-report", "reported", "accepted", "fixed", "duplicate", "closed", "parked")

    /** Worst first. */
    private val SEVERITIES = listOf("critical", "high", "medium", "low", "unknown")

    enum class Sort(val label: String) { STATUS("Status"), SEVERITY("Severity"), REPORTED("Latest reported") }

    /** One status filter; [status] null is All. */
    data class Filter(val status: String?, val label: String, val count: Int)

    private fun rank(order: List<String>, word: String) = order.indexOf(word).let { if (it < 0) order.size else it }

    /** Worst first, then the higher CVSS. */
    private val bySeverity = compareBy<SecurityBug> { rank(SEVERITIES, it.severity) }.thenByDescending { it.cvss ?: -1.0 }

    fun sorted(bugs: List<SecurityBug>, by: Sort = Sort.STATUS): List<SecurityBug> = bugs.sortedWith(
        when (by) {
            Sort.STATUS -> compareBy<SecurityBug> { rank(STATUSES, it.status) }.then(bySeverity)
            Sort.SEVERITY -> bySeverity
            Sort.REPORTED -> compareByDescending<SecurityBug> { it.reportedAt }
        },
    )

    /** Every word of the query is in the title, target, vendor, CWE or reference. */
    fun matches(b: SecurityBug, query: String): Boolean {
        val text = listOf(b.title, b.target, b.vendor, b.cwe, b.ref).joinToString("\n").lowercase()
        return query.lowercase().split(Regex("\\s+")).all { it in text }
    }

    fun shown(bugs: List<SecurityBug>, status: String?, query: String, by: Sort): List<SecurityBug> =
        sorted(bugs.filter { (status == null || it.status == status) && matches(it, query) }, by)

    /** All, then each status that has a bug. */
    fun filters(bugs: List<SecurityBug>): List<Filter> =
        listOf(Filter(null, "All", bugs.size)) +
            STATUSES.map { s -> Filter(s, status(s).first, bugs.count { it.status == s }) }.filter { it.count > 0 }

    /** "31 bugs, 9 with vendors, 4 to report": with vendors is reported or accepted, not fixed yet. */
    fun summary(bugs: List<SecurityBug>): String {
        val open = bugs.count { it.status == "reported" || it.status == "accepted" }
        return "${bugs.size} ${if (bugs.size == 1) "bug" else "bugs"}, $open with ${if (open == 1) "a vendor" else "vendors"}, ${bugs.count { it.status == "to-report" }} to report"
    }

    fun status(status: String): Pair<String, StateTone> = when (status) {
        "to-report" -> "To report" to StateTone.WARN
        "reported" -> "Reported" to StateTone.SIGNAL
        "accepted" -> "Accepted" to StateTone.OK
        "fixed" -> "Fixed" to StateTone.OK
        else -> status.replaceFirstChar { it.uppercase() } to StateTone.DIM
    }

    fun severity(severity: String): Pair<String, StateTone> = severity.replaceFirstChar { it.uppercase() } to when (severity) {
        "critical" -> StateTone.FAULT
        "high" -> StateTone.WARN
        "medium" -> StateTone.NEUTRAL
        else -> StateTone.DIM
    }

    fun cvss(b: SecurityBug): String? = b.cvss?.let { String.format(Locale.ROOT, "%.1f", it) }

    /** The address to open, https only. The hub checks this too. */
    fun link(b: SecurityBug): String? = b.url.takeIf { host(it) != null }

    /** The reference as shown: its id, else the site its link is on, or ''. */
    fun reference(b: SecurityBug): String = b.ref.ifEmpty { host(b.url).orEmpty() }

    private fun host(url: String): String? =
        runCatching { URI(url) }.getOrNull()?.takeIf { it.scheme.equals("https", ignoreCase = true) }?.host?.ifEmpty { null }
}
