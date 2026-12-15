@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.extensions

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.CodeBox
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.Segmented
import dev.conclave.app.ui.common.StateWordText
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.CatalogItem
import dev.conclave.client.ExtensionWords
import dev.conclave.client.ExtensionsOverview
import dev.conclave.client.InstallPreview
import dev.conclave.client.InventoryItem
import dev.conclave.client.LearnedSkill
import dev.conclave.client.MarketplaceItem
import dev.conclave.client.MarketplaceSearch
import dev.conclave.client.PluginDetail
import dev.conclave.client.addMarketplace
import dev.conclave.client.catalog
import dev.conclave.client.catalogInstall
import dev.conclave.client.catalogPreview
import dev.conclave.client.catalogRemove
import dev.conclave.client.catalogSearch
import dev.conclave.client.deletePlugin
import dev.conclave.client.extensionsInventory
import dev.conclave.client.extensionsOverview
import dev.conclave.client.installPluginFrom
import dev.conclave.client.learnedSkillList
import dev.conclave.client.logic.StateTone
import dev.conclave.client.pluginDetail
import dev.conclave.client.pluginList
import dev.conclave.client.removeLearnedSkill
import dev.conclave.client.searchMarketplace
import dev.conclave.client.setLearnedSkillEnabled
import dev.conclave.client.setPluginEnabled
import dev.conclave.client.setPluginHooks
import dev.conclave.client.setProjectTrust
import dev.conclave.client.updatePlugin
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** The tabs, in the web's order (web ExtensionsPage TABS, same words). */
internal enum class ExtTab(val label: String, val desc: String, val short: String) {
    OVERVIEW("Overview", "What is loaded, and whether anything is broken.", "What is loaded, and whether anything is broken."),
    DISCOVER(
        "Discover",
        "Find tools, skills, plugins, MCP servers, hooks and routines on GitHub and add them here. Each one shows what it runs before you add it.",
        "Find and add extensions from GitHub.",
    ),
    TOOLS(
        "Tools",
        "Tools are the actions an agent can take. Built-in tools ship with Conclave; MCP tools come from servers you connect.",
        "What agents can do, and what each may run.",
    ),
    SKILLS(
        "Skills",
        "A skill is a folder of instructions an agent loads when a task needs it. Only the name and description sit in the prompt until then.",
        "Instructions agents load when a task needs them.",
    ),
    COMMANDS("Commands", "A command is a saved prompt you run with /name. Arguments fill placeholders in the text.", "Saved prompts you run with /name."),
    HOOKS(
        "Hooks",
        "Hooks are your scripts that run at fixed points in a session. They can block an action, change its input, or add context for the model.",
        "Your scripts that run at fixed points.",
    ),
    PLUGINS(
        "Plugins",
        "A plugin bundles skills, commands, agents, hooks and MCP servers. Conclave uses the Claude Code plugin format, which Codex also reads.",
        "Bundles of skills, commands, agents and hooks.",
    ),
    MCP(
        "MCP servers",
        "MCP servers give agents extra tools, such as your notes, GitHub or a homelab API. Each tool appears as mcp__server__tool.",
        "Servers that give agents extra tools.",
    ),
    SOURCES(
        "Sources",
        "Conclave reads extensions from several places. When two define the same name, the one lower in this list wins.",
        "Where extensions come from, and which copy wins.",
    ),
}

/** /home/kai/code/x -> ~/code/x, for display only (web ProjectPicker shortPath). */
internal fun shortPath(p: String): String = p.replace(Regex("^/(home|Users)/[^/]+(?=/|$)"), "~").replace(Regex("^/root(?=/|$)"), "~")

/**
 * Extensions (web /extensions on a phone): an index of the tabs, then one
 * tab. The project folder picked at the top is passed to every call as cwd,
 * since project scope changes what loads. Owner only.
 */
@Composable
fun ExtensionsScreen(onBack: () -> Unit, onOpenRoutines: () -> Unit, startTab: String? = null) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    // DeepLink.Extensions.TABS is ExtTab's order, by the web's ids
    var tab by rememberSaveable { mutableStateOf(ExtTab.entries.getOrNull(dev.conclave.client.logic.DeepLink.Extensions.TABS.indexOf(startTab))) }
    val me by hub.me.collectAsStateWithLifecycle()
    var cwd by rememberSaveable { mutableStateOf<String?>(null) }
    var picking by remember { mutableStateOf(false) }
    val toasts = rememberToasts()
    val scope = rememberCoroutineScope()
    val say: (String) -> Unit = { t -> scope.launch { toasts.showSnackbar(t) } }
    val back = { if (tab != null) tab = null else onBack() }
    androidx.activity.compose.BackHandler(enabled = tab != null) { tab = null }

    Scaffold(
        topBar = { TopBar(tab?.label ?: "Extensions", onBack = back, newChat = false) },
        snackbarHost = { ToastHost(toasts) },
        containerColor = c.bg,
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 32.dp)) {
            if (me?.isOwner != true) {
                Text(if (me == null) "Loading." else "Extensions is the hub owner's page.", style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(top = 12.dp))
                return@Column
            }
            TextButton(onClick = { picking = true }, modifier = Modifier.padding(top = 4.dp)) {
                Text(cwd?.let { shortPath(it) } ?: "No project", style = if (cwd != null) CodeStyle else ConclaveType.body, color = c.fg)
            }
            val t = tab
            if (t == null) {
                ExtTab.entries.forEach { x ->
                    Column(Modifier.fillMaxWidth().clickable { tab = x }.heightIn(min = 56.dp).padding(vertical = 10.dp)) {
                        Text(x.label, style = ConclaveType.rowTitle, color = c.fg)
                        Text(x.short, style = ConclaveType.meta, color = c.fg3)
                    }
                    HorizontalDivider(color = c.rule2)
                }
                return@Column
            }
            Text(t.desc, style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(top = 4.dp, bottom = 16.dp))
            when (t) {
                ExtTab.OVERVIEW -> OverviewTab(hub, cwd, say, open = { tab = it })
                ExtTab.DISCOVER -> DiscoverTab(hub, say, onOpenRoutines)
                ExtTab.SKILLS -> SkillsTab(hub, cwd, say)
                ExtTab.COMMANDS -> CommandsTab(hub, cwd)
                ExtTab.PLUGINS -> PluginsTab(hub, say)
                ExtTab.TOOLS -> ToolsTab(hub, cwd, say, open = { tab = it })
                ExtTab.HOOKS -> HooksTab(hub, cwd, say)
                ExtTab.MCP -> McpTab(hub, say)
                ExtTab.SOURCES -> SourcesTab(hub, cwd, say)
            }
        }
    }
    if (picking) ProjectSheet(hub, cwd, onPick = { cwd = it; picking = false }, onDismiss = { picking = false })
}

