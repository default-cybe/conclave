@file:OptIn(ExperimentalMaterial3Api::class, FlowPreview::class)

package dev.conclave.app.ui.usage

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.HubViewModel
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.MessagesEffect
import dev.conclave.app.ui.common.ModelName
import dev.conclave.app.ui.common.SectionHeader
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.rememberNow
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.motion.RollText
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.ConclaveApiException
import dev.conclave.client.logic.ApiValue
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.Limits
import dev.conclave.client.logic.ChatUsageWords
import dev.conclave.client.model.ChatUsage
import dev.conclave.client.model.LimitState
import dev.conclave.client.model.UsageByChat
import androidx.compose.foundation.clickable
import dev.conclave.client.model.UsageBucket
import dev.conclave.client.model.UsageSummary
import dev.conclave.client.model.UsageRecord
import androidx.compose.runtime.LaunchedEffect
import java.time.LocalDate
import java.time.ZoneId
import java.util.TimeZone
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch

/** [days] 0 is Today: from local midnight, drawn per hour. */
enum class UsageRange(val label: String, val days: Int) { TODAY("Today", 0), WEEK("7d", 7), MONTH("30d", 30), QUARTER("90d", 90) }

/** The breakdown's switch (spec A.5). */
enum class UsageBy(val label: String) { MODEL("Model"), ACCOUNT("Account"), SOURCE("Source"), PURPOSE("Purpose"), DEVICE("Device") }

class UsageViewModel(hub: HubRepository) : HubViewModel(hub) {
    val range = MutableStateFlow(UsageRange.MONTH)
    val by = MutableStateFlow(UsageBy.MODEL)
    val summary = MutableStateFlow<UsageSummary?>(null)
    /** The range before, for "up 12% on the range before" (web SpendCards delta). */
    val prev = MutableStateFlow<UsageSummary?>(null)
    /** The first model of the limit fallback list when it is on: the blocked line names it. */
    val fallback = MutableStateFlow<String?>(null)
    /** By chat: "all", "f:<family>" or "a:<account id>" (the web's filter). */
    val chatFilter = MutableStateFlow("all")
    val byChat = MutableStateFlow<UsageByChat?>(null)
    private var bounds = 0L to 0L
    val refreshing = MutableStateFlow(false)

    init {
        // the first load comes from the screen's resume; this reloads after new calls, once per burst
        viewModelScope.launch { hub.usageRecorded.drop(1).debounce(2_000).collect { refresh() } }
    }

    fun setRange(r: UsageRange) {
        range.value = r
        refresh()
    }

    /**
     * [force]: after the stored values show, the hub re-reads plan usage (POST /api/limits/refresh),
     * then the summaries load again so they include the log records that re-read imported.
     */
    fun refresh(force: Boolean = false) {
        viewModelScope.launch {
            refreshing.value = true
            try {
                load()
            } finally {
                refreshing.value = false
            }
            // the re-read can take 8s or more (it reads every machine's logs), so it runs after the spinner stops
            if (force && forceLimits()) load()
        }
    }

    private suspend fun load() {
        val now = System.currentTimeMillis()
        // Same sign as JavaScript's Date.getTimezoneOffset().
        val tzOffset = -TimeZone.getDefault().getOffset(now) / 60_000
        val r = range.value
        val from = if (r == UsageRange.TODAY) LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli() else now - r.days * 86_400_000L
        bounds = from to now
        coroutineScope {
            listOf(
                // chats after the summary: a family filter needs this range's models
                async {
                    part<UsageSummary>({ summary.value = it }) { hub.api { it.usage(from = from, to = now, tzOffset = tzOffset) } }
                    loadChats()
                },
                async { part<List<LimitState>>({ hub.limits.value = it }) { hub.api { it.limits() } } },
                async { hub.loadAccounts() },
                async { part<UsageSummary>({ prev.value = it }) { hub.api { it.usage(from = 2 * from - now, to = from - 1, tzOffset = tzOffset) } } },
                async { fallback.value = runCatching { dev.conclave.client.logic.AccountWords.limitFallback(hub.api { it.config() }.config["models"] as? kotlinx.serialization.json.JsonObject) }.getOrNull() },
            ).awaitAll()
        }
    }

    fun setChatFilter(f: String) {
        chatFilter.value = f
        viewModelScope.launch { loadChats() }
    }

