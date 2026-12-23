package dev.conclave.client.logic

import dev.conclave.client.model.ReviewRow
import dev.conclave.client.model.ReviewSurface
import dev.conclave.client.model.SecurityBug
import dev.conclave.client.model.SecurityLoginInput
import dev.conclave.client.model.SecurityProjectDetail
import dev.conclave.client.model.SecurityRetest
import dev.conclave.client.model.SecurityScope
import dev.conclave.client.model.SecuritySweep
import dev.conclave.client.model.SecurityTest

/**
 * The project page's views, pure (web features/review/projects.ts and
 * graphModel.ts): entry points merged across chats with their tests, what
 * needs work, the weaknesses found, and the words of scope, chats and bugs.
 */
object SecurityProjects {
    const val NAME_MAX = 80
    const val CWD_MAX = 1000
    const val BRIEF_MAX = 4000
    const val HOST_MAX = 253
    const val HOSTS_MAX = 100
    const val REASON_MAX = 500

    val SEVERITIES = listOf("high", "medium", "low")

    /** Test results, worst first: the order they are listed and counted in. */
    val RESULTS = listOf("vulnerable", "unclear", "blocked", "clean")
    val RESULT_TONE = mapOf("vulnerable" to StateTone.FAULT, "unclear" to StateTone.WARN, "blocked" to StateTone.NEUTRAL, "clean" to StateTone.OK)

    /** The project as the hub sent it, checked: an answer for another project is refused, and rows of chats that are not its own never show. */
    fun clean(id: String, d: SecurityProjectDetail): SecurityProjectDetail {
        check(d.project.id == id) { "The hub answered for another project" }
        val own = d.sessions.mapTo(HashSet()) { it.id }
        return d.copy(
            findings = d.findings.filter { it.sessionId in own }.mapNotNull(ReviewBoard::clean),
            surface = d.surface.filter { it.sessionId in own },
            sweeps = d.sweeps.filter { it.sessionId in own },
        )
    }

    // ------------------------------------------------------------ places

    private val VERB = Regex("^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|CONNECT)\\s+(?=/|https?://)", RegexOption.IGNORE_CASE)
    private val HTTP = Regex("^https?://(?:[^/]*@)?", RegexOption.IGNORE_CASE)
    private val LINE = Regex("^(.*?)(?::\\d+(?::\\d+)?(?:-\\d+)?|#L\\d+(?:-L?\\d+)?)$")
    private val FILE = Regex("^\\S*[\\\\/]\\S*\\.[a-z0-9]{1,8}$", RegexOption.IGNORE_CASE)
    private val PARAM = Regex("^(\\d+|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|:[\\w-]+|\\[[\\w-]+\\]|\\{[\\w-]+\\}|<[\\w:-]+>)$", RegexOption.IGNORE_CASE)

    /** One key for a method and path, whatever its parameters are called: /orders/:id and /orders/{orderId} are one place. */
    fun placeKey(location: String): String {
        val label = ReviewBoard.label(location, Int.MAX_VALUE)
        val verb = VERB.find(label)
        val path = label.drop(verb?.value?.length ?: 0).split('?', '#', limit = 2)[0]
        if (verb != null || HTTP.containsMatchIn(path)) {
            return listOf("Endpoint", verb?.groupValues?.get(1)?.uppercase().orEmpty(), steps(path.replace(HTTP, ""), '/', route = true)).joinToString("\u0000")
        }
        val ref = LINE.find(label)
        val file = ref?.groupValues?.get(1) ?: label
        val source = if (ref != null) file.isNotEmpty() && file.none { it.isWhitespace() } else FILE.matches(file)
        return if (source) "Source\u0000\u0000" + steps(file, '/', '\\', route = false) else "Location\u0000\u0000" + label.split('?', '#', limit = 2)[0]
    }

    private fun steps(path: String, vararg by: Char, route: Boolean): String {
        val lead = path.isNotEmpty() && path[0] in by
        val parts = path.split(*by).filter { it.isNotEmpty() }.map { if (route && PARAM.matches(it)) "{id}" else it }
        return if (parts.isEmpty()) "/" else (if (lead) "/" else "") + parts.joinToString("/")
    }