/** No project, the folders of recent sessions on the hub, or a typed path (web ProjectPicker). */
@Composable
private fun ProjectSheet(hub: HubRepository, cwd: String?, onPick: (String?) -> Unit, onDismiss: () -> Unit) {
    val c = Conclave.colors
    val sessions by hub.sessions.collectAsStateWithLifecycle()
    val devices by hub.devices.collectAsStateWithLifecycle()
    val home = devices.firstOrNull { it.id == "local" }?.info?.home?.ifBlank { null }
    // extensions are read from the hub's own disk, so only folders on the hub count
    val recent = remember(sessions, home) {
        sessions.asSequence().filter { it.device == "local" && it.cwd.isNotBlank() && it.cwd != "/" && it.cwd != "~" }
            .mapNotNull { s -> (if (s.cwd.startsWith("~/")) home?.let { h -> h.trimEnd('/') + s.cwd.drop(1) } else s.cwd)?.takeIf { it.startsWith("/") }?.let { it to s.updatedAt } }
            .groupBy({ it.first }, { it.second }).mapValues { it.value.max() }.entries.sortedByDescending { it.value }.take(8).map { it.key }
    }
    var typed by remember { mutableStateOf("") }
    val folders = if (cwd != null && cwd !in recent) listOf(cwd) + recent else recent
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.navigationBarsPadding().padding(horizontal = 16.dp).verticalScroll(rememberScrollState())) {
            Text("Project folder", style = ConclaveType.title)
            PickRow("No project", "User and built-in items only", cwd == null) { onPick(null) }
            if (folders.isNotEmpty()) Text("Recent session folders on the hub", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 12.dp, bottom = 4.dp))
            folders.forEach { p -> PickRow(shortPath(p), null, p == cwd, mono = true) { onPick(p) } }
            Text("Type a path", style = ConclaveType.meta, color = c.fg2, modifier = Modifier.padding(top = 12.dp))
            val bad = typed.isNotBlank() && !typed.trim().startsWith("/") && !typed.trim().startsWith("~")
            Row(verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    typed, { typed = it }, singleLine = true, textStyle = CodeStyle, modifier = Modifier.weight(1f),
                    placeholder = { Text("/home/kai/code/conclave") }, isError = bad,
                    supportingText = if (bad) ({ Text("Give a full path on the hub, starting with / or ~.") }) else null,
                )
                Spacer(Modifier.width(8.dp))
                OutlinedButton(onClick = { onPick(typed.trim()) }, enabled = typed.isNotBlank() && !bad) { Text("Use") }
            }
            Spacer(Modifier.heightIn(min = 24.dp))
        }
    }
}

@Composable
private fun PickRow(title: String, detail: String?, on: Boolean, mono: Boolean = false, onClick: () -> Unit) {
    val c = Conclave.colors
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).heightIn(min = 48.dp).padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, style = if (mono) CodeStyle else ConclaveType.body, color = c.fg)
            if (detail != null) Text(detail, style = ConclaveType.meta, color = c.fg3)
        }
        if (on) Text("✓", color = c.fg)
    }
}

/** A quiet heading over a block, with its count. */
@Composable
internal fun Heading(text: String, count: String? = null) {
    val c = Conclave.colors
    Row(Modifier.fillMaxWidth().padding(top = 20.dp, bottom = 6.dp)) {
        Text(text, style = ConclaveType.section, color = c.fg, modifier = Modifier.weight(1f))
        if (count != null) Text(count, style = ConclaveType.metaNum, color = c.fg3)
    }
}