    private suspend fun loadChats() {
        // a family this range never used shows All, never all chats under the family's chip
        val models = ChatUsageWords.modelsFor(chatFilter.value, summary.value?.byModel.orEmpty())
        if (chatFilter.value.startsWith("f:") && models == null) chatFilter.value = "all"
        val f = chatFilter.value
        val account = if (f.startsWith("a:")) f.drop(2) else null
        part<UsageByChat>({ byChat.value = it }) { hub.api { it.usageByChat(from = bounds.first, to = bounds.second, models = models, account = account) } }
    }

    /** True when the hub re-read the limits. A member gets 403 (the re-read is admin only) and keeps the stored values quietly. */
    private suspend fun forceLimits(): Boolean = try {
        hub.limits.value = hub.api { it.refreshLimits() }
        true
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        if (!(e is ConclaveApiException && e.status == 403)) say(errorText(e))
        false
    }

    /** One read of refresh(): a failure keeps the earlier value and says why, the other reads go on. */
    private suspend fun <T> part(set: (T) -> Unit, call: suspend () -> T) {
        try {
            set(call())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            say(errorText(e))
        }
    }

    fun refreshLimits() = action("Limits refreshed") {
        hub.limits.value = hub.api { it.refreshLimits() }
        hub.loadAccounts()
    }
}