    private val TILDE = Regex("^((/home|/Users|[A-Za-z]:/Users)/[^/]+|/root)(?=/|$)")
    private fun folder(p: String) = p.replace('\\', '/').let { if (it.length > 1) it.trimEnd('/').ifEmpty { "/" } else it }

    /** The same folder on the same device. A chat may hold ~/hunts/acme where the project holds the whole path. */
    fun samePlace(deviceA: String, cwdA: String, deviceB: String, cwdB: String): Boolean {
        if (deviceA != deviceB || cwdA.isEmpty() || cwdB.isEmpty()) return false
        val a = folder(cwdA)
        val b = folder(cwdB)
        return a == b || (a.startsWith("~") != b.startsWith("~") && a.replace(TILDE, "~") == b.replace(TILDE, "~"))
    }

    // ------------------------------------------------------------ views

    /** [where]: its handlers as each chat wrote them. [tests]: the newest per weakness and role, worst result first. */
    data class Endpoint(val key: String, val entry: String, val where: List<String>, val rows: List<ReviewRow>, val tests: List<SecurityTest>) {
        private val split get() = METHOD.find(entry)
        val method: String get() = split?.groupValues?.get(1).orEmpty()
        val path: String get() = split?.groupValues?.get(2) ?: entry
    }

    private val METHOD = Regex("^([A-Z]+)\\s+(\\S.*)$")

    private fun rank(r: ReviewRow) = SEVERITIES.indexOf(r.severity).let { if (it < 0) SEVERITIES.size else it }

    /** Groups of findings, worst first: a refuted or closed finding weighs less than any other, no finding least. */
    private fun <T> worstFirst(rows: (T) -> List<ReviewRow>): Comparator<T> =
        compareBy<T> { t -> rows(t).minOfOrNull { if (it.state == "refuted" || it.status != null) 8 else rank(it) } ?: 9 }
            .thenByDescending { t -> rows(t).count { it.state == "confirmed" } }
            .thenByDescending { rows(it).size }

    /** Every mapped or tested entry point once: the same method and path in two chats is one row. */
    fun endpoints(surface: List<ReviewSurface>, rows: List<ReviewRow>, tests: List<SecurityTest>): List<Endpoint> {
        val entry = LinkedHashMap<String, String>()
        val where = HashMap<String, LinkedHashSet<String>>()
        for (e in surface.flatMap { it.entries }) {
            val key = placeKey(e.entry)
            entry.putIfAbsent(key, e.entry)
            if (e.where.isNotEmpty()) where.getOrPut(key) { LinkedHashSet() } += e.where
        }
        val tested = tests.sortedByDescending { it.at }.groupBy { placeKey(it.entry) }
        tested.forEach { (key, list) -> entry.putIfAbsent(key, list[0].entry) }
        val found = rows.groupBy { r -> placeKey(r.entry?.ifEmpty { null } ?: r.location) }
        return entry.map { (key, text) ->
            Endpoint(
                key, text, where[key].orEmpty().toList(), found[key].orEmpty(),
                tested[key].orEmpty().distinctBy { it.weakness to it.role }.sortedWith(compareBy({ resultRank(it) }, { it.weakness }, { it.role })),
            )
        }.sortedWith(worstFirst<Endpoint> { it.rows }.thenBy { it.path }.thenBy { it.entry })
    }

    private fun resultRank(t: SecurityTest) = RESULTS.indexOf(t.result).let { if (it < 0) RESULTS.size else it }

    /** "1 vulnerable, 2 clean", or "not tested". */
    fun coverage(tests: List<SecurityTest>): String =
        RESULTS.mapNotNull { r -> tests.count { it.result == r }.takeIf { it > 0 }?.let { "$it $r" } }.joinToString(", ").ifEmpty { "not tested" }

    /** The retests of one finding or bug, newest first. */
    fun retestsOf(list: List<SecurityRetest>?, id: String): List<SecurityRetest> = list.orEmpty().filter { it.subject == id }.sortedByDescending { it.at }