/** A list row: a name, a line under it, a third quiet line, and what sits on the right. */
@Composable
internal fun ItemRow(name: String, desc: String?, meta: String?, mono: Boolean = false, dim: Boolean = false, onClick: (() -> Unit)? = null, trailing: (@Composable () -> Unit)? = null) {
    val c = Conclave.colors
    Row(Modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(vertical = 10.dp), verticalAlignment = Alignment.Top) {
        Column(Modifier.weight(1f)) {
            Text(name, style = if (mono) CodeStyle else ConclaveType.rowTitle, color = if (dim) c.fg3 else c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!desc.isNullOrBlank()) Text(desc, style = ConclaveType.meta, color = if (dim) c.fg3 else c.fg2, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (!meta.isNullOrBlank()) Text(meta, style = ConclaveType.micro, color = c.fg3)
        }
        if (trailing != null) {
            Spacer(Modifier.width(12.dp))
            trailing()
        }
    }
    HorizontalDivider(color = c.rule2)
}

@Composable
internal fun Failed(what: String, error: String, retry: () -> Unit) {
    Column(Modifier.padding(vertical = 8.dp)) {
        Text("Failed. Could not load $what. ${ExtensionWords.sentence(error)} Check that the hub is running, then try again.", style = ConclaveType.meta, color = Conclave.colors.fault)
        TextButton(onClick = retry) { Text("Try again") }
    }
}

/** Loads [load] when [keys] change; [tick] reloads. Returns value, error and a reload. */
internal class Loaded<T>(val value: T?, val error: String?, val reload: () -> Unit)

@Composable
internal fun <T> rememberLoad(vararg keys: Any?, load: suspend () -> T): Loaded<T> {
    var value by remember(*keys) { mutableStateOf<T?>(null) }
    var error by remember(*keys) { mutableStateOf<String?>(null) }
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(tick, *keys) {
        try {
            value = load()
            error = null
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            error = errorText(e)
        }
    }
    return Loaded(value, error) { tick++ }
}

// ------------------------------------------------------------------ Overview

private val COMPAT = listOf("claude" to "Claude Code", "codex" to "Codex", "opencode" to "OpenCode", "gemini" to "Gemini CLI", "agents" to "Shared .agents folders")

@Composable
private fun OverviewTab(hub: HubRepository, cwd: String?, say: (String) -> Unit, open: (ExtTab) -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    val o = rememberLoad(cwd) { hub.api { it.extensionsOverview(cwd) } }
    val inv = rememberLoad(cwd) { hub.api { it.extensionsInventory(cwd) } }
    val compat = remember { mutableStateMapOf<String, Boolean>() }
    val data: ExtensionsOverview = o.value ?: run {
        if (o.error != null) Failed("the overview", o.error, o.reload) else Text("Loading.", style = ConclaveType.meta, color = c.fg3)
        return
    }
    val problems = ExtensionWords.problems(data.problems)
    Heading("Problems", problems.size.takeIf { it > 0 }?.toString())
    if (problems.isEmpty()) Text("Nothing is broken.", style = ConclaveType.body, color = c.fg2)
    problems.forEach { p ->
        ItemRow(p.title, p.meta, null, trailing = { StateWordText(p.state, if (p.kind == "conflict" || p.kind == "event") StateTone.WARN else StateTone.FAULT) })
    }
    val trust = data.trust
    if (cwd != null && trust != null && !trust.trusted && (trust.hooks + trust.mcpServers + trust.allow) > 0) {
        OutlinedButton(onClick = {
            scope.launch {
                try {
                    hub.api { it.setProjectTrust(cwd, true) }
                    o.reload()
                } catch (e: Exception) {
                    say(errorText(e))
                }
            }
        }, modifier = Modifier.padding(top = 8.dp)) { Text("Trust this folder") }
    }

    val k = data.counts
    val items = inv.value.orEmpty()
    Heading("Loaded")
    ItemRow("Tools", "${k.tools} built in, ${k.mcpTools} from MCP servers", null, onClick = { open(ExtTab.TOOLS) })
    ItemRow("Skills", ExtensionWords.plural(k.skills, "skill"), ExtensionWords.byOrigin(items, "skill"), onClick = { open(ExtTab.SKILLS) })
    ItemRow("Commands", ExtensionWords.plural(k.commands, "command"), ExtensionWords.byOrigin(items, "command"), onClick = { open(ExtTab.COMMANDS) })
    ItemRow("Agents", ExtensionWords.plural(k.agents, "agent"), ExtensionWords.byOrigin(items, "agent"))
    ItemRow("Hooks", ExtensionWords.plural(k.hookHandlers, "handler"), null, onClick = { open(ExtTab.HOOKS) })
    ItemRow("Plugins", "${k.plugins.enabled} of ${k.plugins.installed} on", null, onClick = { open(ExtTab.PLUGINS) })
    ItemRow("MCP servers", "${k.mcpServers.connected} of ${k.mcpServers.enabled} connected", null, onClick = { open(ExtTab.MCP) })

    Heading("Other CLIs")
    Text("Load skills, commands and agents that other coding CLIs keep on the hub.", style = ConclaveType.meta, color = c.fg3)
    COMPAT.filter { (id, _) -> id in data.compat }.forEach { (id, label) ->
        val on = compat[id] ?: data.compat[id] == true
        val version = data.clis[id]
        ItemRow(label, if (id == "agents") null else version?.let { "Version $it" } ?: "Not installed on the hub", null, trailing = {
            Switch(checked = on, onCheckedChange = { v ->
                compat[id] = v
                scope.launch {
                    try {
                        hub.api { it.updateConfig(buildJsonObject { put("compat", buildJsonObject { put(id, v) }) }) }
                        o.reload()
                        inv.reload()
                    } catch (e: Exception) {
                        compat[id] = !v
                        say(errorText(e))
                    }
                }
            })
        })
    }

    Heading("Quick actions")
    ItemRow("Find extensions", "Search GitHub for skills, plugins, MCP servers and more.", null, onClick = { open(ExtTab.DISCOVER) })
    ItemRow("Reload extensions", "Read every folder again without restarting the hub.", null, onClick = {
        scope.launch {
            try {
                hub.api { it.reloadExtensions() }
                o.reload()
                inv.reload()
                say("Reloaded.")
            } catch (e: Exception) {
                say(errorText(e))
            }
        }
    })
}

// ------------------------------------------------------------------ Discover

private val KINDS = listOf(null to "All", "skill" to "Skills", "plugin" to "Plugins", "mcp" to "MCP servers", "hook" to "Hooks", "agent" to "Agents", "command" to "Commands", "routine" to "Routines")

@Composable
private fun DiscoverTab(hub: HubRepository, say: (String) -> Unit, onOpenRoutines: () -> Unit) {
    val c = Conclave.colors
    var kind by rememberSaveable { mutableStateOf<String?>(null) }
    var q by rememberSaveable { mutableStateOf("") }
    var debounced by remember { mutableStateOf("") }
    LaunchedEffect(q) {
        delay(250)
        debounced = q.trim()
    }
    var opened by remember { mutableStateOf<CatalogItem?>(null) }
    val list = rememberLoad(kind, debounced) {
        if (debounced.isEmpty()) hub.api { it.catalog(kind) }.let { Found(it.items.sortedWith(ExtensionWords.curated), it.next, 1, it.next != null) }
        else hub.api { it.catalogSearch(debounced, kind) }.let { Found(it.items, null, it.page, it.more) }
    }
    // later pages: the catalog's cursor, or the search's next page (web Discover Load more)
    var more by remember(list.value) { mutableStateOf(list.value) }
    var loadingMore by remember(list.value) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    fun loadMore() {
        val f = more ?: return
        loadingMore = true
        scope.launch {
            try {
                more = if (debounced.isEmpty()) hub.api { it.catalog(kind, cursor = f.next) }.let { p -> Found(ExtensionWords.appendPage(f.items, p.items), p.next, 1, p.next != null) }
                else hub.api { it.catalogSearch(debounced, kind, f.page + 1) }.let { r -> Found(ExtensionWords.appendPage(f.items, r.items), null, r.page, r.more) }
            } catch (e: Exception) {
                say("Could not load more: ${errorText(e)}")
            } finally {
                loadingMore = false
            }
        }
    }
    OutlinedTextField(q, { q = it }, singleLine = true, placeholder = { Text("Search GitHub and the catalog") }, modifier = Modifier.fillMaxWidth())
    Row(Modifier.fillMaxWidth().horizontalScrollRow()) {
        KINDS.forEach { (k, label) ->
            TextButton(onClick = { kind = k }) { Text(label, color = if (kind == k) c.fg else c.fg3) }
        }
    }
    list.error?.let { Failed("the catalog", it, list.reload) }
    val found = more
    val items = found?.items
    if (items == null && list.error == null) Text("Loading.", style = ConclaveType.meta, color = c.fg3)
    if (found != null && items != null) {
        Heading(if (debounced.isEmpty()) "Picked for you" else "Results", items.size.toString() + if (found.more) "+" else "")
        if (items.isEmpty()) Text("Nothing matches. Try other words or another kind.", style = ConclaveType.body, color = c.fg2)
        items.forEach { item ->
            val meta = listOfNotNull(item.kind, item.repo, item.stars?.let { "$it stars" }).joinToString(", ")
            ItemRow(item.name, item.description, meta, onClick = { opened = item }, trailing = {
                when {
                    item.installed != null -> StateWordText(if (item.updateAvailable) "update" else "added", if (item.updateAvailable) StateTone.SIGNAL else StateTone.OK)
                    item.must -> StateWordText("pick", StateTone.DIM)
                }
            })
        }
        if (found.more) TextButton(onClick = ::loadMore, enabled = !loadingMore) { Text(if (loadingMore) "Loading" else "Load more") }
    }
    opened?.let { item ->
        PreviewSheet(hub, item, say, onOpenRoutines, onDone = { opened = null; list.reload() })
    }
}

/** One Discover list: [next] is the catalog's cursor, [page] the search page; [more] says a later page exists. */
private data class Found(val items: List<CatalogItem>, val next: String?, val page: Int, val more: Boolean)

/** Lets a row of words scroll sideways on narrow phones. */
@Composable
private fun Modifier.horizontalScrollRow(): Modifier = this.then(Modifier.horizontalScroll(rememberScrollState()))

/** What an item runs before it is added, its inputs, and Add (web discover/Preview.tsx). */
@Composable
private fun PreviewSheet(hub: HubRepository, item: CatalogItem, say: (String) -> Unit, onOpenRoutines: () -> Unit, onDone: () -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    val preview = rememberLoad(item.id) { hub.api { it.catalogPreview(item.id) } }
    val values = remember(item.id) { mutableStateMapOf<String, String>() }
    var busy by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = onDone) {
        Column(Modifier.navigationBarsPadding().padding(horizontal = 16.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(item.name, style = ConclaveType.title)
            Text(listOfNotNull(item.kind, item.repo, item.license).joinToString(", "), style = ConclaveType.meta, color = c.fg3)
            if (item.description.isNotBlank()) Text(item.description, style = ConclaveType.body, color = c.fg2)
            preview.error?.let { Failed("what it runs", it, preview.reload) }
            val p: InstallPreview? = preview.value
            if (p == null && preview.error == null) Text("Reading what it runs.", style = ConclaveType.meta, color = c.fg3)
            if (p != null) PreviewBody(p, values)
            Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (item.installed != null) OutlinedButton(onClick = { removing = true }) { Text("Remove", color = c.fault) }
                Spacer(Modifier.weight(1f))
                val handoff = p?.handoff
                if (handoff != null) {
                    Button(onClick = { onDone(); onOpenRoutines() }) { Text(handoff.label.ifBlank { "Open in Routines" }) }
                } else {
                    val missing = p?.inputs?.any { it.required && values[it.name].isNullOrBlank() && it.default == null } ?: true
                    Button(enabled = p != null && !busy && !missing, onClick = {
                        val plan = p ?: return@Button
                        busy = true
                        scope.launch {
                            try {
                                val r = hub.api { it.catalogInstall(plan.planId, values.filterValues { it.isNotBlank() }) }
                                val test = r.test?.let { t -> if (t.ok) " Connected, ${ExtensionWords.plural(t.tools, "tool")}." else " The test failed: ${ExtensionWords.sentence(t.error)}" }.orEmpty()
                                say("${item.name} added.$test")
                                onDone()
                            } catch (e: Exception) {
                                say(errorText(e))
                            } finally {
                                busy = false
                            }
                        }
                    }) { Text(if (busy) "Adding" else if (item.installed != null) "Add again" else "Add") }
                }
            }
        }
    }
    if (removing) {
        ConfirmDialog(
            title = "Remove ${item.name}?",
            text = "Its files go away. Sessions that used it keep their history.",
            confirmLabel = "Remove",
            destructive = true,
            onDismiss = { removing = false },
            onConfirm = {
                removing = false
                val id = item.installed?.id ?: return@ConfirmDialog
                scope.launch {
                    try {
                        hub.api { it.catalogRemove(id) }
                        say("${item.name} removed.")
                        onDone()
                    } catch (e: Exception) {
                        say(errorText(e))
                    }
                }
            },
        )
    }
}

