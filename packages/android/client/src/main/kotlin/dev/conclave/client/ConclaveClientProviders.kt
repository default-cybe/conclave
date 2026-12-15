package dev.conclave.client

import dev.conclave.client.model.SignInStart
import dev.conclave.client.model.SignInStatus
import dev.conclave.client.model.SubscriptionsStatus
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.add

// Provider keys and plan sign-in (Settings, Providers and Subscriptions), the
// same calls as setSecret, subscriptions ... refreshSubscriptionAccount in
// packages/core/src/client/index.ts. Keys go to the hub and never come back:
// the owner's to the hub's secrets, a member's to their own file (the hub
// refuses a member anything but a key for a provider on the hub).

/** Save a provider key ([value]) or remove it (null). */
suspend fun ConclaveClient.setProviderKey(provider: String, value: String?) =
    sendUnit(
        "PUT",
        p("api", "secrets"),
        buildJsonObject {
            put("kind", "providers")
            put("key", provider)
            put("value", value?.let(::JsonPrimitive) ?: JsonNull)
        },
    )

/** One of a provider's keys as the hub shows it (core providers/pooled.ts ProviderKeyDto): never the key, only its last 4 characters. */
@Serializable
data class ProviderKey(val label: String? = null, val last4: String = "", val status: String = "working", val until: Long? = null)

@Serializable
data class ProviderKeys(val keys: List<ProviderKey> = emptyList())

/** The hub's keys for a provider, in the order requests use them (owner only). */
suspend fun ConclaveClient.providerKeys(provider: String): ProviderKeys = get(p("api", "providers", provider, "keys"), ProviderKeys.serializer())

private suspend fun ConclaveClient.editProviderKeys(provider: String, method: String, body: JsonObjectBuilder.() -> Unit): ProviderKeys =
    sendJson(method, p("api", "providers", provider, "keys"), buildJsonObject(body), ProviderKeys.serializer())

/** Add a key at the end, with an optional label. */
suspend fun ConclaveClient.addProviderKey(provider: String, key: String, label: String? = null) = editProviderKeys(provider, "PUT") {
    put("key", key)
    put("add", true)
    if (!label.isNullOrBlank()) put("label", label.trim())
}

/** Replace the key at [index] in place: it keeps its place and, with no new label, its label. */
suspend fun ConclaveClient.replaceProviderKey(provider: String, index: Int, key: String, label: String? = null) = editProviderKeys(provider, "PUT") {
    put("key", key)
    put("index", index)
    if (!label.isNullOrBlank()) put("label", label.trim())
}

@Serializable
data class ProbeResult(val ok: Boolean = false, val models: List<String> = emptyList(), val detail: String? = null)

/** A custom endpoint's models ([type] openai or anthropic), before it is saved. */
suspend fun ConclaveClient.probeProvider(type: String, baseUrl: String, apiKey: String?): ProbeResult = sendJson(
    "POST", p("api", "providers", "probe"),
    buildJsonObject { put("type", type); put("baseUrl", baseUrl); if (!apiKey.isNullOrBlank()) put("apiKey", apiKey) },
    ProbeResult.serializer(),
)

/** One test call to [model] on a custom endpoint. */
suspend fun ConclaveClient.probeProviderModel(type: String, baseUrl: String, apiKey: String?, model: String): ProbeResult = sendJson(
    "POST", p("api", "providers", "probe-model"),
    buildJsonObject { put("type", type); put("baseUrl", baseUrl); if (!apiKey.isNullOrBlank()) put("apiKey", apiKey); put("model", model) },
    ProbeResult.serializer(),
)

/** Remove the key at [index]; the ones after it move up. */
suspend fun ConclaveClient.removeProviderKey(provider: String, index: Int) = editProviderKeys(provider, "PUT") {
    put("key", JsonNull)
    put("index", index)
}

/** Why a custom provider was only partly removed: [keysGone] says which half went. */
class ProviderRemoveError(val keysGone: Boolean, cause: Throwable) : Exception(cause.message, cause)

/**
 * Remove a custom provider (web providers.tsx Remove provider): every key first, then its entry,
 * one after the other. A failed key removal leaves the entry alone, so no live provider loses
 * its keys and no key outlives its entry under an id the next custom provider could reuse.
 */
suspend fun ConclaveClient.removeProvider(provider: String, hasKey: Boolean) {
    if (hasKey) {
        try {
            editProviderKeys(provider, "PUT") { put("key", JsonNull) }
        } catch (e: Exception) {
            throw ProviderRemoveError(keysGone = false, e)
        }
    }
    try {
        updateConfig(buildJsonObject { put("providers", buildJsonObject { put(provider, JsonNull) }) })
    } catch (e: Exception) {
        throw ProviderRemoveError(keysGone = true, e)
    }
}

/** A new order: [order] lists every old index once. */
suspend fun ConclaveClient.orderProviderKeys(provider: String, order: List<Int>) = editProviderKeys(provider, "PATCH") {
    putJsonArray("order") { order.forEach { add(it) } }
}

/** Clear the key's mark so the next request tries it again. */
suspend fun ConclaveClient.retryProviderKey(provider: String, index: Int) = editProviderKeys(provider, "PATCH") {
    put("index", index)
    put("retry", true)
}

/** The providers with a key saved on the hub (secrets.providers) or one from its config or environment (secrets.keyed), from GET /api/config. */
fun providersWithKeys(secrets: JsonElement?): Set<String> {
    val o = secrets as? JsonObject ?: return emptySet()
    return listOf("providers", "keyed").flatMap { k -> (o[k] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull } }.toSet()
}

suspend fun ConclaveClient.subscriptions(): SubscriptionsStatus = get(p("api", "subscriptions"), SubscriptionsStatus.serializer())

/** Run the built-in CLIProxyAPI (the only change a member may make; how the hub reaches another one is the owner's, in the web app). */
suspend fun ConclaveClient.startBuiltinSubscriptions(): SubscriptionsStatus =
    sendJson("PUT", p("api", "subscriptions"), buildJsonObject { put("mode", "builtin") }, SubscriptionsStatus.serializer())

/** Start signing in to a plan: open [SignInStart.url], then poll [signInStatus]. */
suspend fun ConclaveClient.startSignIn(provider: String): SignInStart =
    sendJson("POST", p("api", "subscriptions", "signin"), buildJsonObject { put("provider", provider) }, SignInStart.serializer())

suspend fun ConclaveClient.signInStatus(state: String): SignInStatus = get(p("api", "subscriptions", "signin", state), SignInStatus.serializer())

/** The address the browser bar showed after the provider's localhost redirect failed to load. */
suspend fun ConclaveClient.finishSignIn(state: String, url: String): SignInStatus =
    sendJson("POST", p("api", "subscriptions", "signin", state, "callback"), buildJsonObject { put("url", url) }, SignInStatus.serializer())

suspend fun ConclaveClient.cancelSignIn(state: String): SignInStatus =
    sendJson("DELETE", p("api", "subscriptions", "signin", state), null, SignInStatus.serializer())

suspend fun ConclaveClient.removeSubscriptionAccount(name: String): SubscriptionsStatus =
    sendJson("DELETE", p("api", "subscriptions", "accounts", name), null, SubscriptionsStatus.serializer())

suspend fun ConclaveClient.refreshSubscriptionAccount(name: String): SubscriptionsStatus =
    sendJson("POST", p("api", "subscriptions", "accounts", name, "refresh"), null, SubscriptionsStatus.serializer())
