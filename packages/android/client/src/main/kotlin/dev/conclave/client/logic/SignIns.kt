package dev.conclave.client.logic

import dev.conclave.client.model.AppDto
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

/**
 * Your account, Signed in and Accounts on this phone (web settings/signedin.tsx
 * and lib/people.ts savedAccounts): the account's apps with Sign out, and the
 * other sign ins this phone keeps to switch to.
 */
object SignIns {
    /** A sign in kept to switch back to. [token] and [hubKey] are only ever stored sealed (SecureTokenStore). */
    @Serializable
    data class Saved(
        val url: String,
        val addresses: List<String> = emptyList(),
        val hubName: String? = null,
        val clientId: String? = null,
        val token: String,
        val hubKey: String? = null,
        val accountId: String? = null,
        val accountName: String? = null,
    )

    private val json = Json { ignoreUnknownKeys = true }

    fun encode(list: List<Saved>): String = json.encodeToString(ListSerializer(Saved.serializer()), list)

    fun decode(text: String?): List<Saved> = text?.let { runCatching { json.decodeFromString(ListSerializer(Saved.serializer()), it) }.getOrNull() }.orEmpty()

    /** The same hub and person: a second sign in of theirs replaces the first. */
    fun same(a: Saved, b: Saved): Boolean =
        HubAddresses.same(a.url, b.url) && (if (a.accountId != null && b.accountId != null) a.accountId == b.accountId else a.token == b.token)

    /** [s] kept, newest first, once per hub and person. */
    fun keep(list: List<Saved>, s: Saved): List<Saved> = listOf(s) + list.filterNot { same(it, s) }

    /** "dee on homelab": the person, then the hub. */
    fun label(s: Saved): String {
        val hub = s.hubName?.ifBlank { null } ?: s.url.replace(Regex("^https?://"), "")
        val who = s.accountName?.ifBlank { null }
        return if (who == null) hub else "$who on $hub"
    }

    /** The apps still signed in, the ones connected now first, then by when they were last seen (web lib/apps.ts signedIn). */
    fun signedIn(apps: List<AppDto>): List<AppDto> =
        apps.filter { !it.revoked }.sortedWith(compareByDescending<AppDto> { it.online }.thenByDescending { it.lastSeenAt ?: it.createdAt })

    private val OS = mapOf("linux" to "Linux", "darwin" to "macOS", "win32" to "Windows", "freebsd" to "FreeBSD")

    /** "Android", "iPhone", "Browser", "Desktop app", "Terminal on Linux" (web appKind). */
    fun kind(a: AppDto): String = when (val p = a.platform.orEmpty()) {
        "android" -> "Android"
        "ios" -> "iPhone"
        "web" -> "Browser"
        "desktop" -> "Desktop app"
        else -> OS[p]?.let { "Terminal on $it" } ?: "App"
    }

    /** "Android, online", "Browser, last seen 3h ago". */
    fun line(a: AppDto, ago: (Long) -> String): String =
        kind(a) + ", " + if (a.online) "online" else a.lastSeenAt?.let { "last seen ${ago(it)}" } ?: "not seen yet"
}
