package dev.conclave.client

import dev.conclave.client.logic.AccountWords
import dev.conclave.client.logic.DeepLink
import dev.conclave.client.logic.Providers
import dev.conclave.client.logic.SerialSaver
import dev.conclave.client.model.AccountDto
import dev.conclave.client.model.AccountModel
import dev.conclave.client.model.AccountResets
import dev.conclave.client.model.AccountRoute
import dev.conclave.client.model.AccountsStatus
import dev.conclave.client.model.GatewayKey
import dev.conclave.client.model.ResetCredit
import dev.conclave.client.model.ResetLast
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** PR #529 review: one test per finding, each failing on the code before its fix. */
class AccountsReviewTest {
    private lateinit var server: MockWebServer

    @BeforeTest
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @AfterTest
    fun tearDown() {
        server.close()
    }

    private fun client() = ConclaveClient(server.url("/").toString(), "t")
    private fun body() = Json.parseToJsonElement(server.takeRequest().body!!.utf8()).jsonObject

    // 1: the hub address and key are quoted for the shell, JSON and TOML they land in
    @Test fun gatewaySnippetQuotesHubAndKey() {
        val hub = "https://h.example/\$(touch /tmp/x)/`id`/'q\""
        val (_, claude) = AccountWords.gatewaySnippet("claude", hub, "cgw_k")
        assertEquals("export ANTHROPIC_BASE_URL='https://h.example/\$(touch /tmp/x)/`id`/'\\''q\"/gw/anthropic'\nexport ANTHROPIC_AUTH_TOKEN='cgw_k'", claude)
        val (_, open) = AccountWords.gatewaySnippet("opencode", hub, "cgw_k")
        val opts = Json.parseToJsonElement(open).jsonObject["provider"]!!.jsonObject["conclave"]!!.jsonObject["options"]!!.jsonObject
        assertEquals("$hub/gw/openai/v1", opts["baseURL"]!!.jsonPrimitive.content)
        val (_, codex) = AccountWords.gatewaySnippet("codex", hub, "cgw_k")
        assertTrue("base_url = \"https://h.example/\$(touch /tmp/x)/`id`/'q\\\"/gw/openai/v1\"" in codex, codex)
        assertTrue("# export CONCLAVE_KEY='cgw_k'" in codex)
    }

    // 2: Change finds its key again by label and last 4, so a move before Save cannot overwrite another key
    @Test fun replaceFollowsTheKeyNotTheIndex() {
        val a = ProviderKey("work", "aaaa")
        val b = ProviderKey("home", "bbbb")
        assertEquals(1, Providers.keyIndex(listOf(b, a), a))
        assertNull(Providers.keyIndex(listOf(b), a))
        assertNull(Providers.keyIndex(listOf(a, a.copy(status = "credit")), a))
    }

    // 3: keys go first; a failed key removal keeps the entry, a failed entry removal says the keys went
    @Test fun removeProviderIsSequencedAndStopsOnKeyFailure() = runBlocking {
        server.enqueue(MockResponse.Builder().code(500).body("""{"error":"disk full"}""").build())
        val e = assertFailsWith<ProviderRemoveError> { client().removeProvider("my-llm", hasKey = true) }
        assertFalse(e.keysGone)
        assertEquals(1, server.requestCount)
        assertEquals("/api/providers/my-llm/keys", server.takeRequest().url.encodedPath)

        server.enqueue(MockResponse.Builder().code(200).body("""{"keys":[]}""").build())
        server.enqueue(MockResponse.Builder().code(500).body("""{"error":"bad"}""").build())
        val e2 = assertFailsWith<ProviderRemoveError> { client().removeProvider("my-llm", hasKey = true) }
        assertTrue(e2.keysGone)
        assertEquals("PUT", server.takeRequest().method)
        val cfg = server.takeRequest()
        assertEquals("PATCH", cfg.method)
        assertEquals("""{"providers":{"my-llm":null}}""", cfg.body!!.utf8())
    }

