package dev.conclave.client.model

import kotlinx.serialization.Serializable

// GET /api/accounts: mirrors packages/core/src/client/accounts.ts AccountsStatus, the
// fields the Usage page, the chat's limits and Settings, Accounts read.

@Serializable
data class AccountsStatus(
    val accounts: List<AccountDto> = emptyList(),
    val routes: List<AccountRoute> = emptyList(),
    val now: List<AccountNow> = emptyList(),
    val refreshedAt: Long? = null,
    /** Short names, pause in CLIProxyAPI and Try now need its management key. */
    val management: Boolean = false,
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
    val email: String? = null,
    /** "Max 20x", "Pro", "API key". */
    val plan: String? = null,
    val enabled: Boolean = true,
    /** ready, unknown, limited, cooldown, budget, paused or error */
    val state: String = "unknown",
    /** Why it is not ready, in words. */
    val detail: String? = null,
    val until: Long? = null,
    val windows: List<LimitWindow> = emptyList(),
    val models: List<AccountModel> = emptyList(),
    /** A plan's short name: the prefix of its model ids (neu/claude-opus-5-5). */
    val prefix: String? = null,
    /** "Use when a model refuses". */
    val refusal: Boolean = false,
    /** Daybreak failed: its sign-in did not use the account's hardware key. */
    val hardwareKey: Boolean = false,
    val budget: AccountBudget? = null,
    val cooldowns: List<AccountCooldown> = emptyList(),
    val observedAt: Long? = null,
    /** subscription: CLIProxyAPI no longer lists its sign-in. */
    val gone: Boolean = false,
    val starter: AccountStarterState? = null,
    val resets: AccountResets? = null,
)

/** An API key's spend cap and what it spent this period. */
@Serializable
data class AccountBudget(
    val usd: Double = 0.0,
    val period: String? = null,
    val spentUsd: Double = 0.0,
    val periodEnd: Long? = null,
    val resetDay: Int? = null,
    val resetHour: Int? = null,
    val tz: String? = null,
    val warnAt: Int? = null,
    val hardStop: Boolean? = null,
)

/** The window starter: one tiny call when a plan's window resets, so the next one starts early. */
@Serializable
data class AccountStarterState(
    val enabled: Boolean = false,
    val start: String = "07:00",
    val end: String = "22:30",
    /** off, waiting, never, setup, scheduled, checking, stopped or paused */
    val state: String = "off",
    val nextAt: Long? = null,
    val reason: String? = null,
)

/** Saved resets (ChatGPT credits): how a plan's limit can be reset. */
@Serializable
data class AccountResets(
    /** api: the hub can use one; link: in the vendor's app; none */
    val how: String = "none",
    val link: String? = null,
    val available: Int? = null,
    val credits: List<ResetCredit> = emptyList(),
    val note: String? = null,
    val error: String? = null,
    val busy: Boolean = false,
    val pending: Boolean = false,
    /** Used on its own when every plan of the vendor is blocked (Reset policy: Use). */
    val auto: Boolean = false,
    val warning: String? = null,
    /** The last use: code reset, nothing_to_reset, no_credit, already_redeemed or failed. */
    val last: ResetLast? = null,
)

@Serializable
data class ResetLast(val at: Long = 0, val code: String = "", val auto: Boolean = false)

@Serializable
data class ResetCredit(val id: String, val title: String? = null, val expiresAt: Long? = null)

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
