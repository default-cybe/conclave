package dev.conclave.app.ui.search

import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.app.ui.theme.ThemeMode
import dev.conclave.client.logic.Commands
import dev.conclave.client.logic.ModelRefs
import dev.conclave.client.logic.Palette
import dev.conclave.client.logic.Palette.Group
import dev.conclave.client.logic.Palette.Item
import dev.conclave.client.logic.Panel
import dev.conclave.client.logic.SessionModes
import dev.conclave.client.logic.Start
import dev.conclave.client.logic.StartMode
import dev.conclave.client.model.CreateSessionInput
import dev.conclave.client.model.MemoryEntry
import dev.conclave.client.model.Routine
import dev.conclave.client.model.SearchHit
import dev.conclave.client.model.SessionKind
import dev.conclave.client.model.SessionMode
import dev.conclave.client.model.SessionPatch
import dev.conclave.client.model.WorkflowSummary
import dev.conclave.client.workflows
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Search, as the web's command palette on a phone (components/CommandPalette.tsx,
 * a full height sheet): one field, then Actions, Chats, Sessions, Pages,
 * Agents, Models and Memory as you type. ">" limits to actions, "@" to chats
 * and sessions, "#" to memory; the commands used lately on this phone come
 * first (client logic/Palette.kt). From three letters the hub's message
 * search follows under Messages. Switch model, agent or style for the open
 * conversation ([currentId]), Run a routine now and Run a workflow open a
 * list of their own; Back returns to all commands.
 *
 * [onGo] opens a page by its Palette.PAGES key (or "pair", "import",
 * "workflow-library"); [onOpen] a conversation; [onNew] Home in a mode;
 * [onMessage] a conversation at a message; [onMemory] Memory on one entry
 * (id, text); [onWorkflow] the library's launch form for one workflow.
 *
 * Commands and settings writes run in the app's scope: Search closes as
 * soon as a row is picked, and a call on its way still finishes.
 */
