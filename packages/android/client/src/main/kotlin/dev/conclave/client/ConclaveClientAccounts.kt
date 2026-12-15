package dev.conclave.client

import dev.conclave.client.model.AccountsStatus
import dev.conclave.client.model.GatewayKey
import dev.conclave.client.model.SubscriptionsStatus
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.add

// Settings, Accounts (web settings/accounts/AccountsPage.tsx, SPEC §8): the
// same calls as accountsOverview ... useAccountReset, modelDiscovery,
// cpaUpdate, secrets and createApiKey in packages/core/src/client/index.ts.
// Keys and tokens never come back: provider keys show their last 4, model
// API keys their prefix, secrets their first 4 characters at most.

/** GET /api/accounts/overview (core client/accounts.ts AccountsOverview). A member gets their own plans only. */
@Serializable
data class AccountsOverview(
    val summary: AccountsSummary = AccountsSummary(),
    val accounts: AccountsStatus = AccountsStatus(),
    /** Owner only. */
    val cliproxy: CliproxyInfo? = null,
    val providerKeys: List<ProviderKeyPool> = emptyList(),
    /** The owner's model API keys (gateway keys of kind owner). */
    val apiKeys: List<GatewayKey>? = null,
    val alerts: List<AccountAlert> = emptyList(),
)

@Serializable
data class AccountsSummary(val ready: Int = 0, val limited: Int = 0, val attention: Int = 0)

@Serializable
data class CliproxyInfo(
    /** off, builtin or external */
    val mode: String = "off",
    /** off, installing, starting, on or error */
    val state: String = "off",
    val version: String? = null,
    val updater: CpaUpdate? = null,
    val plugins: List<CliproxyPlugin> = emptyList(),
)

@Serializable
data class CliproxyPlugin(val id: String, val name: String = "", val version: String? = null)

@Serializable
data class ProviderKeyPool(val provider: String, val name: String = "", val keys: List<ProviderKey> = emptyList())

/** An open health alert (SPEC §9): reason signin, tos, error, blocked, reset, models, key, probe, plugin or gap. */
@Serializable
data class AccountAlert(val key: String, val account: String? = null, val reason: String = "", val title: String = "", val since: Long = 0)

/** GET /api/cliproxy/update: the built-in CLIProxyAPI's self-update. */
@Serializable
data class CpaUpdate(
    /** stable or off */
    val channel: String = "off",
    val trusted: Boolean = false,
    val running: String? = null,
    val candidate: CpaCandidate? = null,
    /** idle, verifying, staged, swapping, watching, rolledback or failed */
    val phase: String = "idle",
    val badTags: List<String> = emptyList(),
    val lastError: String? = null,
    val lastCheck: Long? = null,
    val canRollback: Boolean = false,
)

@Serializable
data class CpaCandidate(val tag: String, val publishedAt: Long = 0, val url: String = "", val major: Boolean = false)

/** POST /api/accounts/health. */
@Serializable
data class AccountHealthResult(val checked: List<AccountCheck> = emptyList(), val skipped: Int = 0, val note: String? = null)

@Serializable
data class AccountCheck(val account: String, val label: String = "", val ok: Boolean = false, val detail: String? = null)

/** GET/POST /api/models/discover: Find new models. */
@Serializable
data class ModelDiscovery(
    val at: Long? = null,
    val running: Boolean = false,
    val findings: List<ModelFinding> = emptyList(),
    val gone: List<String> = emptyList(),
    val probes: Int = 0,
    val error: String? = null,
)

@Serializable
data class ModelFinding(
    val id: String,
    val account: String? = null,
    val vendor: String = "",
    /** ok, catalog_gap, not_on_plan, needs_newer_cpa or error */
    val probe: String = "error",
    val note: String? = null,
    val firstSeen: Long = 0,
    val checkedAt: Long = 0,
    val research: ModelResearch? = null,
    val waiting: Boolean = false,
)

@Serializable
data class ModelResearch(
    /** update-cpa, add-by-hand or wait */
    val verdict: String = "wait",
    val tag: String? = null,
    val summary: String = "",
    val evidence: List<String> = emptyList(),
    val by: String = "rules",
)

/** A model added by hand to a CLIProxyAPI catalog section, like an existing one. */
@Serializable
data class SubscriptionModelExtra(
    val id: String,
    val vendor: String,
    val like: String = "",
    val name: String? = null,
    val contextWindow: Long? = null,
    val vision: Boolean? = null,
    val reasoning: Boolean? = null,
    val tools: Boolean? = null,
)

@Serializable
data class SubscriptionModelTemplate(val id: String, val vendor: String, val name: String? = null)

@Serializable
data class SubscriptionModelExtras(
    val extras: List<SubscriptionModelExtra> = emptyList(),
    val existingIds: List<String> = emptyList(),
    val templates: List<SubscriptionModelTemplate> = emptyList(),
)