    // 4: saves run one at a time, a slow older reply never replaces a newer edit, a failure shows the saved list
    @Test fun serialSaverKeepsTheNewestEdit() = runTest {
        val shown = mutableListOf<List<String>>()
        val s = SerialSaver(listOf("a")) { shown += it }
        var running = 0
        var most = 0
        suspend fun call(v: List<String>, wait: Long): List<String> {
            running++
            most = maxOf(most, running)
            delay(wait)
            running--
            return v
        }
        val one = async { s.save(listOf("a", "b")) { call(it, 500) } }
        val two = async { s.save(listOf("a", "b", "c")) { call(it, 10) } }
        one.await()
        two.await()
        assertEquals(1, most)
        assertEquals(listOf("a", "b", "c"), shown.last())
        assertFalse(shown.dropWhile { it != listOf("a", "b", "c") }.any { it == listOf("a", "b") })
        assertFailsWith<IllegalStateException> { s.save(listOf("x")) { error("offline") } }
        assertEquals(listOf("a", "b", "c"), shown.last())
        assertEquals(listOf("a", "b", "c"), s.confirmed)
    }

    // 5: stable but untrusted installs nothing by itself, and the switch sends trust
    @Test fun autoInstallNeedsTrust() = runBlocking {
        assertFalse(AccountWords.autoInstall(CpaUpdate(channel = "stable", trusted = false)))
        assertTrue(AccountWords.autoInstall(CpaUpdate(channel = "stable", trusted = true)))
        assertEquals("Updates by hand, next v8.1.25", AccountWords.updater(CpaUpdate(channel = "stable", trusted = false, candidate = CpaCandidate("v8.1.25"))))
        server.enqueue(MockResponse.Builder().code(200).body("""{"channel":"stable","trusted":true}""").build())
        client().setCpaChannel("stable", trust = true)
        assertEquals("""{"channel":"stable","trust":true}""", server.takeRequest().body!!.utf8())
    }