/** Limits first, then Spend for the range, its chart and one breakdown (spec #417 A, same order as the web). */
@Composable
fun UsageScreen(onBack: (() -> Unit)? = null, onOpenSession: (String) -> Unit = {}, onOpenCachePolicy: (() -> Unit)? = null) {
    val hub = LocalAppContainer.current.hub
    val vm: UsageViewModel = viewModel { UsageViewModel(hub) }
    val summary by vm.summary.collectAsStateWithLifecycle()
    val range by vm.range.collectAsStateWithLifecycle()
    val breakdown by vm.by.collectAsStateWithLifecycle()
    val refreshing by vm.refreshing.collectAsStateWithLifecycle()
    val chats by vm.byChat.collectAsStateWithLifecycle()
    val chatFilter by vm.chatFilter.collectAsStateWithLifecycle()
    val limits by hub.limits.collectAsStateWithLifecycle()
    val accounts by hub.accounts.collectAsStateWithLifecycle()
    val devices by hub.devices.collectAsStateWithLifecycle()
    val prev by vm.prev.collectAsStateWithLifecycle()
    val fallback by vm.fallback.collectAsStateWithLifecycle()
    val sessions by hub.sessions.collectAsStateWithLifecycle()
    val me by hub.me.collectAsStateWithLifecycle()
    val snackbar = rememberToasts()
    MessagesEffect(vm.messages, snackbar)
    // first open and every return to the app: read the latest numbers
    LifecycleResumeEffect(Unit) {
        vm.refresh()
        onPauseOrDispose { }
    }
    val c = Conclave.colors
    val now by rememberNow(30_000)

    Scaffold(
        topBar = {
            TopBar("Usage", onBack = onBack, actions = {
                IconButton(onClick = { vm.refreshLimits() }, modifier = Modifier.size(48.dp)) { Icon(Icons.Outlined.Refresh, contentDescription = "Refresh limits", tint = Conclave.colors.fg2) }
            })
        },
        snackbarHost = { ToastHost(snackbar) },
    ) { padding ->
        PullToRefreshBox(isRefreshing = refreshing, onRefresh = { vm.refresh(force = true) }, modifier = Modifier.padding(padding).fillMaxSize()) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
                if (limits.isNotEmpty()) {
                    val newest = limits.maxOfOrNull { it.updatedAt } ?: 0L
                    val updated: (@Composable () -> Unit)? = if (newest > 0) ({ Text("Updated ${Format.relative(newest, now)}", style = ConclaveType.meta, color = c.fg3) }) else null
                    SectionHeader("Limits", trailing = updated)
                    val status = accounts
                    // a vendor with no account that can take a call: one line above the cards (spec A.2)
                    status?.now?.filter { it.account == null }?.forEach { n ->
                        val until = n.until?.let { " until ${Limits.resetWords(it, now)}" }.orEmpty()
                        val then = fallback?.let { " Calls go to $it." } ?: " Calls wait for the reset."
                        Text("No ${n.vendorName.ifBlank { n.vendor }} plan can take a call$until.$then", style = ConclaveType.meta, color = if (n.until != null) c.warn else c.fault, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
                    }
                    Limits.inRouteOrder(Limits.shownLimits(limits, status?.accounts.orEmpty()), status).forEach { l ->
                        val a = status?.accounts?.firstOrNull { it.id == l.account }
                        val route = a?.let { acc -> status?.now?.firstOrNull { it.vendor == acc.vendor } }
                        LimitCard(l, a, next = a != null && route?.account == a.id, skipped = route?.skipped?.firstOrNull { it.account == l.account }?.reason)
                    }
                }
                SectionHeader("Spend")
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    UsageRange.entries.forEach { r ->
                        FilterChip(selected = r == range, onClick = { vm.setRange(r) }, label = { Text(r.label) })
                    }
                }
                val s = summary
                if (s != null) {
                    SpendCards(s, prev)
                    // the owner's cache lifetime (Settings, Defaults, Prompt cache), next to the hit rate
                    if (me?.isOwner == true && onOpenCachePolicy != null) {
                        TextButton(onClick = onOpenCachePolicy, modifier = Modifier.padding(horizontal = 4.dp)) { Text("Prompt cache settings") }
                    }
                    CostChart(if (range == UsageRange.TODAY && s.byHour.isNotEmpty()) s.byHour else s.byDay)
                    SectionHeader("Breakdown")
                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        UsageBy.entries.forEach { b ->
                            FilterChip(selected = b == breakdown, onClick = { vm.by.value = b }, label = { Text(b.label) })
                        }
                    }
                    val rows = when (breakdown) {
                        UsageBy.MODEL -> s.byModel
                        UsageBy.ACCOUNT -> s.byAccount
                        UsageBy.SOURCE -> s.bySource
                        UsageBy.PURPOSE -> s.byPurpose
                        UsageBy.DEVICE -> s.byDevice
                    }
                    val name: (String) -> String = { key ->
                        when (breakdown) {
                            UsageBy.ACCOUNT -> accounts?.accounts?.firstOrNull { it.id == key }?.label?.ifBlank { null } ?: key
                            UsageBy.DEVICE -> devices.firstOrNull { it.id == key }?.name?.ifBlank { null } ?: key
                            else -> key
                        }.ifBlank { "Other" }
                    }
                    Breakdown(rows, asModel = breakdown == UsageBy.MODEL, name = name)
                    SectionHeader("By chat")
                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        val accountName = { id: String -> accounts?.accounts?.firstOrNull { it.id == id }?.label?.ifBlank { null } ?: id }
                        (listOf("all" to "All") + ChatUsageWords.families(s.byModel).keys.map { "f:$it" to it } + s.byAccount.filter { it.key.isNotBlank() }.map { "a:${it.key}" to accountName(it.key) }).forEach { (v, label) ->
                            FilterChip(selected = v == chatFilter, onClick = { vm.setChatFilter(v) }, label = { Text(label) })
                        }
                    }
                    ByChat(chats, now, onOpenSession)
                    // where a limit, a refusal or a dead model moved a task (web AutoSwitches)
                    val switches = dev.conclave.client.logic.AccountWords.autoSwitches(sessions, now - range.days.coerceAtLeast(1) * 86_400_000L, now)
                    if (switches.isNotEmpty()) {
                        SectionHeader("Automatic switches")
                        switches.forEach { w ->
                            val cost = w.estimateUsd?.let { "about ${Format.usd(it)}${if (w.paid) ", paid" else ""} · " } ?: if (w.paid) "paid · " else ""
                            Text("${w.to} ← ${w.from}\n$cost${Format.relative(w.at, now)}", style = ConclaveType.meta, color = c.fg2, modifier = Modifier.fillMaxWidth().clickable { onOpenSession(w.sessionId) }.padding(horizontal = 16.dp, vertical = 6.dp))
                        }
                    }
                }
                RecentRequests(
                    load = { hub.api { it.usageRecent(100) } },
                    account = { id -> accounts?.accounts?.firstOrNull { it.id == id }?.label?.ifBlank { null } ?: id },
                    device = { id -> devices.firstOrNull { it.id == id }?.name?.ifBlank { null } ?: id },
                    now = now,
                    onOpen = onOpenSession,
                )
            }
        }
    }
}