/** One named secret (core config/secret-names.ts SecretInfo): never its value. */
@Serializable
data class SecretInfo(val name: String, val prefix: String? = null, val setAt: Long? = null, val managedBy: String? = null)

@Serializable
private data class SecretList(val values: List<SecretInfo> = emptyList())

// ---------------------------------------------------------------- accounts

suspend fun ConclaveClient.accountsOverview(): AccountsOverview = get(p("api", "accounts", "overview"), AccountsOverview.serializer())

/** The daily health check now: a 1-token call to suspect plans only (owner). */
suspend fun ConclaveClient.checkAccountHealth(): AccountHealthResult =
    sendJson("POST", p("api", "accounts", "health"), null, AccountHealthResult.serializer())

suspend fun ConclaveClient.refreshAccounts(): AccountsStatus = sendJson("POST", p("api", "accounts", "refresh"), null, AccountsStatus.serializer())

/** The order for a vendor (or one model match): first used first. */
suspend fun ConclaveClient.setAccountOrder(vendor: String, order: List<String>, match: String? = null): AccountsStatus = sendJson(
    "PUT", p("api", "accounts", "order"),
    buildJsonObject {
        put("vendor", vendor)
        if (match != null) put("match", match)
        putJsonArray("order") { order.forEach { add(it) } }
    },
    AccountsStatus.serializer(),
)

/** { label?, enabled?, budget?, starter?, refusal? }; a JSON null removes a budget or the window starter. */
suspend fun ConclaveClient.updateAccount(id: String, patch: JsonObject): AccountsStatus =
    sendJson("PATCH", p("api", "accounts", id), patch, AccountsStatus.serializer())

/** Remove a saved plan CLIProxyAPI no longer lists. */
suspend fun ConclaveClient.removeAccount(id: String): AccountsStatus = sendJson("DELETE", p("api", "accounts", id), null, AccountsStatus.serializer())

/** Clear CLIProxyAPI's cooldown so the next call tries this plan. */
suspend fun ConclaveClient.tryAccountNow(id: String): AccountsStatus = sendJson("POST", p("api", "accounts", id, "try"), null, AccountsStatus.serializer())

/** A plan's short name (its CLIProxyAPI prefix); empty removes it. */
suspend fun ConclaveClient.setAccountPrefix(id: String, prefix: String): AccountsStatus =
    sendJson("PUT", p("api", "accounts", id, "prefix"), buildJsonObject { put("prefix", prefix) }, AccountsStatus.serializer())

/** Use one saved ChatGPT reset, after the owner said yes. */
suspend fun ConclaveClient.useAccountReset(id: String, creditId: String? = null): AccountsStatus =
    sendJson("POST", p("api", "accounts", id, "reset"), buildJsonObject { if (creditId != null) put("creditId", creditId) }, AccountsStatus.serializer())

// ---------------------------------------------------------------- models (owner)

suspend fun ConclaveClient.modelDiscovery(): ModelDiscovery = get(p("api", "models", "discover"), ModelDiscovery.serializer())

suspend fun ConclaveClient.discoverModels(): ModelDiscovery = sendJson("POST", p("api", "models", "discover"), buildJsonObject { }, ModelDiscovery.serializer())

/** Install the release the research named. An answer with "confirm" installed nothing: ask, then call again with [confirm]. */
suspend fun ConclaveClient.updateCpaForModel(id: String, confirm: Boolean = false): JsonObject =
    sendJson("POST", p("api", "models", "discover", id, "update"), buildJsonObject { if (confirm) put("confirm", true) }, JsonObject.serializer())

suspend fun ConclaveClient.waitForModel(id: String): ModelDiscovery =
    sendJson("POST", p("api", "models", "discover", id, "wait"), buildJsonObject { }, ModelDiscovery.serializer())

suspend fun ConclaveClient.subscriptionModelExtras(): SubscriptionModelExtras = get(p("api", "subscriptions", "models", "extra"), SubscriptionModelExtras.serializer())

suspend fun ConclaveClient.addSubscriptionModel(extra: SubscriptionModelExtra): SubscriptionModelExtras =
    send("POST", p("api", "subscriptions", "models", "extra"), SubscriptionModelExtra.serializer(), extra, SubscriptionModelExtras.serializer())

suspend fun ConclaveClient.removeSubscriptionModel(vendor: String, id: String): SubscriptionModelExtras =
    sendJson("DELETE", p("api", "subscriptions", "models", "extra", vendor, id), null, SubscriptionModelExtras.serializer())

// ---------------------------------------------------------------- CLIProxyAPI (owner)

suspend fun ConclaveClient.cpaUpdate(): CpaUpdate = get(p("api", "cliproxy", "update"), CpaUpdate.serializer())

