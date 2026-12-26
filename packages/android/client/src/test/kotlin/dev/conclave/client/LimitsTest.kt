package dev.conclave.client

import dev.conclave.client.logic.Limits
import dev.conclave.client.model.AccountDto
import dev.conclave.client.model.AccountModel
import dev.conclave.client.model.AccountRoute
import dev.conclave.client.model.AccountsStatus
import dev.conclave.client.model.LimitState
import dev.conclave.client.model.LimitWindow
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** Spec #417 E.16-17: windowPace with core's guards, tightestWindow, route order, and a chat's model families. */
class LimitsTest {
    private val h = 3_600_000L
    // a 4 hour window from 0 to 4h
    private fun w(used: Double?, name: String = "5h", kind: String? = "session") = LimitWindow(name = name, usedPercent = used, resetsAt = 4 * h, windowMs = 4 * h, kind = kind)

    @Test
    fun paceTickAtStartMiddleEndAndClamped() {
        assertEquals(0.0, Limits.windowPace(w(10.0), 0).elapsed)
        assertEquals(0.5, Limits.windowPace(w(10.0), 2 * h).elapsed)
        assertEquals(1.0, Limits.windowPace(w(10.0), 4 * h).elapsed)
        assertEquals(0.0, Limits.windowPace(w(10.0), -h).elapsed)
        assertEquals(1.0, Limits.windowPace(w(10.0), 9 * h).elapsed)
    }

    @Test
    fun noForecastWhenAGuardFails() {
        val mid = 2 * h
        assertNull(Limits.windowPace(w(60.0), (0.05 * 4 * h).toLong()).fullAt, "elapsed < 0.1")
        assertNull(Limits.windowPace(w(19.0), mid).fullAt, "used < 20")
        assertNull(Limits.windowPace(w(100.0), mid).fullAt, "used >= 100")
        assertNull(Limits.windowPace(w(80.0, "requests", "rate"), mid).fullAt, "rate")
        assertNull(Limits.windowPace(w(80.0, "budget", "budget"), mid).fullAt, "budget")
        assertNull(Limits.windowPace(w(80.0, "extra usage", "extra"), mid).fullAt, "extra")
        // kind read from the name when the hub left it out
        assertNull(Limits.windowPace(w(80.0, "requests", null), mid).fullAt, "rate by name")
        assertNull(Limits.windowPace(w(40.0), mid).fullAt, "fullAt >= resetsAt")
        assertNull(Limits.windowPace(w(50.0), mid).fullAt, "fullAt == resetsAt")
    }

    @Test
    fun forecastFor50PercentAt25PercentElapsed() {
        val p = Limits.windowPace(w(50.0), h)
        assertEquals(0.25, p.elapsed)
        assertEquals(2 * h, p.fullAt)
    }

    @Test
    fun emptyWithoutLengthOrReset() {
        assertEquals(Limits.Pace(), Limits.windowPace(LimitWindow(name = "5h", usedPercent = 50.0, resetsAt = 4 * h), h))
        assertEquals(Limits.Pace(), Limits.windowPace(LimitWindow(name = "5h", usedPercent = 50.0, windowMs = 4 * h), h))
    }

    @Test
    fun tightestRespectsWhatApplies() {
        val all = LimitWindow(name = "7d", usedPercent = 40.0)
        val opus = LimitWindow(name = "7d opus", usedPercent = 90.0)
        assertEquals(opus, Limits.tightestWindow(listOf(all, opus), "claude-opus-5-5"))
        assertEquals(all, Limits.tightestWindow(listOf(all, opus), "claude-sonnet-5"))
        assertNull(Limits.tightestWindow(emptyList(), "claude-opus-5-5"))
    }

    private val status = AccountsStatus(
        accounts = listOf(
            AccountDto("claude-a", vendor = "anthropic", vendorName = "Claude", state = "limited", models = listOf(AccountModel("claude-opus-5-5", vendor = "anthropic"))),
            AccountDto("claude-b", vendor = "anthropic", vendorName = "Claude", state = "ready"),
            AccountDto("gpt-a", vendor = "openai", vendorName = "ChatGPT", state = "ready", models = listOf(AccountModel("gpt-6", vendor = "openai"))),
            AccountDto("glm-key", vendor = "zai", vendorName = "GLM", kind = "api", provider = "zai"),
        ),
        routes = listOf(
            AccountRoute("openai", order = listOf("gpt-a")),
            AccountRoute("anthropic", order = listOf("claude-b", "claude-a")),
        ),
    )

    @Test
    fun aLimitIsNoErrorAndAnErrorIsNotAlwaysASignOut() {
        val a = AccountDto("a", state = "error", detail = "refresh token expired")
        assertEquals(Limits.StateWord("Signed out", Limits.Tone.FAULT, signedOut = true), Limits.stateWord(a, false, 0))
        assertEquals(Limits.StateWord("Not working", Limits.Tone.FAULT), Limits.stateWord(a.copy(detail = "HTTP 500"), false, 0))
        assertEquals(Limits.Tone.WARN, Limits.stateWord(a.copy(state = "limited", detail = null, until = h), false, 0).tone)
    }

    @Test
    fun limitsSortInRouteOrder() {
        val limits = listOf(
            LimitState("zai", label = "Z.ai headers"),
            LimitState("cliproxy", account = "claude-a", label = "A"),
            LimitState("cliproxy", account = "claude-b", label = "B"),
            LimitState("cliproxy", account = "gpt-a", label = "C"),
        )
        assertEquals(listOf("gpt-a", "claude-b", "claude-a", null), Limits.inRouteOrder(limits, status).map { it.account })
    }

    @Test
    fun chatFamiliesGroupMainAgentsAndFallback() {
        val f = Limits.chatFamilies(listOf("cliproxy/claude-opus-5-5", "cliproxy/gpt-6", "zai/glm-5", "openrouter/unknown"), status)
        assertEquals(listOf("anthropic", "openai", "zai"), f.map { it.vendor })
        // claude-a is limited, so the main model runs on claude-b; nothing else of Claude is ready
        assertEquals(listOf("claude-b" to Limits.Role.MAIN), f[0].accounts.map { it.account.id to it.role })
        assertEquals(listOf("gpt-a" to Limits.Role.AGENT), f[1].accounts.map { it.account.id to it.role })
        assertEquals("glm-key", f[2].accounts.single().account.id)
    }

    @Test
    fun `a CLI login's plan state hides when a plan card covers its vendor`() {
        val accounts = listOf(AccountDto(id = "neu", vendor = "anthropic"), AccountDto(id = "api-openai", vendor = "openai", kind = "api"))
        val limits = listOf(LimitState(provider = "cliproxy", account = "neu"), LimitState(provider = "claude-max"), LimitState(provider = "codex"), LimitState(provider = "zai"))
        assertEquals(listOf("neu", "codex", "zai"), Limits.shownLimits(limits, accounts).map { it.account ?: it.provider })
    }
}
