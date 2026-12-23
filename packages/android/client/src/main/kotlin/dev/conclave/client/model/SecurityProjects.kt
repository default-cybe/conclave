package dev.conclave.client.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

// Security projects (packages/core/src/client/security-projects.ts). A project is one target: a hunt
// folder on a device, and every Security session of the account in it.

@Serializable
data class SecurityProject(
    val id: String,
    val name: String = "",
    val device: String = "",
    val cwd: String = "",
    /** What every chat of the project is told first. */
    val brief: String = "",
    /** Id of the mail account its chats sign test accounts up with; empty for none, null from a hub without test inboxes. */
    val inbox: String? = null,
    val archived: Boolean = false,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
)

/** A row of GET /api/security/projects: the project and its counts over every chat. */
@Serializable
data class SecurityProjectItem(
    val id: String,
    val name: String = "",
    val device: String = "",
    val cwd: String = "",
    val archived: Boolean = false,
    val sessions: Int = 0,
    val running: Int = 0,
    val confirmed: Int = 0,
    val partial: Int = 0,
    val entries: Int = 0,
    val lastAt: Long = 0,
)

@Serializable
data class SecurityProjectList(val items: List<SecurityProjectItem> = emptyList())

/** POST /api/security/projects. An existing scope.yaml in the folder is never changed. */
@Serializable
data class SecurityProjectInput(
    val name: String,
    val device: String,
    val cwd: String,
    val brief: String? = null,
    val inScope: List<String> = emptyList(),
    val outOfScope: List<String> = emptyList(),
)

/** PATCH /api/security/projects/:id; null is left out. [updatedAt] is that of the copy the change was made from. */
@Serializable
data class SecurityProjectPatch(
    val name: String? = null,
    val brief: String? = null,
    val inbox: String? = null,
    val archived: Boolean? = null,
    val updatedAt: Long? = null,
)

/** scope.yaml as the hub reads it. [state]: ok, none (no file), bad ([why]) or offline (the device cannot be read now). */
@Serializable
data class SecurityScope(
    val state: String = "none",
    val why: String = "",
    val inScope: List<String> = emptyList(),
    val outOfScope: List<String> = emptyList(),
    val lab: List<String> = emptyList(),
    val expires: String? = null,
)

/** One hunt class swept; [checked] under [sites] is a partial sweep. */
@Serializable
data class SecuritySweep(val huntClass: String = "", val sites: Int = 0, val checked: Int = 0, val leads: Int = 0, val sessionId: String = "", val at: Long = 0)

@Serializable
data class SecurityProjectSession(val id: String, val title: String = "", val status: String = "", val model: String = "", val createdAt: Long = 0, val updatedAt: Long = 0, val findings: Int = 0)

@Serializable
data class SurfaceEntry(val entry: String = "", val where: String = "")

/** The entry points one hunt's recon mapped. */
@Serializable
data class ReviewSurface(val sessionId: String = "", val createdAt: Long = 0, val entries: List<SurfaceEntry> = emptyList())

/** The newest test of one entry point for one weakness as one role ('' for no login). [result]: vulnerable, unclear, blocked or clean. */
@Serializable
data class SecurityTest(val entry: String = "", val weakness: String = "", val role: String = "", val result: String = "unclear", val evidence: String = "", val sessionId: String = "", val at: Long = 0)

/** A retest of the finding or bug [subject]. [result]: still, fixed or unclear. */
@Serializable
data class SecurityRetest(val id: String = "", val subject: String = "", val result: String = "unclear", val evidence: String = "", val sessionId: String = "", val at: Long = 0)

/** A role login as the hub shows it: the names of its headers and whether a password is saved, never a value. */
@Serializable
data class SecurityLogin(val id: String, val label: String = "", val hosts: List<String> = emptyList(), val username: String = "", val headers: List<String> = emptyList(), val password: Boolean = false, val updatedAt: Long = 0)

/** A row of the Bug dashboard. [severity]: critical, high, medium, low or unknown. */
@Serializable
data class SecurityBug(
    val id: String,
    val title: String = "",
    val target: String = "",
    val vendor: String = "",
    val status: String = "",
    val severity: String = "unknown",
    val cvss: Double? = null,
    val cwe: String = "",
    val ref: String = "",
    /** https only, or ''. */
    val url: String = "",
    /** YYYY-MM-DD, or ''. */
    val reportedAt: String = "",
    val reward: String = "",
    val note: String = "",
)

/** GET /api/bugs: the caller's own. */
@Serializable
data class SecurityBugList(val items: List<SecurityBug> = emptyList())

/** GET /api/security/projects/:id. [tests], [retests] and [logins] are null from a hub that does not send them. */
@Serializable
data class SecurityProjectDetail(
    val project: SecurityProject,
    val scope: SecurityScope = SecurityScope(),
    val sessions: List<SecurityProjectSession> = emptyList(),
    val findings: List<ReviewRow> = emptyList(),
    /** The hub has more findings than it sent. */
    val more: Boolean = false,
    val surface: List<ReviewSurface> = emptyList(),
    val sweeps: List<SecuritySweep> = emptyList(),
    val bugs: List<SecurityBug> = emptyList(),
    val tests: List<SecurityTest>? = null,
    val retests: List<SecurityRetest>? = null,
    val logins: List<SecurityLogin>? = null,
)

/**
 * A login to save. Not a data class and not @Serializable: its values are
 * secrets, and neither toString nor a crash report may show one.
 */
class SecurityLoginInput(
    val label: String,
    val hosts: List<String>,
    val username: String,
    private val password: String?,
    private val dropPassword: Boolean,
    private val headers: Map<String, String>?,
) {
    /** The request body. An untouched password or header list is left out, so the hub keeps its own; a null password removes it. */
    internal fun body(): JsonObject = JsonObject(
        buildMap<String, JsonElement> {
            put("label", JsonPrimitive(label))
            put("hosts", JsonArray(hosts.map(::JsonPrimitive)))
            put("username", JsonPrimitive(username))
            if (password != null) put("password", JsonPrimitive(password)) else if (dropPassword) put("password", JsonNull)
            if (headers != null) put("headers", JsonObject(headers.mapValues { JsonPrimitive(it.value) }))
        },
    )
}

/** An account of GET /api/pim, only what the test inbox needs; [mail]: it is used for mail. */
@Serializable
data class MailAccount(val id: String, val label: String = "", val mail: Boolean = false)

@Serializable
data class MailAccounts(val accounts: List<MailAccount> = emptyList())