/** Install [tag] or the newest stable release now; it goes back on its own when a check fails. */
suspend fun ConclaveClient.updateCpa(tag: String? = null): SubscriptionsStatus =
    sendJson("POST", p("api", "cliproxy", "update"), buildJsonObject { if (tag != null) put("tag", tag) }, SubscriptionsStatus.serializer())

suspend fun ConclaveClient.rollbackCpa(): SubscriptionsStatus = sendJson("POST", p("api", "cliproxy", "rollback"), null, SubscriptionsStatus.serializer())

/** [channel] stable or off; [trust]: install unsigned releases without asking. */
suspend fun ConclaveClient.setCpaChannel(channel: String, trust: Boolean? = null): CpaUpdate = sendJson(
    "PUT", p("api", "cliproxy", "update", "channel"),
    buildJsonObject {
        put("channel", channel)
        if (trust != null) put("trust", trust)
    },
    CpaUpdate.serializer(),
)

/** How the hub reaches CLIProxyAPI: off, builtin, or external with [url]. Empty keys keep the saved ones. */
suspend fun ConclaveClient.setSubscriptions(mode: String, url: String? = null, key: String? = null, managementKey: String? = null): SubscriptionsStatus = sendJson(
    "PUT", p("api", "subscriptions"),
    buildJsonObject {
        put("mode", mode)
        if (url != null) put("url", url)
        if (!key.isNullOrEmpty()) put("key", key)
        if (!managementKey.isNullOrEmpty()) put("managementKey", managementKey)
    },
    SubscriptionsStatus.serializer(),
)

// ---------------------------------------------------------------- secrets

/** Named secrets: the hub's for the owner, a member's own (/api/me/secrets) otherwise. */
suspend fun ConclaveClient.secrets(owner: Boolean): List<SecretInfo> =
    get(if (owner) p("api", "secrets") else p("api", "me", "secrets"), SecretList.serializer()).values

/** Save [value] under [name], or remove it (null). */
suspend fun ConclaveClient.setSecret(owner: Boolean, name: String, value: String?) {
    val v: JsonElement = value?.let(::JsonPrimitive) ?: JsonNull
    if (owner) {
        sendUnit("PUT", p("api", "secrets"), buildJsonObject { put("kind", "values"); put("key", name); put("value", v) })
    } else {
        sendUnit("PUT", p("api", "me", "secrets"), buildJsonObject { put("key", name); put("value", v) })
    }
}

// ---------------------------------------------------------------- model API keys (owner)

/** A model API key's budget (core OwnerKeyInput.budget): unset caps are left out. [maxWindowShare] 0..1. */
data class KeyBudget(val period: String = "day", val maxTokens: Long? = null, val maxRequests: Long? = null, val maxWindowShare: Double? = null, val maxUsd: Double? = null)

/**
 * A model API key (SPEC §4, web api-keys.tsx NewApiKeyDialog); [expires] epoch ms or null for never.
 * [models] null: every plan model. [network]: lan, tailscale or any. The answer carries the key once.
 */
suspend fun ConclaveClient.createApiKey(
    name: String,
    expires: Long?,
    models: List<String>? = null,
    network: List<String> = listOf("tailscale", "lan"),
    budget: KeyBudget = KeyBudget(),
    paidFallback: Boolean = false,
): GatewayKey = sendJson(
    "POST", p("api", "gateway", "keys"),
    buildJsonObject {
        put("name", name)
        put("kind", "owner")
        put("expires", expires?.let(::JsonPrimitive) ?: JsonNull)
        if (models != null) putJsonArray("models") { models.forEach { add(it) } }
        put("budget", buildJsonObject {
            put("period", budget.period)
            budget.maxTokens?.let { put("maxTokens", it) }
            budget.maxRequests?.let { put("maxRequests", it) }
            budget.maxWindowShare?.let { put("maxWindowShare", it) }
            if (paidFallback) budget.maxUsd?.let { put("maxUsd", it) }
        })
        put("paidFallback", paidFallback)
        putJsonArray("network") { network.forEach { add(it) } }
    },
    GatewayKey.serializer(),
)

suspend fun ConclaveClient.pauseGatewayKey(id: String, paused: Boolean): GatewayKey =
    sendJson("PATCH", p("api", "gateway", "keys", id), buildJsonObject { put("paused", paused) }, GatewayKey.serializer())

/** Gateway keys of the given kind: null the plain per-CLI keys, "owner" model API keys. */
fun keysOfKind(keys: List<GatewayKey>, kind: String?): List<GatewayKey> =
    keys.filter { it.kind == kind }.sortedWith(compareBy<GatewayKey> { it.revoked }.thenByDescending { it.createdAt })

/** The fallback lists of a member live on their account (PATCH /api/me); the owner's are the hub's config. */
suspend fun ConclaveClient.saveMemberFallback(limit: Boolean, value: JsonObject) =
    sendUnit("PATCH", p("api", "me"), buildJsonObject { put(if (limit) "usageFallback" else "refusalFallback", value) })