/** The web's Recent requests: hidden until asked, the last 100 calls, 25 shown first; tap a row to open its session. */
@Composable
private fun RecentRequests(load: suspend () -> List<UsageRecord>, account: (String) -> String, device: (String) -> String, now: Long, onOpen: (String) -> Unit) {
    val c = Conclave.colors
    var open by remember { mutableStateOf(false) }
    var all by remember { mutableStateOf(false) }
    var tries by remember { mutableIntStateOf(0) }
    var list by remember { mutableStateOf<List<UsageRecord>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(open, tries) {
        if (!open) return@LaunchedEffect
        error = null
        try {
            list = load()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = errorText(e)
        }
    }
    SectionHeader("Recent requests", trailing = { TextButton(onClick = { open = !open }) { Text(if (open) "Hide" else "Show recent requests") } })
    if (!open) return
    error?.let {
        Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Couldn't load requests. $it", style = ConclaveType.meta, color = c.fault, modifier = Modifier.weight(1f))
            TextButton(onClick = { tries++ }) { Text("Retry") }
        }
        return
    }
    val rows = list ?: return
    if (rows.isEmpty()) {
        Text("No requests yet", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(16.dp))
        return
    }
    (if (all) rows else rows.take(25)).forEach { r ->
        val meta = listOfNotNull(
            Format.relative(r.ts, now),
            r.account?.let(account),
            r.device?.let(device),
            r.latencyMs?.let { Format.durationShort(it) },
            "value ${Format.usd(value(r))}${if (r.apiValueEstimated) " est." else ""}",
        ).joinToString(" · ")
        Column(Modifier.fillMaxWidth().clickable(enabled = r.sessionId != null) { r.sessionId?.let(onOpen) }.padding(horizontal = 16.dp, vertical = 6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                ModelName(r.model, modifier = Modifier.weight(1f), style = ConclaveType.rowTitle, color = c.fg, asModel = true)
                Text(Format.usd(r.costUsd), style = ConclaveType.metaNum, color = c.fg)
            }
            Text(meta, style = ConclaveType.meta, color = c.fg3, maxLines = 1)
        }
    }
    if (!all && rows.size > 25) TextButton(onClick = { all = true }, modifier = Modifier.padding(horizontal = 8.dp)) { Text("Show ${rows.size}") }
}

private fun value(r: UsageRecord): Double = ApiValue.worth(r.costUsd, r.apiValueUsd)

/** What a bucket's calls were worth at API prices (its bill when no value is kept). */
private fun value(b: UsageBucket): Double = ApiValue.worth(b.costUsd, b.apiValueUsd)

/** Three cards (spec A.3): Plan value with what plans saved, Billed, Requests with the cache hit rate. */
@Composable
private fun SpendCards(s: UsageSummary, prev: UsageSummary? = null) {
    val t = s.totals
    val p = prev?.totals
    val saved = s.savedUsd ?: ApiValue.saved(t.costUsd, t.apiValueUsd)
    fun sub(base: String?, cur: Double, before: Double?) = listOfNotNull(base, dev.conclave.client.logic.AccountWords.delta(cur, before)).joinToString(", ").ifEmpty { null }
    val tiles = listOf(
        Triple("Plan value", Format.usd(value(t)), sub(if (saved >= 0.005) "saved ${Format.usd(saved)} vs API" else null, value(t), p?.let { value(it) })),
        Triple("Billed", (if ((t.estimatedUsd ?: 0.0) > 0) "≈" else "") + Format.usd(t.costUsd), sub(if ((t.estimatedUsd ?: 0.0) > 0) "includes estimates" else null, t.costUsd, p?.costUsd)),
        Triple("Requests", t.calls.toString(), sub("cache hits ${Format.percent(s.cacheHitRate)}", t.calls.toDouble(), p?.calls?.toDouble())),
    )
    Row(Modifier.padding(horizontal = 12.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        tiles.forEach { (label, big, sub) ->
            Surface(shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surfaceContainerLow, modifier = Modifier.weight(1f)) {
                Column(Modifier.padding(12.dp)) {
                    Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                    Spacer(Modifier.height(4.dp))
                    // numbers roll when they change (Roll): only the changed digits move
                    RollText(big, MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.SemiBold), MaterialTheme.colorScheme.onSurface)
                    if (sub != null) Text(sub, style = ConclaveType.meta, color = Conclave.colors.fg3, maxLines = 2)
                }
            }
        }
    }
}

/**
 * Stacked columns (spec A.4): Paid (billed, meter ink) under Plan (what
 * plans covered: value less billed, never negative). Tap a column to read
 * it; the table lists every one.
 */