@Composable
private fun ColumnScope.PreviewBody(p: InstallPreview, values: MutableMap<String, String>) {
    val c = Conclave.colors
    p.warnings.forEach { w -> Text(w.text, style = ConclaveType.meta, color = if (w.level == "danger" || w.level == "warn") c.warn else c.fg2) }
    if (p.steps.isNotEmpty()) {
        Heading("What Add does")
        p.steps.forEachIndexed { i, s ->
            Text("${i + 1}. ${s.say}", style = ConclaveType.body, color = c.fg2)
            s.run?.let { CodeBox(it, wrap = true) }
        }
    }
    if (p.hooks.isNotEmpty()) {
        Heading("Hooks it adds", p.hooks.size.toString())
        p.hooks.forEach { h -> ItemRow(h.event, h.command, listOfNotNull(h.matcher, h.interpreter.ifBlank { null }).joinToString(", "), mono = true) }
    }
    if (p.needs.isNotEmpty()) {
        Heading("Needs")
        p.needs.forEach { n -> ItemRow(n.bin, n.why, n.where, trailing = { n.found?.let { StateWordText(if (it) "found" else "missing", if (it) StateTone.OK else StateTone.WARN) } }) }
    }
    if (p.files.isNotEmpty()) {
        Heading("Files", p.files.size.toString())
        p.files.take(30).forEach { f -> Text(f.path + if (f.executable) "  runs" else "", style = CodeStyle, color = c.fg2) }
        if (p.files.size > 30) Text("and ${p.files.size - 30} more", style = ConclaveType.meta, color = c.fg3)
    }
    if (p.touches.isNotEmpty()) {
        Heading("Changes")
        p.touches.forEach { Text(it, style = CodeStyle, color = c.fg2) }
    }
    if (p.inputs.isNotEmpty()) {
        Heading("Settings")
        p.inputs.forEach { input ->
            OutlinedTextField(
                values[input.name] ?: input.default.orEmpty(), { values[input.name] = it }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                label = { Text(input.label.ifBlank { input.name } + if (input.required) "" else " (optional)") },
                supportingText = input.description.takeIf { it.isNotBlank() }?.let { d -> { Text(if (input.secret) "$d Saved to the hub's secrets, never the config." else d) } },
                visualTransformation = if (input.secret) androidx.compose.ui.text.input.PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
            )
        }
    }
}

