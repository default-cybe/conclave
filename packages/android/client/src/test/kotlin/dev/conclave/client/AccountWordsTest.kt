package dev.conclave.client

import dev.conclave.client.logic.AccountWords
import dev.conclave.client.logic.Providers
import dev.conclave.client.model.AccountDto
import dev.conclave.client.model.AccountResets
import dev.conclave.client.model.AccountRoute
import dev.conclave.client.model.AccountsStatus
import dev.conclave.client.model.ResetCredit
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class AccountWordsTest {
    private fun json(s: String) = Json.parseToJsonElement(s) as JsonObject

    @Test fun summaryLeavesOutZeros() {
        assertEquals("6 ready", AccountWords.summary(AccountsSummary(6, 0, 0)))
        assertEquals("6 ready · 1 limited · 1 needs attention", AccountWords.summary(AccountsSummary(6, 1, 1)))
        assertEquals("2 ready · 2 issues", AccountWords.summary(AccountsSummary(2, 0, 2), short = true))
    }

    @Test fun vendorsFollowRouteOrder() {
        val s = AccountsStatus(
            accounts = listOf(AccountDto("a", vendor = "openai", vendorName = "ChatGPT"), AccountDto("b", vendor = "anthropic", vendorName = "Claude"), AccountDto("c", vendor = "anthropic")),
            routes = listOf(AccountRoute(vendor = "anthropic", order = listOf("c", "b")), AccountRoute(vendor = "openai", order = listOf("a"))),
        )
        val v = AccountWords.vendors(s)
        assertEquals(listOf("Claude", "ChatGPT"), v.map { it.first })
        assertEquals(listOf("c", "b"), v[0].second.map { it.id })
        assertEquals(listOf("b", "c"), AccountWords.moved(AccountWords.orderOf(s, "anthropic"), 0, 1))
        assertNull(AccountWords.moved(listOf("x"), 0, 1))
    }

    @Test fun resetsInWords() {
        assertEquals("2 saved resets", AccountWords.resets(AccountResets(how = "api", credits = listOf(ResetCredit("1"), ResetCredit("2")))))
        assertEquals("resets: use in app", AccountWords.resets(AccountResets(how = "link")))
        assertNull(AccountWords.resets(AccountResets(how = "none")))
        assertEquals("Reset policy: Use", AccountWords.resetPolicy(AccountResets(how = "api", auto = true)))
    }

    @Test fun updateConfirmReadsWhy() {
        assertNull(AccountWords.updateConfirm(json("""{"ok":true}""")))
        assertEquals("Install v8.2.0? It is under 24 hours old.", AccountWords.updateConfirm(json("""{"confirm":{"tag":"v8.2.0","major":false,"why":["It is under 24 hours old."]}}""")))
    }

    @Test fun deltaAndFallback() {
        assertEquals("up 50% on the range before", AccountWords.delta(3.0, 2.0))
        assertEquals("same as before", AccountWords.delta(2.0, 2.0))
        assertNull(AccountWords.delta(1.0, null))
        assertEquals("openai/gpt-6", AccountWords.limitFallback(json("""{"limitFallback":{"enabled":true,"models":["bad","openai/gpt-6"]}}""")))
        assertNull(AccountWords.limitFallback(json("""{"limitFallback":{"enabled":false,"models":["openai/gpt-6"]}}""")))
    }

    @Test fun secretNamesAndCustomIds() {
        assertNull(AccountWords.secretNameError("gh-token", emptyList()))
        assertEquals("gh exists. Use Replace on its row.", AccountWords.secretNameError("gh", listOf("gh")))
        assertEquals("Use 1 to 64 lowercase letters, digits, dots, dashes and underscores.", AccountWords.secretNameError("Bad Name", emptyList()))
        assertEquals("my-llm", Providers.customId("My LLM!", emptyList()))
        assertEquals("openai-2", Providers.customId("openai", emptyList()))
        assertEquals("Give it a name.", Providers.customProblem("", "https://x"))
        assertNull(Providers.customProblem("x", "https://api.example.com/v1"))
    }

    @Test fun overviewDecodes() {
        val o = ConclaveJson.decodeFromString(AccountsOverview.serializer(), """{"summary":{"ready":1,"limited":0,"attention":1},"accounts":{"accounts":[{"id":"a","resets":{"how":"api","available":1,"credits":[],"auto":false}}],"routes":[],"now":[]},"cliproxy":{"mode":"builtin","state":"on","version":"8.1.23","updater":{"channel":"stable","trusted":false,"phase":"idle","badTags":[],"canRollback":true,"candidate":{"tag":"v8.1.25","publishedAt":1,"url":"","major":false}},"plugins":[]},"providerKeys":[],"alerts":[{"key":"k","reason":"tos","title":"Sign in again","since":1}]}""")
        assertEquals("CLIProxyAPI 8.1.23, v8.1.25 ready", AccountWords.cpa(o.cliproxy))
        // stable but untrusted: nothing installs by itself (updater.ts)
        assertEquals("Updates by hand, next v8.1.25", AccountWords.updater(o.cliproxy?.updater))
        assertEquals(1, o.accounts.accounts[0].resets?.available)
    }
}