@Composable
private fun CostChart(days: List<UsageBucket>) {
    var selected by remember(days) { mutableIntStateOf(-1) }
    var showTable by remember { mutableStateOf(false) }
    // the web's Value / Requests switch: what the columns measure
    var requests by remember { mutableStateOf(false) }
    fun measure(d: UsageBucket) = if (requests) d.calls.toDouble() else value(d)
    fun fmt(n: Double) = if (requests) String.format(java.util.Locale.US, "%.0f", n) else Format.usd(n)
    val paidColor = Conclave.colors.meterOn
    val planColor = Conclave.colors.meterOff
    val selectedColor = Conclave.colors.fg
    val axisColor = Conclave.colors.rule
    val max = days.maxOfOrNull { measure(it) }?.takeIf { it > 0 } ?: 1.0
    fun words(d: UsageBucket) = "${shortKey(d.key)} · paid ${Format.usd(d.costUsd)} · plan ${Format.usd(value(d) - d.costUsd)} · ${d.calls} requests"
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
    ) {
        Column(Modifier.padding(14.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(selected = !requests, onClick = { requests = false }, label = { Text("Value") })
                FilterChip(selected = requests, onClick = { requests = true }, label = { Text("Requests") })
            }
            val label = days.getOrNull(selected)?.let(::words)
                ?: "Max ${fmt(max)}, average ${fmt(if (days.isEmpty()) 0.0 else days.sumOf { measure(it) } / days.size)}"
            Text(label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(10.dp))
            if (days.isEmpty()) {
                Text("No usage in this range", style = MaterialTheme.typography.bodyMedium)
            } else {
                Canvas(
                    Modifier
                        .fillMaxWidth()
                        .height(140.dp)
                        .pointerInput(days) {
                            detectTapGestures { offset ->
                                val slot = size.width.toFloat() / days.size
                                val i = (offset.x / slot).toInt().coerceIn(0, days.lastIndex)
                                selected = if (selected == i) -1 else i
                            }
                        },
                ) {
                    val gap = 2.dp.toPx()
                    val slot = size.width / days.size
                    val barWidth = (slot - gap).coerceAtLeast(1f)
                    val radius = CornerRadius(minOf(2.dp.toPx(), barWidth / 2))
                    days.forEachIndexed { i, d ->
                        val left = i * slot + gap / 2
                        val paid = if (requests) 0f else (d.costUsd / max).toFloat() * size.height
                        val all = (measure(d) / max).toFloat() * size.height
                        if (all <= 0f) return@forEachIndexed
                        // Plan from the top of the column down, Paid over its lower part
                        drawRoundRect(if (i == selected) selectedColor else planColor, topLeft = Offset(left, size.height - all), size = Size(barWidth, all), cornerRadius = radius)
                        if (paid > 0f) drawRoundRect(if (i == selected) selectedColor else paidColor, topLeft = Offset(left, size.height - paid), size = Size(barWidth, paid), cornerRadius = radius)
                    }
                    drawLine(axisColor, Offset(0f, size.height), Offset(size.width, size.height), strokeWidth = 1.dp.toPx())
                }
                Spacer(Modifier.height(6.dp))
                Row {
                    Text(shortKey(days.first().key), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.weight(1f))
                    if (!requests) {
                    Text("Paid", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.width(4.dp))
                    Canvas(Modifier.size(8.dp).align(Alignment.CenterVertically)) { drawRect(paidColor) }
                    Spacer(Modifier.width(10.dp))
                    Text("Plan", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.width(4.dp))
                    Canvas(Modifier.size(8.dp).align(Alignment.CenterVertically)) { drawRect(planColor) }
                    }
                    Spacer(Modifier.weight(1f))
                    Text(shortKey(days.last().key), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                TextButton(onClick = { showTable = !showTable }) { Text(if (showTable) "Hide table" else "Show table") }
                if (showTable) {
                    days.asReversed().forEach { d ->
                        Text(words(d), style = MaterialTheme.typography.bodySmall, modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp))
                    }
                }
            }
        }
    }
}

/** "2026-12-04" to "12-04"; an hour "2026-12-06 14:00" to "14:00". */
private fun shortKey(key: String): String = when {
    key.length >= 16 && key[10] == ' ' -> key.substring(11, 16)
    key.length >= 10 && key[4] == '-' -> key.substring(5, 10)
    else -> key
}