    fun retestWord(result: String): Pair<String, StateTone> = when (result) {
        "still" -> "still there" to StateTone.FAULT
        "fixed" -> "fixed" to StateTone.OK
        else -> "unclear" to StateTone.DIM
    }

    /** Open findings to work on, worst first. One recorded in two chats counts once, as its newest record has it. */
    fun needsWork(rows: List<ReviewRow>): List<ReviewRow> =
        ReviewBoard.newest(rows).distinctBy(ReviewBoard::matchKey).filter { it.state != "refuted" && it.status == null }
            .sortedWith(compareBy<ReviewRow> { rank(it) }.thenBy { it.state != "confirmed" }.thenByDescending { it.createdAt })

    /** [cwe] null: the findings that name no weakness. */
    data class Weakness(val cwe: String?, val rows: List<ReviewRow>)

    private val CWE = Regex("\\bCWE-\\d{1,5}\\b", RegexOption.IGNORE_CASE)

    /** The recorded CWE, else one the title names. */
    fun weaknessOf(r: ReviewRow): String? = r.cwe?.ifEmpty { null } ?: CWE.find(r.title)?.value?.uppercase()

    /** The weaknesses found, worst first; those that name none come last. A refuted finding is no weakness. */
    fun weaknesses(rows: List<ReviewRow>): List<Weakness> =
        rows.filter { it.state != "refuted" }.groupBy(::weaknessOf).map { (cwe, list) -> Weakness(cwe, list) }
            .sortedWith(compareBy<Weakness> { it.cwe == null }.then(worstFirst<Weakness> { it.rows }))

    /** The line of counts on the Overview. [tested]: the hub records tests. */
    fun countsLine(rows: List<ReviewRow>, endpoints: List<Endpoint>, tested: Boolean): String {
        val (open, closed) = rows.partition { it.status == null }
        val counts = ReviewBoard.countStates(open)
        return buildList {
            ReviewBoard.STATES.forEach { add("${counts[it]} $it") }
            if (closed.isNotEmpty()) add("${closed.size} closed")
            add("${endpoints.size} entry ${if (endpoints.size == 1) "point" else "points"}")
            add(if (tested) "${endpoints.count { it.tests.isEmpty() }} not tested" else "${endpoints.count { it.rows.isEmpty() }} with no finding yet")
        }.joinToString(", ")
    }

    /** "12 of 40 sites read, 2 leads" */
    fun sweepLine(s: SecuritySweep): String = "${s.checked} of ${s.sites} sites read, ${s.leads} ${if (s.leads == 1) "lead" else "leads"}"

    data class ScopeLine(val text: String, val warn: Boolean = false)

    /** The scope in one line; [ScopeLine.warn] when hunts cannot rely on it. [today] as YYYY-MM-DD. */
    fun scopeLine(s: SecurityScope, device: String, today: String): ScopeLine {
        val until = s.expires?.take(10)
        val more = s.inScope.size - 3
        return when {
            s.state == "offline" -> ScopeLine("$device is offline, so its scope.yaml cannot be read now. Everything else is from the hub.", warn = true)
            s.state == "none" -> ScopeLine("No scope.yaml in this folder, so every host is asked about before any call.", warn = true)
            s.state != "ok" -> ScopeLine("scope.yaml cannot be used: ${s.why.ifEmpty { "it could not be read" }}", warn = true)
            until != null && until < today -> ScopeLine("The scope expired on $until.", warn = true)
            s.inScope.isEmpty() -> ScopeLine("No host is in scope, so every one is asked about before any call.")
            else -> ScopeLine("In scope: ${s.inScope.take(3).joinToString(", ")}${if (more > 0) " and $more more" else ""}${if (until != null) ", until $until" else ""}")
        }
    }

    /** A chat's state when it is worth a word; null while it is idle or done. */
    fun chatState(status: String): Pair<String, StateTone>? = when (status) {
        "running" -> "running" to StateTone.SIGNAL
        "waiting_approval", "waiting_input" -> "waiting" to StateTone.WARN
        "waiting_reset" -> "paused" to StateTone.WARN
        "error" -> "error" to StateTone.FAULT
        else -> null
    }