// ------------------------------------------------------------------ Skills

@Composable
private fun SkillsTab(hub: HubRepository, cwd: String?, say: (String) -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    val inv = rememberLoad(cwd) { hub.api { it.extensionsInventory(cwd, "skill") } }
    val learned = rememberLoad(Unit) { hub.api { it.learnedSkillList() } }
    var opened by remember { mutableStateOf<InventoryItem?>(null) }
    var deleting by remember { mutableStateOf<LearnedSkill?>(null) }
    inv.error?.let { Failed("skills", it, inv.reload) }
    val all = inv.value.orEmpty()
    val active = all.filter { it.active && !it.learned }
    Heading("Skills", active.size.toString())
    if (inv.value != null && active.isEmpty()) Text("No skills yet. Find some in Discover.", style = ConclaveType.body, color = c.fg2)
    active.sortedBy { it.name.lowercase() }.forEach { s ->
        ItemRow(s.name, s.description, ExtensionWords.sourceWord(s.source, s.plugin), onClick = { opened = s })
    }
    val shadowed = all.filter { !it.active }
    if (shadowed.isNotEmpty()) {
        Heading("Shadowed", shadowed.size.toString())
        shadowed.forEach { s -> ItemRow(s.name, "Not used: the ${s.shadowedBy?.let(ExtensionWords::scopeWord) ?: "other"} copy wins.", ExtensionWords.scopeWord(s.scope), dim = true, onClick = { opened = s }) }
    }
    val mine = learned.value.orEmpty()
    Heading("Learned", mine.size.toString())
    Text("Skills agents wrote from their own work. Off keeps the file and loads nothing.", style = ConclaveType.meta, color = c.fg3)
    mine.forEach { s ->
        val on = s.enabled
        ItemRow(s.name, s.description, listOfNotNull(s.uses?.let { ExtensionWords.plural(it, "use") }, s.sessionTitle).joinToString(", "), dim = !on, trailing = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { deleting = s }) { Text("Delete", color = c.fault) }
                Switch(checked = on, onCheckedChange = { v ->
                    scope.launch {
                        try {
                            hub.api { it.setLearnedSkillEnabled(s.name, v) }
                            learned.reload()
                        } catch (e: Exception) {
                            say(errorText(e))
                        }
                    }
                })
            }
        })
    }
    opened?.let { s -> FileSheet(hub, s.name, listOfNotNull(ExtensionWords.sourceWord(s.source, s.plugin), s.path).joinToString(", "), s.description, s.path, onDismiss = { opened = null }) }
    deleting?.let { s ->
        ConfirmDialog(
            title = "Delete ${s.name}?",
            text = "Its folder is deleted from the hub. Agents stop loading it.",
            confirmLabel = "Delete",
            destructive = true,
            onDismiss = { deleting = null },
            onConfirm = {
                deleting = null
                scope.launch {
                    try {
                        hub.api { it.removeLearnedSkill(s.name) }
                        learned.reload()
                        say("${s.name} deleted.")
                    } catch (e: Exception) {
                        say(errorText(e))
                    }
                }
            },
        )
    }
}

/** One skill's file from the hub, with where it comes from. */
@Composable
private fun FileSheet(hub: HubRepository, title: String, sub: String, desc: String?, path: String?, onDismiss: () -> Unit) {
    val c = Conclave.colors
    val file = rememberLoad(path) { path?.let { p -> hub.api { it.readDeviceFile("local", p) }.content } }
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.navigationBarsPadding().padding(horizontal = 16.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(title, style = ConclaveType.title)
            Text(sub, style = ConclaveType.meta, color = c.fg3)
            if (!desc.isNullOrBlank()) Text(desc, style = ConclaveType.body, color = c.fg2)
            file.value?.let { CodeBox(it, wrap = true) }
            file.error?.let { Text("Could not read the file. ${ExtensionWords.sentence(it)}", style = ConclaveType.meta, color = c.fault) }
            Spacer(Modifier.heightIn(min = 24.dp))
        }
    }
}

// ------------------------------------------------------------------ Commands