/** Usage by chat (the web's ByChat.tsx): top-level chats by tokens with subagents rolled in; tap to see the heaviest sessions. */
@Composable
private fun ByChat(data: UsageByChat?, now: Long, onOpen: (String) -> Unit) {
    val c = Conclave.colors
    if (data == null) return
    if (data.chats.isEmpty()) {
        Text("No chat used these models in this range", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(16.dp))
        return
    }
    var open by remember { mutableStateOf<String?>(null) }
    val total = data.totalTokens.takeIf { it > 0 } ?: 1L
    Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surfaceContainerLow, modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)) {
        Column(Modifier.padding(vertical = 6.dp)) {
            data.chats.take(20).forEach { ch: ChatUsage ->
                val share = ch.tokens.toDouble() / total
                val meta = listOf(
                    ChatUsageWords.mix(ch.models),
                    if (ch.kind == "chat") "${ch.sessions} sessions" else if (ch.kind == "incognito") "titles not kept" else "",
                    if (ch.costUsd > 0) "${Format.usd(ch.costUsd)} billed" else "",
                    Format.relative(ch.lastTs, now),
                ).filter { it.isNotBlank() }.joinToString(" · ")
                Column(Modifier.fillMaxWidth().clickable(enabled = ch.id != null) { open = if (open == ch.id) null else ch.id }.padding(horizontal = 14.dp, vertical = 8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(ch.title, style = ConclaveType.rowTitle, color = if (ch.id != null) c.fg else c.fg2, maxLines = 1, modifier = Modifier.weight(1f))
                        Text("${Format.tokens(ch.tokens)} ${ChatUsageWords.percent(share)}", style = ConclaveType.metaNum, color = c.fg2)
                    }
                    Text(meta, style = ConclaveType.meta, color = c.fg3, maxLines = 1)
                }
                if (open != null && open == ch.id) {
                    ch.children.forEach { k ->
                        Row(Modifier.fillMaxWidth().clickable { k.id?.let(onOpen) }.padding(start = 28.dp, end = 14.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(if (k.id == ch.id) "The chat itself" else k.title, style = ConclaveType.meta, color = c.fg2, maxLines = 1, modifier = Modifier.weight(1f))
                            Text(Format.tokens(k.tokens), style = ConclaveType.metaNum, color = c.fg3)
                        }
                    }
                    TextButton(onClick = { ch.id?.let(onOpen) }, modifier = Modifier.padding(start = 20.dp)) { Text("Open chat") }
                }
            }
        }
    }
}

/** One table for the switch (spec A.5): name, a share meter against the range's value, requests, value and billed. Top 8, then Other (n). */
@Composable
private fun Breakdown(rows: List<UsageBucket>, asModel: Boolean, name: (String) -> String) {
    val c = Conclave.colors
    val sorted = rows.filter { it.calls > 0 || it.costUsd > 0 }.sortedByDescending { value(it) }
    if (sorted.isEmpty()) {
        Text("Nothing in this range", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(16.dp))
        return
    }
    val total = sorted.sumOf { value(it) }.takeIf { it > 0 } ?: 1.0
    val top = sorted.take(8)
    val rest = sorted.drop(8)
    val shown = if (rest.isEmpty()) top else top + UsageBucket(
        key = "Other (${rest.size})",
        costUsd = rest.sumOf { it.costUsd },
        apiValueUsd = rest.sumOf { value(it) },
        calls = rest.sumOf { it.calls },
        inputTokens = rest.sumOf { it.inputTokens },
        cacheReadTokens = rest.sumOf { it.cacheReadTokens },
        cacheWriteTokens = rest.sumOf { it.cacheWriteTokens },
    )
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            shown.forEachIndexed { i, m ->
                Column {
                    if (asModel && i < top.size && m.key.isNotBlank()) {
                        ModelName(m.key, size = 14.dp, style = ConclaveType.rowTitle, color = c.fg, asModel = true)
                    } else {
                        Text(if (i < top.size) name(m.key) else m.key, style = ConclaveType.rowTitle, color = c.fg)
                    }
                    Spacer(Modifier.height(6.dp))
                    Canvas(Modifier.fillMaxWidth().height(3.dp)) {
                        val w = (value(m) / total).toFloat() * size.width
                        val r = CornerRadius(size.height / 2, size.height / 2)
                        drawRoundRect(color = c.meterOff, size = size, cornerRadius = r)
                        if (w > 0f) drawRoundRect(color = c.meterOn, size = Size(w.coerceAtLeast(size.height), size.height), cornerRadius = r)
                    }
                    Spacer(Modifier.height(4.dp))
                    val est = if ((m.estimatedUsd ?: 0.0) > 0) " (est.)" else ""
                    val reads = ChatUsageWords.readShare(m)?.let { " · cache reads ${Format.percent(it)}" }.orEmpty()
                    Text("${m.calls} requests · value ${Format.usd(value(m))}$est · billed ${Format.usd(m.costUsd)}$reads", style = ConclaveType.metaNum, color = c.fg3)
                }
            }
        }
    }
}