    // ------------------------------------------------------------ bugs

    private val BUG_STATUSES = listOf("to-report", "reported", "accepted", "fixed", "duplicate", "closed", "parked")
    private val BUG_SEVERITIES = listOf("critical", "high", "medium", "low", "unknown")

    /** By where the report stands, then worst first. */
    fun bugs(list: List<SecurityBug>): List<SecurityBug> =
        list.sortedWith(compareBy<SecurityBug> { BUG_STATUSES.indexOf(it.status) }.thenBy { BUG_SEVERITIES.indexOf(it.severity) }.thenByDescending { it.cvss ?: -1.0 })

    fun bugStatus(status: String): Pair<String, StateTone> = when (status) {
        "to-report" -> "To report" to StateTone.WARN
        "reported" -> "Reported" to StateTone.SIGNAL
        "accepted" -> "Accepted" to StateTone.OK
        "fixed" -> "Fixed" to StateTone.OK
        else -> status.replaceFirstChar { it.uppercase() } to StateTone.DIM
    }

    fun severityTone(severity: String): StateTone = when (severity) {
        "critical" -> StateTone.FAULT
        "high" -> StateTone.WARN
        "medium" -> StateTone.NEUTRAL
        else -> StateTone.DIM
    }

    // ------------------------------------------------------------ forms

    /** Hosts as typed, one per line or with commas, each once. */
    fun hostsOf(text: String): List<String> = text.split('\n', ',').map { it.trim() }.filter { it.isNotEmpty() }.distinct()

    /** What is wrong with a typed list of hosts for scope.yaml, or null. */
    fun hostsProblem(text: String): String? {
        val hosts = hostsOf(text)
        val long = hosts.firstOrNull { it.length > HOST_MAX }
        return when {
            hosts.size > HOSTS_MAX -> "At most $HOSTS_MAX hosts. This list has ${hosts.size}."
            long != null -> "${long.take(40)}… is too long for a host name."
            else -> null
        }
    }
}

/** The role login form. Its values are secrets: [Header] is not a data class, so nothing prints one. */
object SecurityLoginForm {
    const val LABEL_MAX = 40
    const val USERNAME_MAX = 256
    const val VALUE_MAX = 8000
    const val HEADERS_MAX = 20

    class Header(val name: String, val value: String)

    enum class Field { LABEL, HOSTS, HEADERS }
    data class Problem(val field: Field, val text: String)

    private val NAME = Regex("^[A-Za-z0-9_-]+$")
    private fun named(headers: List<Header>?) = headers.orEmpty().map { Header(it.name.trim(), it.value) }.filter { it.name.isNotEmpty() || it.value.isNotEmpty() }

    /** Checked here, so a value pasted into the name field is never sent, or repeated in the hub's answer. */
    fun problem(label: String, hosts: String, headers: List<Header>?): Problem? {
        val named = named(headers)
        return when {
            label.isBlank() -> Problem(Field.LABEL, "Give the login a label.")
            SecurityProjects.hostsOf(hosts).isEmpty() -> Problem(Field.HOSTS, "Name at least one host. The login is sent nowhere else.")
            named.any { !NAME.matches(it.name) } -> Problem(Field.HEADERS, "A header name has letters, digits and dashes only. The value goes in the second field.")
            named.any { it.value.isEmpty() } -> Problem(Field.HEADERS, "Give every header a value, or take it off the list.")
            named.distinctBy { it.name.lowercase() }.size < named.size -> Problem(Field.HEADERS, "Each header can be there once.")
            else -> null
        }
    }

    /** [headers] null and an empty [password]: untouched, so they are left out and the hub keeps its own. [editing]: a saved login. */
    fun input(label: String, hosts: String, username: String, password: String, dropPassword: Boolean, headers: List<Header>?, editing: Boolean): SecurityLoginInput {
        val named = named(headers)
        return SecurityLoginInput(
            label.trim(), SecurityProjects.hostsOf(hosts), username.trim(),
            password = password.ifEmpty { null }, dropPassword = dropPassword,
            headers = if (headers != null && (editing || named.isNotEmpty())) named.associate { it.name to it.value } else null,
        )
    }
}