    // 6: a new model API key carries models, network, budget and paid fallback; the row shows them
    @Test fun apiKeySendsItsLimits() = runBlocking {
        server.enqueue(MockResponse.Builder().code(200).body("""{"id":"k1","name":"n8n","key":"cgw_x"}""").build())
        client().createApiKey("n8n", null, models = listOf("cliproxy/main/*"), network = listOf("tailscale"), budget = KeyBudget("week", maxTokens = 100_000, maxRequests = 50, maxWindowShare = 0.2, maxUsd = 5.0), paidFallback = true)
        val b = body()
        assertEquals(listOf("cliproxy/main/*"), b["models"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals(listOf("tailscale"), b["network"]!!.jsonArray.map { it.jsonPrimitive.content })
        val budget = b["budget"]!!.jsonObject
        assertEquals("week", budget["period"]!!.jsonPrimitive.content)
        assertEquals("50", budget["maxRequests"]!!.jsonPrimitive.content)
        assertEquals("5.0", budget["maxUsd"]!!.jsonPrimitive.content)
        assertEquals("true", b["paidFallback"]!!.jsonPrimitive.content)
        val k = GatewayKey("k", network = listOf("tailscale", "lan"), maxRequests = 50, usedRequests = 3, budgetPeriod = "day", maxWindowShare = 0.2, paidFallback = true, maxUsd = 5.0, usedUsd = 1.5)
        assertEquals("all plan models · Tailscale + LAN", AccountWords.keyScope(k))
        assertEquals("3/50 req per day · 0 tok · max 20% of a window · $1.50/$5", AccountWords.keyUse(k))
    }

    // 7: Use spends the unexpired credit it showed, any member may use theirs, and the answer is read back
    @Test fun resetUsesTheConfirmedCreditAndReadsTheAnswer() {
        val now = 1_000_000L
        val a = AccountDto("p", label = "Pro", resets = AccountResets(how = "api", credits = listOf(ResetCredit("old", expiresAt = now - 1), ResetCredit("new", expiresAt = now + 60_000))))
        assertEquals("new", AccountWords.resetCredit(a, now)?.id)
        assertTrue(AccountWords.canUseReset(a.resets, now))
        assertFalse(AccountWords.canUseReset(AccountResets(how = "api", credits = listOf(ResetCredit("old", expiresAt = now - 1))), now))
        assertEquals("Pro: saved reset none left." to false, AccountWords.resetOutcome("Pro", AccountResets(how = "api", last = ResetLast(now, "no_credit"))))
        assertEquals("ChatGPT said no" to false, AccountWords.resetOutcome("Pro", AccountResets(how = "api", error = "ChatGPT said no")))
        assertEquals("Pro: saved reset used." to true, AccountWords.resetOutcome("Pro", AccountResets(how = "api", last = ResetLast(now, "reset"))))
    }

    // 8: a step offers only its model's vendor, and a new model of another vendor drops the pin
    @Test fun fallbackPinsFollowTheVendor() {
        val s = AccountsStatus(accounts = listOf(
            AccountDto("c1", vendor = "anthropic", models = listOf(AccountModel("claude-opus-5", vendor = "anthropic"))),
            AccountDto("o1", vendor = "openai", models = listOf(AccountModel("gpt-6", vendor = "openai"))),
        ))
        assertEquals(listOf("c1"), AccountWords.fallbackAccounts("cliproxy/claude-opus-5", s).map { it.id })
        val pinned = JsonObject(mapOf("model" to JsonPrimitive("cliproxy/claude-opus-5"), "account" to JsonPrimitive("c1")))
        assertNull(AccountWords.fallbackWithModel(pinned, "cliproxy/gpt-6", s)["account"])
        assertEquals("c1", AccountWords.fallbackWithModel(pinned, "cliproxy/claude-opus-5", s)["account"]!!.jsonPrimitive.content)
    }

    // 9: a custom endpoint without a key still has a row
    @Test fun keylessCustomProviderIsListed() {
        assertEquals(listOf("my-llm"), Providers.keyedRows(emptySet(), setOf("my-llm", "cliproxy", "claude-code")))
    }

    // 10: per-model orders show with their accounts, apart from the vendor order
    @Test fun perModelOrdersAreListed() {
        val s = AccountsStatus(
            accounts = listOf(AccountDto("a", vendor = "anthropic"), AccountDto("b", vendor = "anthropic")),
            routes = listOf(AccountRoute("anthropic", order = listOf("a", "b")), AccountRoute("anthropic", match = "claude-opus-*", order = listOf("b", "a", "gone"))),
        )
        val pm = AccountWords.perModel(s)
        assertEquals(listOf("claude-opus-*"), pm.map { it.first.match })
        assertEquals(listOf("b", "a"), pm[0].second.map { it.id })
    }

    // 11: the web's ids, old pages and Accounts cards open the right phone page for the role
    @Test fun settingsLinksMapWebAliasesAndCards() {
        assertEquals(DeepLink.Settings("refusal-fallback"), DeepLink.parse("/settings/refusal"))
        assertEquals(DeepLink.Settings("limit-fallback"), DeepLink.parse("https://hub.example/settings/usage"))
        val subs = DeepLink.parse("/settings/subscriptions") as DeepLink.Settings
        assertEquals("accounts", subs.route(isOwner = true))
        assertEquals("subscriptions", subs.route(isOwner = false))
        assertEquals("providers", (DeepLink.parse("conclave://settings/providers") as DeepLink.Settings).route(true))
        assertEquals(DeepLink.Settings("accounts", "sign-in"), DeepLink.parse("/settings/accounts#sign-in"))
        assertEquals("subscriptions", (DeepLink.parse("conclave://settings/accounts#sign-in") as DeepLink.Settings).route(true))
        assertEquals("accounts", DeepLink.Settings("accounts").route(false))
    }
}