@Composable
private fun CommandsTab(hub: HubRepository, cwd: String?) {
    val c = Conclave.colors
    // the project's commands come from the inventory with cwd (web Commands.tsx); the hub's definitions fill previews
    val inv = rememberLoad(cwd) { hub.api { it.extensionsInventory(cwd, "command") } }
    val defs = rememberLoad(Unit) { hub.api { it.commands() } }
    var opened by remember { mutableStateOf<InventoryItem?>(null) }
    inv.error?.let { Failed("commands", it, inv.reload) }
    val all = inv.value.orEmpty().filter { it.source != "builtin" }
    val active = all.filter { it.active }.sortedBy { it.name.lowercase() }
    Heading("Yours and from plugins", active.size.toString())
    if (inv.value != null && active.isEmpty()) Text("No commands yet. Find some in Discover.", style = ConclaveType.body, color = c.fg2)
    active.forEach { cmd -> ItemRow("/${cmd.name}", cmd.description, ExtensionWords.sourceWord(cmd.source, cmd.plugin), onClick = { opened = cmd }) }
    val shadowed = all.filter { !it.active }
    if (shadowed.isNotEmpty()) {
        Heading("Shadowed", shadowed.size.toString())
        shadowed.forEach { s -> ItemRow("/${s.name}", "Not used: the ${s.shadowedBy?.let(ExtensionWords::scopeWord) ?: "other"} copy wins.", ExtensionWords.scopeWord(s.scope), dim = true, onClick = { opened = s }) }
    }
    val builtin = defs.value.orEmpty().filter { it.source == "builtin" }
    if (builtin.isNotEmpty()) {
        Heading("Built in", builtin.size.toString())
        builtin.forEach { cmd -> ItemRow("/${cmd.name}", cmd.description, null) }
    }
    opened?.let { item ->
        val def = ExtensionWords.defFor(item, defs.value.orEmpty())
        // no definition (a project or shadowed copy): show the file as it is
        val file = rememberLoad(item.path, def) { if (def == null) item.path?.let { p -> hub.api { it.readDeviceFile("local", p) }.content } else null }
        val body = def?.body ?: file.value
        var args by remember(item.name) { mutableStateOf("") }
        ModalBottomSheet(onDismissRequest = { opened = null }) {
            Column(Modifier.navigationBarsPadding().padding(horizontal = 16.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("/${item.name}" + (def?.argumentHint?.let { " $it" } ?: ""), style = ConclaveType.title)
                Text(listOfNotNull(ExtensionWords.sourceWord(item.source, item.plugin), def?.model, item.path).joinToString(", "), style = ConclaveType.meta, color = c.fg3)
                item.description?.let { Text(it, style = ConclaveType.body, color = c.fg2) }
                file.error?.let { Text("Could not read the file. ${ExtensionWords.sentence(it)}", style = ConclaveType.meta, color = c.fault) }
                if (body != null) {
                    Heading(if (def != null) "Template" else "File")
                    CodeBox(body, wrap = true)
                }
                if (def != null) {
                    Heading("Try the arguments")
                    OutlinedTextField(args, { args = it }, singleLine = true, placeholder = { Text(def.argumentHint ?: "arguments") }, modifier = Modifier.fillMaxWidth())
                    Text("What the agent gets. Shell snippets and @file references fill in when it runs.", style = ConclaveType.meta, color = c.fg3)
                    CodeBox(ExtensionWords.substitute(def.body, args, def.argStyle), wrap = true)
                }
                Spacer(Modifier.heightIn(min = 24.dp))
            }
        }
    }
}

// ------------------------------------------------------------------ Plugins

@Composable
private fun PluginsTab(hub: HubRepository, say: (String) -> Unit) {
    var view by rememberSaveable { mutableStateOf("installed") }
    var open by remember { mutableStateOf<String?>(null) }
    val installed = rememberLoad(Unit) {
        hub.api { client -> client.pluginList().map { p -> runCatching { client.pluginDetail(p.name) }.getOrDefault(p) } }
    }
    Segmented(view, listOf("installed" to "Installed${installed.value?.let { " ${it.size}" } ?: ""}", "marketplace" to "Marketplace"), { view = it }, Modifier.fillMaxWidth())
    if (view == "installed") InstalledList(hub, installed, say, onOpen = { open = it }, onBrowse = { view = "marketplace" })
    else MarketplaceView(hub, say, onOpen = { open = it }, onInstalled = { name -> installed.reload(); open = name })
    open?.let { name -> PluginSheet(hub, name, say, onClose = { open = null }, onChanged = installed.reload) }
}

@Composable
private fun InstalledList(hub: HubRepository, installed: Loaded<List<PluginDetail>>, say: (String) -> Unit, onOpen: (String) -> Unit, onBrowse: () -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    val flips = remember { mutableStateMapOf<String, Boolean>() }
    installed.error?.let { Failed("plugins", it, installed.reload) }
    val list = installed.value ?: return
    val on = list.count { flips[it.name] ?: it.enabled }
    Spacer(Modifier.heightIn(min = 12.dp))
    if (list.isEmpty()) {
        Text("No plugins yet. A plugin adds agents, commands, skills, hooks and MCP servers in one install.", style = ConclaveType.body, color = c.fg2)
        TextButton(onClick = onBrowse) { Text("Browse the marketplace") }
        return
    }
    Text(
        (if (list.size == 1) if (on == 1) "Your one plugin is on." else "Your one plugin is off." else if (on == list.size) "All ${list.size} are on." else "$on of ${list.size} are on.") +
            " A plugin that is off stays installed and loads nothing. Open one to see everything it adds.",
        style = ConclaveType.meta, color = c.fg2,
    )
    list.filter { it.depsCommand != null }.takeIf { it.isNotEmpty() }?.let { noDeps ->
        Text("Could not install the Node packages of ${noDeps.joinToString(", ") { it.name }}, so its hooks may fail. Run on the hub: ${noDeps.joinToString(" ; ") { it.depsCommand.orEmpty() }}", style = ConclaveType.meta, color = c.warn)
    }
    list.forEach { p ->
        val enabled = flips[p.name] ?: p.enabled
        val adds = ExtensionWords.pluginAdds(p)
        val meta = ExtensionWords.pluginSource(p.source) + if (adds.isNotEmpty()) ", ${if (enabled) "adds" else "would add"} ${adds.joinToString(", ")}" else ""
        ItemRow(p.name + (p.manifest.version?.let { "  $it" } ?: "") + if (enabled) "" else "  off", p.manifest.description, meta, dim = !enabled, onClick = { onOpen(p.name) }, trailing = {
            Switch(checked = enabled, onCheckedChange = { v ->
                flips[p.name] = v
                scope.launch {
                    try {
                        hub.api { it.setPluginEnabled(p.name, v) }
                    } catch (e: Exception) {
                        flips[p.name] = !v
                        say(errorText(e))
                    }
                }
            })
        })
    }
}

/** One plugin: on or off, its hooks, where it is from, what it adds, Update and Remove (web PluginSheet). */
@Composable
private fun PluginSheet(hub: HubRepository, name: String, say: (String) -> Unit, onClose: () -> Unit, onChanged: () -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    val detail = rememberLoad(name) { hub.api { it.pluginDetail(name) } }
    var removing by remember { mutableStateOf(false) }
    var updating by remember { mutableStateOf(false) }
    fun change(block: suspend () -> Unit) = scope.launch {
        try {
            block()
            detail.reload()
            onChanged()
        } catch (e: Exception) {
            say(errorText(e))
        }
    }
    ModalBottomSheet(onDismissRequest = onClose) {
        Column(Modifier.navigationBarsPadding().padding(horizontal = 16.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(name, style = ConclaveType.title)
            detail.error?.let { e ->
                Text(
                    if (e.startsWith("unknown plugin")) "No plugin called $name is installed. It may have been removed. Find it in the Marketplace to install it again."
                    else "Failed. $e Check that the hub is running, then open the plugin again.",
                    style = ConclaveType.body, color = c.fg2,
                )
            }
            val d = detail.value
            if (d == null && detail.error == null) Text("Loading the plugin.", style = ConclaveType.meta, color = c.fg3)
            if (d != null) {
                Text(listOf(d.manifest.version?.let { "version $it" } ?: "no version", ExtensionWords.pluginSource(d.source), if (d.enabled) "enabled" else "disabled").joinToString(", "), style = ConclaveType.meta, color = c.fg3)
                d.manifest.description?.let { Text(it, style = ConclaveType.body, color = c.fg2) }
                ItemRow("Enabled", if (d.enabled) "Its parts load in new sessions." else "Nothing loads. It stays installed.", null, trailing = {
                    Switch(checked = d.enabled, onCheckedChange = { v -> change { hub.api { it.setPluginEnabled(d.name, v) } } })
                })
                val hooks = ExtensionWords.hookCount(d)
                if (hooks > 0) {
                    ItemRow("Hooks", if (d.hooksEnabled != false) "${ExtensionWords.plural(hooks, "hook")} run on the hub in new sessions." else "Off. Skills, commands and agents still load.", null, trailing = {
                        Switch(checked = d.hooksEnabled != false, enabled = d.enabled, onCheckedChange = { v -> change { hub.api { it.setPluginHooks(d.name, v) } } })
                    })
                }
                val author = (d.manifest.author as? JsonPrimitive)?.content ?: ((d.manifest.author as? kotlinx.serialization.json.JsonObject)?.get("name") as? JsonPrimitive)?.content
                author?.let { Kv("Author", it) }
                d.manifest.homepage?.let { Kv("Homepage", it) }
                d.manifest.repository?.let { Kv("Repository", it, mono = true) }
                d.manifest.license?.let { Kv("License", it) }
                d.manifest.keywords.takeIf { it.isNotEmpty() }?.let { Kv("Keywords", it.joinToString(", ")) }
                Kv("Source", d.source, mono = true)
                Kv("Folder", d.dir, mono = true)
                val adds = ExtensionWords.pluginAdds(d)
                Heading("What it adds")
                Text((if (adds.isNotEmpty()) "${adds.joinToString(", ")}." else "Nothing Conclave can load yet.") + if (!d.enabled && adds.isNotEmpty()) " None of it loads while the plugin is off." else "", style = ConclaveType.meta, color = c.fg2)
                if (d.agents.isNotEmpty()) {
                    Heading("Agents", d.agents.size.toString())
                    d.agents.forEach { ItemRow(it.name, it.description, null) }
                }
                if (d.commands.isNotEmpty()) {
                    Heading("Commands", d.commands.size.toString())
                    d.commands.forEach { ItemRow("/${it.name}", it.description, null) }
                }
                if (d.skills.isNotEmpty()) {
                    Heading("Skills", d.skills.size.toString())
                    d.skills.forEach { ItemRow(it.name, it.description, null) }
                }
                if (hooks > 0) {
                    Heading("Hooks", hooks.toString())
                    d.hooks.forEach { (event, groups) ->
                        groups.forEach { g ->
                            val matcher = (g["matcher"] as? JsonPrimitive)?.content?.ifBlank { null }
                            (g["hooks"] as? kotlinx.serialization.json.JsonArray).orEmpty().forEach { h ->
                                val o = h as? kotlinx.serialization.json.JsonObject
                                val cmd = ((o?.get("command") ?: o?.get("prompt")) as? JsonPrimitive)?.content.orEmpty().replace(d.dir, "\${CLAUDE_PLUGIN_ROOT}")
                                ItemRow(event, cmd, matcher ?: "Always", mono = true)
                            }
                        }
                    }
                }
                if (d.mcpServers.isNotEmpty()) {
                    Heading("MCP servers", d.mcpServers.size.toString())
                    d.mcpServers.forEach { (n, cfg) ->
                        val run = (cfg["url"] as? JsonPrimitive)?.content ?: listOfNotNull((cfg["command"] as? JsonPrimitive)?.content).plus((cfg["args"] as? kotlinx.serialization.json.JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.content }).joinToString(" ")
                        ItemRow(n, run, null, mono = true)
                    }
                }
                Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { removing = true }) { Text("Remove", color = c.fault) }
                    Spacer(Modifier.weight(1f))
                    OutlinedButton(enabled = !updating, onClick = {
                        updating = true
                        scope.launch {
                            try {
                                val was = d.manifest.version
                                val now = hub.api { it.updatePlugin(d.name) }.manifest.version
                                say(if (now != null && was != null && now != was) "Updated ${d.name} from $was to $now." else "${d.name} is up to date${now?.let { " at $it" } ?: ""}.")
                                detail.reload()
                                onChanged()
                            } catch (e: Exception) {
                                say("Could not update ${d.name}. ${errorText(e)}")
                            } finally {
                                updating = false
                            }
                        }
                    }) { Text(if (updating) "Updating" else "Update") }
                }
            }
        }
    }
    val d = detail.value
    if (removing && d != null) {
        val adds = ExtensionWords.pluginAdds(d)
        ConfirmDialog(
            title = "Remove ${d.name}?",
            text = "Its ${if (adds.isNotEmpty()) adds.joinToString(", ") else "parts"} go away. Its folder and its data folder are deleted:\n${d.dir}\n${d.dir.replace(Regex("/[^/]+/?$"), "")}/.data/${d.name}\nSessions that used it keep their history.",
            confirmLabel = "Remove",
            destructive = true,
            onDismiss = { removing = false },
            onConfirm = {
                removing = false
                scope.launch {
                    try {
                        hub.api { it.deletePlugin(d.name) }
                        say("${d.name} removed.")
                        onChanged()
                        onClose()
                    } catch (e: Exception) {
                        say(errorText(e))
                    }
                }
            },
        )
    }
}