/** MITRE's names for the weaknesses hunts name most (web cwe.json). One that is not here shows its id alone. */
object CweNames {
    fun of(cwe: String?): String? = cwe?.removePrefix("CWE-")?.toIntOrNull()?.let(NAMES::get)

    private val NAMES = mapOf(
        20 to "Improper Input Validation",
        22 to "Improper Limitation of a Pathname to a Restricted Directory",
        74 to "Improper Neutralization of Special Elements in Output Used by a Downstream Component",
        77 to "Improper Neutralization of Special Elements used in a Command",
        78 to "Improper Neutralization of Special Elements used in an OS Command",
        79 to "Improper Neutralization of Input During Web Page Generation",
        89 to "Improper Neutralization of Special Elements used in an SQL Command",
        94 to "Improper Control of Generation of Code",
        113 to "Improper Neutralization of CRLF Sequences in HTTP Headers",
        125 to "Out-of-bounds Read",
        190 to "Integer Overflow or Wraparound",
        200 to "Exposure of Sensitive Information to an Unauthorized Actor",
        203 to "Observable Discrepancy",
        209 to "Generation of Error Message Containing Sensitive Information",
        269 to "Improper Privilege Management",
        276 to "Incorrect Default Permissions",
        284 to "Improper Access Control",
        285 to "Improper Authorization",
        287 to "Improper Authentication",
        288 to "Authentication Bypass Using an Alternate Path or Channel",
        290 to "Authentication Bypass by Spoofing",
        294 to "Authentication Bypass by Capture-replay",
        295 to "Improper Certificate Validation",
        306 to "Missing Authentication for Critical Functionality",
        307 to "Improper Restriction of Excessive Authentication Attempts",
        311 to "Missing Encryption of Sensitive Data",
        312 to "Cleartext Storage of Sensitive Information",
        319 to "Cleartext Transmission of Sensitive Information",
        321 to "Use of Hard-coded Cryptographic Key",
        327 to "Use of a Broken or Risky Cryptographic Algorithm",
        330 to "Use of Insufficiently Random Values",
        345 to "Insufficient Verification of Data Authenticity",
        346 to "Origin Validation Error",
        347 to "Improper Verification of Cryptographic Signature",
        352 to "Cross-Site Request Forgery",
        362 to "Concurrent Execution using Shared Resource with Improper Synchronization",
        367 to "Time-of-check Time-of-use (TOCTOU) Race Condition",
        384 to "Session Fixation",
        400 to "Uncontrolled Resource Consumption",
        416 to "Use After Free",
        434 to "Unrestricted Upload of File with Dangerous Type",
        444 to "Inconsistent Interpretation of HTTP Requests",
        502 to "Deserialization of Untrusted Data",
        522 to "Insufficiently Protected Credentials",
        532 to "Insertion of Sensitive Information into Log File",
        601 to "URL Redirection to Untrusted Site",
        602 to "Client-Side Enforcement of Server-Side Security",
        611 to "Improper Restriction of XML External Entity Reference",
        639 to "Authorization Bypass Through User-Controlled Key",
        640 to "Weak Password Recovery Mechanism for Forgotten Password",
        668 to "Exposure of Resource to Wrong Sphere",
        732 to "Incorrect Permission Assignment for Critical Resource",
        770 to "Allocation of Resources Without Limits or Throttling",
        787 to "Out-of-bounds Write",
        798 to "Use of Hard-coded Credentials",
        841 to "Improper Enforcement of Behavioral Workflow",
        862 to "Missing Authorization",
        863 to "Incorrect Authorization",
        915 to "Improperly Controlled Modification of Dynamically-Determined Object Attributes",
        918 to "Server-Side Request Forgery",
        942 to "Permissive Cross-domain Security Policy with Untrusted Domains",
        1021 to "Improper Restriction of Rendered UI Layers or Frames",
        1321 to "Improperly Controlled Modification of Object Prototype Attributes",
        1336 to "Improper Neutralization of Special Elements Used in a Template Engine",
        1385 to "Missing Origin Validation in WebSockets",
    )
}
