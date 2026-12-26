package dev.conclave.app.ui.usage

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.conclave.app.ui.common.CompanyName
import dev.conclave.app.ui.common.rememberNow
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.Home
import dev.conclave.client.logic.Limits
import dev.conclave.client.logic.StarterWords
import dev.conclave.client.model.AccountDto
import dev.conclave.client.model.LimitState
import dev.conclave.client.model.LimitWindow

/** Fill colour of a limit: neutral below [warn], amber from it (a used up plan is no error, spec 10.9); dim when stale or unknown. */
@Composable
fun limitColor(used: Int?, stale: Boolean = false, warn: Int = 70): Color {
    val c = Conclave.colors
    return when {
        used == null || stale -> c.fg3
        used >= warn -> c.warn
        else -> c.meterOn
    }
}

/** A row of [segments] ticks filled to [used]%, with a 1dp fg-3 pace tick at [pace] (0..1) when known. */
@Composable
fun TickGauge(used: Int?, pace: Double?, segments: Int, color: Color, modifier: Modifier = Modifier) {
    val off = Conclave.colors.meterOff
    val tick = Conclave.colors.fg3
    Canvas(modifier) {
        val gap = 2.dp.toPx()
        val w = (size.width - gap * (segments - 1)) / segments
        val on = Math.round((used ?: 0) / 100.0 * segments).toInt()
        for (i in 0 until segments) {
            drawRect(if (i < on) color else off, topLeft = Offset(i * (w + gap), 0f), size = Size(w.coerceAtLeast(1f), size.height))
        }
        if (pace != null) {
            val x = (pace * size.width).toFloat().coerceIn(0f, size.width - 1.dp.toPx())
            drawRect(tick, topLeft = Offset(x, -2.dp.toPx()), size = Size(1.dp.toPx(), size.height + 4.dp.toPx()))
        }
    }
}

/**
 * One window (spec A.2): label, a 24-tick gauge with the pace tick and
 * "62% used"; then the reset; then, when the forecast qualifies, "at this
 * pace, full around 14:55 (est.)" in warn. Stale numbers render fg-3.
 */
@Composable
fun LimitRow(w: LimitWindow, full: Boolean, stale: Boolean, now: Long) {
    val c = Conclave.colors
    if (Limits.balance(w)) {
        Text("${Home.windowLabel(w.name)}: ${w.remaining} balance", style = ConclaveType.metaNum, color = c.fg2)
        return
    }
    // a full window whose reset passed starts again with the next message: 0, not 100
    val reset = w.resetsAt
    val used = if (reset != null && reset <= now) 0 else if (full) 100 else Limits.usedOf(w)
    val color = limitColor(used, stale)
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(Home.windowLabel(w.name), style = ConclaveType.meta, color = c.fg2, maxLines = 1, modifier = Modifier.width(88.dp))
            TickGauge(used, Limits.windowPace(w, now).elapsed, 24, color, Modifier.weight(1f).height(8.dp))
            Text(
                used?.let { "$it% used" } ?: "not read yet",
                style = ConclaveType.metaNum,
                color = if (stale || used == null) c.fg3 else if (used >= 70) color else c.fg,
                textAlign = TextAlign.End,
                modifier = Modifier.width(80.dp),
            )
        }
        Limits.resetLine(w, now, full).takeIf { it.isNotEmpty() }?.let { Text(it, style = ConclaveType.meta, color = if (full) c.warn else c.fg3) }
        if (!full && !stale) Limits.forecastLine(w, now)?.let { Text(it, style = ConclaveType.meta, color = c.warn) }
    }
}

/** A live limit state for an account, else one made from what /api/accounts read. */
fun limitOf(a: AccountDto, limits: List<LimitState>): LimitState =
    limits.firstOrNull { it.account == a.id } ?: LimitState(
        provider = if (a.vendor == "gemini") "google" else a.vendor,
        account = a.id,
        label = a.label,
        windows = a.windows,
        updatedAt = a.observedAt ?: 0,
        source = a.windows.firstNotNullOfOrNull { it.source } ?: "api",
    )

/**
 * One plan or key (spec A.2 AccountLimitCard): mark and name, one state
 * word; a [LimitRow] per window in hub order (rate windows only from 50%); a
 * footer with where the numbers came from, the window starter and why the
 * router passed it over. A full window draws the border in warn.
 */
@Composable
fun LimitCard(limit: LimitState, account: AccountDto? = null, next: Boolean = false, skipped: String? = null) {
    val c = Conclave.colors
    val now by rememberNow(30_000)
    val windows = Limits.cardWindows(limit.windows)
    val observed = maxOf(limit.updatedAt, limit.windows.maxOfOrNull { it.observedAt ?: 0L } ?: 0L)
    val stale = Limits.stale(observed, limit.source, now)
    val limited = limit.blocked == true || account?.state == "limited" || account?.state == "budget"
    val full = { w: LimitWindow -> limited && (w.usedPercent ?: 0.0) >= 99 }
    val blocked = windows.any(full)
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        border = if (blocked) BorderStroke(1.dp, c.warn) else null,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                CompanyName(
                    limit.provider,
                    Modifier.weight(1f),
                    // the hub's label names the account already ("Claude Max 20x · Account 2"); else add its id
                    name = limit.account?.takeIf { it.isNotBlank() && !limit.label.contains(it) }?.let { a -> if (limit.label.isBlank()) a else "${limit.label} · $a" } ?: limit.label,
                    size = 16.dp,
                    style = ConclaveType.rowTitle,
                    color = c.fg,
                )
                Spacer(Modifier.width(8.dp))
                if (account != null) {
                    val s = Limits.stateWord(account, next, now)
                    val tone = when (s.tone) {
                        Limits.Tone.SIGNAL -> c.signal
                        Limits.Tone.FAULT -> c.fault
                        Limits.Tone.WARN -> c.warn
                        Limits.Tone.DIM -> c.fg3
                    }
                    Text(s.word, style = ConclaveType.meta, color = tone, maxLines = 1)
                } else if (limit.blocked == true) {
                    Text("Limited", style = ConclaveType.meta, color = c.warn)
                }
            }
            Spacer(Modifier.height(6.dp))
            if (windows.isEmpty()) {
                Text(limit.note ?: "not read yet", style = ConclaveType.meta, color = c.fg3)
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    windows.forEach { w -> LimitRow(w, full(w), stale, now) }
                }
            }
            val ago = Format.relative(observed, now)
            val read = when {
                observed <= 0 -> null
                stale -> "last known, $ago"
                else -> "read $ago from ${sourceName(limit.source)}"
            }
            // the window starter of a plan, read only: it is turned on in the web app's Settings
            val starter = limit.starter?.let { st -> StarterWords.line(st, now) }?.let { "starter: ${it.substringBefore(". ").removeSuffix(".").replaceFirstChar { ch -> ch.lowercaseChar() }}" }
            val footer = listOfNotNull(read, starter, skipped?.let { "passed over: $it" })
            if (footer.isNotEmpty()) {
                Spacer(Modifier.height(6.dp))
                Text(
                    footer.joinToString(" · "),
                    style = ConclaveType.meta,
                    color = when {
                        stale -> c.warn
                        limit.starter?.state == "stopped" -> if (limit.starter?.reason == "429") c.warn else c.fault
                        else -> c.fg3
                    },
                )
            }
        }
    }
}

/** Where limit numbers come from, in words (spec A.2 footer). */
private fun sourceName(source: String): String = when (source) {
    "oauth" -> "usage API"
    "headers" -> "last reply"
    "api" -> "the API"
    "ledger" -> "the ledger"
    else -> source
}