@Composable
private fun Kv(k: String, v: String, mono: Boolean = false) {
    val c = Conclave.colors
    Row(Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
        Text(k, style = ConclaveType.meta, color = c.fg3, modifier = Modifier.width(96.dp))
        Text(v, style = if (mono) CodeStyle else ConclaveType.meta, color = c.fg2, modifier = Modifier.weight(1f))
    }
}

/** Search every added marketplace, install with a warning, add a marketplace (web plugins/Marketplace.tsx). */
@Composable
private fun MarketplaceView(hub: HubRepository, say: (String) -> Unit, onOpen: (String) -> Unit, onInstalled: (String) -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var q by rememberSaveable { mutableStateOf("") }
    var debounced by remember { mutableStateOf("") }
    var have by rememberSaveable { mutableStateOf("all") }
    LaunchedEffect(q) {
        delay(220)
        debounced = q.trim()
    }
    val search = rememberLoad(debounced) { hub.api { it.searchMarketplace(debounced) } }
    var installing by remember { mutableStateOf<MarketplaceItem?>(null) }
    var busy by remember { mutableStateOf(false) }
    val data: MarketplaceSearch? = search.value
    val results = data?.results.orEmpty().filter { have == "all" || (have == "installed") == it.installed }
    Heading("Plugins in your marketplaces", data?.let { if (debounced.isNotEmpty() || have != "all") "${results.size} of ${it.results.size}" else it.results.size.toString() })
    OutlinedTextField(q, { q = it }, singleLine = true, placeholder = { Text("Search names, descriptions and categories") }, modifier = Modifier.fillMaxWidth())
    Row {
        listOf("all" to "All", "installed" to "Installed", "available" to "Not installed").forEach { (v, l) ->
            TextButton(onClick = { have = v }) { Text(l, color = if (have == v) c.fg else c.fg3) }
        }
    }
    search.error?.let { e ->
        Text("Failed. Could not search the marketplaces: $e Check the hub's network, then retry.", style = ConclaveType.meta, color = c.fault)
        TextButton(onClick = search.reload) { Text("Retry") }
    }
    if (data == null && search.error == null) Text("Fetching the marketplace list. The first search on a new hub clones it, which can take a minute.", style = ConclaveType.meta, color = c.fg3)
    if (data != null && results.isEmpty()) {
        Text(if (debounced.isNotEmpty() || have != "all") "No plugins match. Clear the search or pick another filter." else "No plugins in your marketplaces yet. Add a marketplace below.", style = ConclaveType.body, color = c.fg2)
    }
    results.forEach { r ->
        ItemRow(r.name + (r.version?.let { "  $it" } ?: ""), r.description, listOfNotNull(r.category, r.marketplace, ExtensionWords.kindWords(r.sourceKind)).joinToString(", "), trailing = {
            if (r.installed) TextButton(onClick = { onOpen(r.name) }) { StateWordText(if (r.enabled) "installed" else "installed, off", StateTone.DIM) }
            else OutlinedButton(onClick = { installing = r }) { Text("Install") }
        })
    }

    Heading("Add a marketplace")
    Text(
        "A repo or folder with .claude-plugin/marketplace.json, the format Claude Code and Codex use." +
            (data?.marketplaces?.takeIf { it.isNotEmpty() }?.let { m -> " Added: " + m.joinToString(", ") { "${it.name} (${ExtensionWords.plural(it.plugins, "plugin")})" } + "." } ?: ""),
        style = ConclaveType.meta, color = c.fg2,
    )
    var src by remember { mutableStateOf("") }
    var addError by remember { mutableStateOf<String?>(null) }
    var adding by remember { mutableStateOf(false) }
    val local = ExtensionWords.marketplaceSourceError(src)
    Row(verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
            src, { src = it; addError = null }, singleLine = true, textStyle = CodeStyle, modifier = Modifier.weight(1f),
            label = { Text("Source") }, placeholder = { Text("anthropics/skills") }, isError = (local ?: addError) != null,
            supportingText = { Text(local ?: addError ?: "owner/repo, a git URL, or a path on the hub.") },
        )
        Spacer(Modifier.width(8.dp))
        OutlinedButton(enabled = src.isNotBlank() && local == null && !adding, onClick = {
            adding = true
            scope.launch {
                try {
                    hub.api { it.addMarketplace(src.trim()) }
                    src = ""
                    say("Marketplace added. Its plugins are in the list now.")
                    search.reload()
                } catch (e: Exception) {
                    addError = errorText(e)
                } finally {
                    adding = false
                }
            }
        }) { Text(if (adding) "Adding" else "Add") }
    }

    installing?.let { item ->
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { installing = null },
            title = { Text("Install ${item.name}?") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    item.description?.let { Text(it) }
                    Kv("Marketplace", item.marketplace)
                    item.category?.let { Kv("Category", it) }
                    item.version?.let { Kv("Version", it) }
                    Kv("Comes from", ExtensionWords.kindWords(item.sourceKind))
                    Kv("Installs", item.install, mono = true)
                    Text("A plugin can add hooks and MCP servers. Hooks run commands on the hub at session events, and MCP servers start programs on the hub. Install only plugins you trust.", color = c.warn, style = ConclaveType.meta)
                    Text("After the install you see exactly what it added, and you can turn it off there.", color = c.fg3, style = ConclaveType.meta)
                }
            },
            confirmButton = {
                TextButton(enabled = !busy, onClick = {
                    busy = true
                    scope.launch {
                        try {
                            val p = hub.api { it.installPluginFrom(item.install) }
                            say("${p.name} installed.")
                            installing = null
                            search.reload()
                            onInstalled(p.name)
                        } catch (e: Exception) {
                            say("${errorText(e)} Check that the hub can reach the marketplace, then try again.")
                        } finally {
                            busy = false
                        }
                    }
                }) { Text(if (busy) "Installing" else "Install") }
            },
            dismissButton = { TextButton(onClick = { installing = null }) { Text("Cancel") } },
        )
    }
}
