package dev.conclave.client.model

import kotlinx.serialization.Serializable

// GET /api/accounts: mirrors packages/core/src/client/accounts.ts AccountsStatus, only the
// fields the Usage page and the chat's limits read (route order, state, next call).

@Serializable
data class AccountsStatus(
    val accounts: List<AccountDto> = emptyList(),
    val routes: List<AccountRoute> = emptyList(),
    val now: List<AccountNow> = emptyList(),
)

@Serializable
data class AccountDto(
    val id: String,
    val label: String = "",
    /** Model family: anthropic, openai, gemini... */
    val vendor: String = "",
    /** "Claude", "ChatGPT", "Gemini". */
    val vendorName: String = "",
    /** subscription or api */
    val kind: String = "subscription",
    /** api: the provider id that holds the key. */
    val provider: String? = null,
    /** "Max 20x", "Pro", "API key". */
    val plan: String? = null,
    val enabled: Boolean = true,
    /** ready, unknown, limited, cooldown, budget, paused or error */
    val state: String = "unknown",
    val until: Long? = null,
    val windows: List<LimitWindow> = emptyList(),
    val models: List<AccountModel> = emptyList(),
    /** A plan's short name: the prefix of its model ids (neu/claude-opus-5-5). */
    val prefix: String? = null,
    val cooldowns: List<AccountCooldown> = emptyList(),
    val observedAt: Long? = null,
    /** subscription: CLIProxyAPI no longer lists its sign-in. */
    val gone: Boolean = false,
)

@Serializable
data class AccountModel(val id: String, val name: String = "", val vendor: String? = null)

@Serializable
data class AccountCooldown(val model: String? = null, val reason: String = "", val until: Long = 0)

@Serializable
data class AccountRoute(
    val vendor: String,
    val vendorName: String = "",
    /** "claude-opus-*" or an exact id; null: the vendor's default order. */
    val match: String? = null,
    /** Account ids, first used first. */
    val order: List<String> = emptyList(),
)

@Serializable
data class AccountNow(
    val vendor: String,
    val vendorName: String = "",
    /** Null when no account can take a call. */
    val account: String? = null,
    val skipped: List<AccountSkip> = emptyList(),
    /** Every account is blocked: when the first one opens again. */
    val until: Long? = null,
)

@Serializable
data class AccountSkip(val account: String, val reason: String = "")