@Composable
fun SearchScreen(
    currentId: String?,
    onClose: () -> Unit,
    onOpen: (String) -> Unit,
    onGo: (String) -> Unit,
    onNew: (StartMode) -> Unit,
    onMessage: (String, String) -> Unit = { s, _ -> onOpen(s) },
    onMemory: (String, String) -> Unit = { _, _ -> onGo("memory") },
    onWorkflow: (String) -> Unit = { onGo("workflow-library") },
) {
    val container = LocalAppContainer.current
    val hub = container.hub
    val c = Conclave.colors
    val context = LocalContext.current.applicationContext
    // the app's scope on the main thread: closing Search must not cancel a command (see [Commands.launch])
    val scope = remember { CoroutineScope(container.appScope.coroutineContext + Dispatchers.Main.immediate) }
    val sessions by hub.sessions.collectAsStateWithLifecycle()
    val agents by hub.agents.collectAsStateWithLifecycle()
    val models by hub.models.collectAsStateWithLifecycle()
    val me by hub.me.collectAsStateWithLifecycle()
    val settings by container.settings.state.collectAsStateWithLifecycle()
    val recent = settings?.paletteRecent.orEmpty()
    val systemDark = isSystemInDarkTheme()
    val dark = when (settings?.theme) {
        ThemeMode.DARK -> true
        ThemeMode.LIGHT -> false
        else -> systemDark
    }
    // root, or a sub list: model, agent, mode (style), routine, workflow
    var sub by rememberSaveable { mutableStateOf<String?>(null) }
    var q by rememberSaveable { mutableStateOf("") }
    var hits by remember { mutableStateOf<List<SearchHit>>(emptyList()) }
    var memory by remember { mutableStateOf<List<MemoryEntry>>(emptyList()) }
    var routines by remember { mutableStateOf<List<Routine>>(emptyList()) }
    var workflows by remember { mutableStateOf<List<WorkflowSummary>>(emptyList()) }
    val current = sessions.firstOrNull { it.id == currentId }
    val owner = me?.role != "member"
    val (prefix, query) = if (sub == null) Palette.parse(q) else null to q.trim()

    fun say(text: String) = Toast.makeText(context, text, Toast.LENGTH_SHORT).show()
    fun attempt(done: String? = null, block: suspend () -> Unit) = Commands.launch(scope, { say(errorText(it)) }) {
        block()
        if (done != null) say(done)
    }
    fun back() {
        if (sub != null) {
            sub = null
            q = ""
        } else {
            onClose()
        }
    }
    BackHandler(enabled = sub != null) { back() }

    // the message search: from three letters, a moment after typing stops; a newer query cancels the older
    LaunchedEffect(query, sub, prefix) {
        hits = emptyList()
        if (sub != null || prefix != null || query.length < 3) return@LaunchedEffect
        delay(220)
        hits = runCatching { hub.api { it.search(query) } }.getOrDefault(emptyList())
    }
    // memory matches from two letters, without a limit or with "#"
    LaunchedEffect(query, sub, prefix) {
        if (sub != null || !(prefix == null || prefix == '#') || query.length < 2) {
            memory = emptyList()
            return@LaunchedEffect
        }
        delay(250)
        memory = runCatching { hub.api { it.searchMemory(query, limit = 10) } }.getOrDefault(memory)
    }
    LaunchedEffect(sub) {
        when (sub) {
            "routine" -> routines = runCatching { hub.api { it.routines() } }.getOrDefault(emptyList())
            "workflow" -> workflows = runCatching { hub.api { it.workflows() } }.getOrDefault(emptyList()).filter { it.runnable }
        }
    }

    // a model: the open conversation takes it (a session with messages hands off); with none open a new chat starts on it
    fun useModel(ref: String) = attempt {
        val cur = current
        if (cur != null) {
            hub.putSession(hub.api { if (!cur.isChat && cur.stats.messages > 0) it.handoff(cur.id, ref) else it.updateSession(cur.id, SessionPatch(model = ref)) })
        } else {
            val s = hub.api { it.createSession(CreateSessionInput(model = ref, kind = SessionKind.CHAT)) }
            hub.putSession(s)
            onOpen(s.id)
        }
    }
    fun patchCurrent(patch: SessionPatch) = current?.let { cur -> attempt { hub.putSession(hub.api { it.updateSession(cur.id, patch) }) } }

    val items: List<Item> = remember(sub, sessions, agents, models, memory, routines, workflows, current, owner, dark, me) {
        val modelRows = { detail: (String) -> String ->
            models.filter { it.enabled }.flatMap { g ->
                // a chat runs on the hub: coding agents are for sessions, as in the composer's picker
                // shortcut: with nothing open a harness is left out (it needs a device), as the iPad does not ask for one either
                g.models.filter { !((current == null || current.isChat) && ModelRefs.isHarness(it.ref)) }.map { m ->
                    val name = ModelRefs.displayName(m.ref)
                    Item("model:" + m.ref, Group.MODELS, name, detail(g.name.ifBlank { g.provider }), text = "$name ${m.id} ${m.ref} ${g.name}")
                }
            }
        }
        when (sub) {
            "model" -> return@remember modelRows { it }
            "agent" -> return@remember agents.filter { it.primary != false }.map { Item("agent:" + it.name, Group.AGENTS, it.name, it.description.ifBlank { null }, text = "${it.name} ${it.description}") }
            "mode" -> return@remember SessionMode.entries.map { Item("style:" + it.wire, Group.STYLE, SessionModes.label(it), text = "${SessionModes.label(it)} style mode") }
            "routine" -> return@remember routines.map { Item("routine:" + it.id, Group.RUN_ROUTINE, it.name, text = it.name) }
            "workflow" -> return@remember workflows.map { Item("workflow:" + it.id, Group.RUN_WORKFLOW, it.name.ifBlank { it.id }, it.description.ifBlank { null }, text = "${it.name} ${it.description}") }
        }
        val list = mutableListOf<Item>()
        fun action(id: String, label: String, top: Boolean = false, text: String = label) = list.add(Item(id, Group.ACTIONS, label, text = text, top = top))
        action("chat:new", "New chat", top = true)
        action("new", "New session", top = true)
        action("routine:new", "New routine", top = true)
        action("theme", if (dark) "Switch to light theme" else "Switch to dark theme", top = true)
        action("pair", "Pair a device", top = true)
        action("inbox", "Open inbox", top = true)
        action("import", "Import past chats")
        // a new session that starts in a style, as the web's "New plan session"
        SessionMode.entries.filter { it != SessionMode.AGENT && it != SessionMode.CHAT }.forEach { m ->
            val label = SessionModes.label(m)
            action("new:" + m.wire, "New ${label.lowercase()} session", text = "New $label session mode style")
        }
        StartMode.entries.forEach { m -> action("mode:" + m.wire, "${m.label} mode", text = "${m.label} mode switch start") }
        action("today", "Open Today, the day plan")
        action("reflect", "Open Reflect, your report and nightly learnings")
        if (owner) action("shares", "Open Shares")
        if (owner) action("projects", "Open Shared projects")
        action("run", "Run a routine now")
        action("workflow", "Run a workflow")
        if (current != null) {
            action("model", if (current.isChat) "Switch model for this chat" else "Switch model for this session", top = true)
            if (!current.isChat) {
                action("agent", "Switch agent for this session")
                // the composer calls it Style; "mode" still finds it
                action("mode", "Switch style for this session", text = "Switch style mode for this session")
            }
        }
        // chats, then sessions, newest first
        val convos = sessions.filter { !it.archived && it.incognito != true }.sortedByDescending { it.updatedAt }
        convos.filter { it.isChat }.forEachIndexed { i, s ->
            val model = ModelRefs.displayName(s.model)
            list.add(Item("c:" + s.id, Group.CHATS, Panel.title(s), model, text = "${Panel.title(s)} chat $model", top = i < 3))
        }
        convos.filter { !it.isChat }.forEachIndexed { i, s ->
            val model = ModelRefs.displayName(s.model)
            list.add(Item("s:" + s.id, Group.SESSIONS, Panel.title(s), "${s.agent}, $model", text = "${Panel.title(s)} ${s.agent} $model", top = i < 6))
        }
        // a member's Search has no owner pages; Meetings off (Settings, Modes): not offered
        Palette.pages(owner, Start.modeOn(me?.preferences, "meetings"), security = Start.modeOn(me?.preferences, "security")).forEach { (key, label, words) ->
            list.add(Item("go:$key", Group.PAGES, label, text = "$label page go to $words"))
        }
        agents.filter { it.primary != false }.forEach { list.add(Item("agent:" + it.name, Group.AGENTS, it.name, it.description.ifBlank { null }, text = "${it.name} ${it.description}")) }
        list += modelRows { g -> when { current?.isChat == true -> "Use for this chat"; current != null -> "Use for this session"; else -> g } }
        memory.forEach { list.add(Item("mem:" + it.id, Group.MEMORY, it.content, it.kind.wire, text = it.content)) }
        list
    }
    val groups = remember(items, q, recent, sub) { Palette.shown(items, q, recent, sub = sub != null) }
    val messages = hits.map { h -> Item("hit:" + h.sessionId + ":" + h.messageId, Group.SESSIONS, h.snippet.replace(Regex("[*_`#>]+"), "").replace(Regex("\\s+"), " ").trim(), h.title.ifBlank { null }) }

    fun choose(i: Item) {
        if (Palette.remembered(i)) scope.launch { container.settings.setPaletteRecent(Palette.pushRecent(recent, i.id)) }
        val kind = i.id.substringBefore(':')
        val rest = i.id.substringAfter(':', "")
        // a sub list stays open in place of the commands
        if (sub == null && i.id in setOf("run", "workflow", "model", "agent", "mode")) {
            sub = when (i.id) {
                "run" -> "routine"
                else -> i.id
            }
            q = ""
            return
        }
        when (kind) {
            "c", "s" -> onOpen(rest)
            "hit" -> onMessage(rest.substringBefore(':'), rest.substringAfter(':'))
            "go" -> onGo(rest)
            "mem" -> onMemory(rest, i.label)
            "chat" -> onNew(StartMode.CHAT)
            "new" -> SessionMode.entries.firstOrNull { it.wire == rest }?.let { m ->
                attempt {
                    val s = hub.api { it.createSession(CreateSessionInput(mode = m)) }
                    hub.putSession(s)
                    onOpen(s.id)
                }
            } ?: onNew(StartMode.CODE)
            // shortcut: Android has no routine editor yet (#514), so New routine opens Routines; open the editor once it exists
            "routine" -> if (rest == "new") onGo("routines") else {
                attempt("Started ${i.label}.") { hub.api { it.runRoutine(rest) } }
            }
            "workflow" -> onWorkflow(rest)
            "theme" -> scope.launch { container.settings.setTheme(if (dark) ThemeMode.LIGHT else ThemeMode.DARK) }
            "pair", "inbox", "import", "today", "reflect", "shares", "projects" -> onGo(kind)
            "mode" -> StartMode.from(rest)?.let(onNew)
            "model" -> useModel(rest)
            "agent" -> if (sub == "agent") patchCurrent(SessionPatch(agent = rest)) else attempt {
                val s = hub.api { it.createSession(CreateSessionInput(agent = rest)) }
                hub.putSession(s)
                onOpen(s.id)
            }
            "style" -> SessionMode.entries.firstOrNull { it.wire == rest }?.let { patchCurrent(SessionPatch(mode = it)) }
        }
        onClose()
    }

    val focus = remember { FocusRequester() }
    LaunchedEffect(sub) { runCatching { focus.requestFocus() } }
    val placeholder = when (sub) {
        "model" -> "Pick a model"
        "agent" -> "Pick an agent"
        "mode" -> "Pick a style"
        "routine" -> "Run a routine"
        "workflow" -> "Run a workflow"
        else -> "Search or run a command"
    }
    Column(Modifier.fillMaxSize().background(c.bgRaise).statusBarsPadding().imePadding()) {
        Row(Modifier.fillMaxWidth().height(56.dp).padding(start = if (sub != null) 4.dp else 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            if (sub != null) {
                IconButton(onClick = ::back, modifier = Modifier.size(48.dp)) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back to all commands", tint = c.fg3, modifier = Modifier.size(20.dp))
                }
            }
            BasicTextField(
                value = q,
                onValueChange = { q = it },
                singleLine = true,
                textStyle = ConclaveType.body.copy(fontSize = 16.sp, color = c.fg),
                cursorBrush = SolidColor(c.signal),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                // Enter runs the first row, as on the web
                keyboardActions = KeyboardActions(onGo = { (groups.firstOrNull()?.second?.firstOrNull() ?: messages.firstOrNull())?.let(::choose) }),
                modifier = Modifier.weight(1f).focusRequester(focus).semantics { contentDescription = placeholder },
                decorationBox = { inner ->
                    Box {
                        if (q.isEmpty()) Text(placeholder, style = ConclaveType.body.copy(fontSize = 16.sp), color = c.fg3, maxLines = 1)
                        inner()
                    }
                },
            )
            TextButton(onClick = onClose) { Text("Cancel", style = ConclaveType.body.copy(fontSize = 15.sp), color = c.fg2) }
        }
        HorizontalDivider(thickness = 1.dp, color = c.rule)
        LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 4.dp)) {
            if (groups.isEmpty() && messages.isEmpty()) {
                item(key = "empty") {
                    Text(
                        if (query.length >= 3) "Nothing matches \"$query\"." else if (prefix == '#') "Type to search memory." else "No matches.",
                        style = ConclaveType.meta.copy(fontSize = 13.sp),
                        color = c.fg3,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 24.dp),
                    )
                }
            }
            groups.forEach { (g, rows) ->
                item(key = "h:" + g.name) { Head(g.words) }
                items(rows, key = { g.name + ":" + it.id }) { PaletteRow(it) { choose(it) } }
            }
            if (messages.isNotEmpty()) {
                item(key = "h:messages") { Head("Messages") }
                items(messages, key = { it.id }) { PaletteRow(it) { choose(it) } }
            }
            item(key = "foot") { Spacer(Modifier.height(24.dp)) }
        }
    }
}

@Composable
private fun Head(words: String) {
    Text(
        words,
        style = ConclaveType.meta.copy(fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
        color = Conclave.colors.fg3,
        modifier = Modifier.padding(start = 8.dp, end = 8.dp, top = 12.dp, bottom = 4.dp).semantics { heading() },
    )
}

/** A row: its words, then the detail in fg-3 on the same line, as the web's. 44dp to touch. */
@Composable
private fun PaletteRow(i: Item, onClick: () -> Unit) {
    val c = Conclave.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(onClick = onClick).padding(horizontal = 8.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(i.label, style = ConclaveType.body.copy(fontSize = 15.sp), color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        i.detail?.let {
            Spacer(Modifier.width(8.dp))
            // capped: unweighted, a long agent description would take the whole row and hide the name
            Text(it, style = ConclaveType.meta.copy(fontSize = 13.sp), color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 180.dp))
        }
    }
}
