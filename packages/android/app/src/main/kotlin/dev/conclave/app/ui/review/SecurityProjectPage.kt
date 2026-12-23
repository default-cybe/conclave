package dev.conclave.app.ui.review

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.ui.common.LoadingBox
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.MessagesEffect
import dev.conclave.app.ui.common.StateWordText
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.solidButtonColors
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.SecurityProjectStore.Status
import dev.conclave.client.logic.CweNames
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.GroupTarget
import dev.conclave.client.logic.ReviewBoard
import dev.conclave.client.logic.SecurityProjects
import dev.conclave.client.logic.Start
import dev.conclave.client.logic.StateTone
import dev.conclave.client.model.ReviewRow
import dev.conclave.client.model.SecurityBug
import dev.conclave.client.model.SecurityProject
import dev.conclave.client.model.SecurityProjectDetail
import dev.conclave.client.model.SecurityProjectPatch
import dev.conclave.client.model.SecurityProjectSession
import dev.conclave.client.model.SecurityRetest
import dev.conclave.client.model.SecurityTest
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.ZoneOffset

private enum class ProjectTab(val label: String) {
    OVERVIEW("Overview"), FINDINGS("Findings"), ENDPOINTS("Endpoints"), WEAKNESSES("Weaknesses"), BUGS("Bugs"), CHATS("Chats"), SETUP("Setup")
}

/** Rows of a list on the Overview; its tab has all of them. */
private const val FEW = 8

private val PAD = Modifier.padding(horizontal = 16.dp)

/** An error's words inside a sentence that ends itself. */
internal fun reason(e: Throwable) = errorText(e).trimEnd('.')

/**
 * One Security project (web ProjectPage.tsx): a target's folder and scope,
 * and what all its chats found together. The attack map is on the web only.
 * Everything a chat recorded can come from a hostile target: it shows as
 * plain text, never as Markdown or a link.
 */
@Composable
fun SecurityProjectPage(id: String, onBack: () -> Unit, onOpenRow: (ReviewRow, Boolean) -> Unit, onOpenChat: (String) -> Unit, onNewChat: (GroupTarget) -> Unit) {
    val hub = LocalAppContainer.current.hub
    val vm: SecurityProjectViewModel = viewModel(key = "security-project:$id") { SecurityProjectViewModel(hub, id) }
    val state by vm.store.state.collectAsState()
    val toasts = rememberToasts()
    val scope = rememberCoroutineScope()
    MessagesEffect(vm.messages, toasts)
    LifecycleResumeEffect(id) {
        vm.refresh()
        onPauseOrDispose {}
    }
    val d = state.detail
    var menu by remember { mutableStateOf(false) }
    var editing by rememberSaveable { mutableStateOf<String?>(null) }
    Scaffold(
        topBar = {
            TopBar(d?.project?.name ?: "Project", onBack = onBack, newChat = false, actions = {
                if (d != null) Box {
                    IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreVert, contentDescription = "Project actions") }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        DropdownMenuItem(text = { Text("Rename") }, onClick = { menu = false; editing = "name" })
                        DropdownMenuItem(text = { Text(if (d.project.archived) "Restore" else "Archive") }, onClick = { menu = false; vm.archive(!d.project.archived) })
                    }
                }
            })
        },
        snackbarHost = { ToastHost(toasts) },
        containerColor = Conclave.colors.bg,
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize(), contentAlignment = Alignment.TopCenter) {
            when {
                d != null -> OpenProject(d, state.error, vm, onOpenRow, onOpenChat, onNewChat, say = { toasts.post(it) }, onEditBrief = { editing = "brief" })
                state.status == Status.LOADING -> LoadingBox()
                state.status == Status.UNAVAILABLE -> Quiet("This hub does not keep Security projects yet. Update the hub to use them.", Modifier.padding(16.dp))
                state.status == Status.GONE -> Column(Modifier.fillMaxWidth().padding(vertical = 16.dp)) {
                    Quiet("This project is not on the hub.", PAD)
                    TextButton(onClick = onBack, modifier = Modifier.padding(horizontal = 4.dp)) { Text("All projects") }
                }
                else -> Column(Modifier.fillMaxWidth().padding(vertical = 16.dp)) {
                    Alert("The project could not be read: ${state.error?.let(::reason)}.", PAD)
                    TextButton(onClick = vm::refresh, modifier = Modifier.padding(horizontal = 4.dp)) { Text("Try again") }
                }
            }
        }
    }
    val what = editing
    if (d != null && what != null) {
        EditProject(what, d.project, onClose = { editing = null }, latest = { vm.store.state.value.detail?.project }) { p, done, result ->
            scope.launch { result(vm.patch(p, done)) }
        }
    }
}

@Composable
private fun OpenProject(
    d: SecurityProjectDetail,
    error: Exception?,
    vm: SecurityProjectViewModel,
    onOpenRow: (ReviewRow, Boolean) -> Unit,
    onOpenChat: (String) -> Unit,
    onNewChat: (GroupTarget) -> Unit,
    say: (String) -> Unit,
    onEditBrief: () -> Unit,
) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    val devices by hub.devices.collectAsState()
    val sessions by hub.sessions.collectAsState()
    val me by hub.me.collectAsState()
    val saved by vm.rows.collectAsState()
    var tab by rememberSaveable { mutableStateOf(ProjectTab.OVERVIEW) }
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    /** The tab a finding was opened from: Back returns there. */
    var from by rememberSaveable { mutableStateOf(ProjectTab.FINDINGS) }
    var closed by rememberSaveable { mutableStateOf(false) }
    var verdict by rememberSaveable { mutableStateOf<String?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    var only by rememberSaveable { mutableStateOf("all") }
    var openEndpoint by rememberSaveable { mutableStateOf<String?>(null) }

    // a note saved here is newer than the project's last read
    val rows = remember(d.findings, saved) {
        val byId = saved.associateBy { it.id }
        ReviewBoard.newest(d.findings.map { byId[it.id] ?: it })
    }
    val endpoints = remember(d.surface, d.tests, rows) { SecurityProjects.endpoints(d.surface, rows, d.tests.orEmpty()) }
    val weaknesses = remember(rows) { SecurityProjects.weaknesses(rows) }
    val project = d.project
    val device = deviceName(project.device, devices)
    val online = project.device == Start.HUB || devices.firstOrNull { it.id == project.device }?.online == true
    val securityOn = Start.modeOn(me?.preferences, "security")
    val newChat = {
        when {
            // Home puts an online device in place of an offline one, and the chat would not be this project's
            !online -> say("$device is offline. A chat of this project can start once it is back.")
            !securityOn -> say("Security is off in Settings. Turn it on to start a chat here.")
            else -> onNewChat(GroupTarget(project.device, project.cwd))
        }
    }
    val show = { r: ReviewRow -> from = tab; picked = r.id; tab = ProjectTab.FINDINGS }
    val leave = { picked = null; tab = from }
    val wide = Modifier.widthIn(max = 840.dp).fillMaxSize()
    val list = rememberLazyListState()

    val chosen = rows.firstOrNull { it.id == picked }
    if (chosen != null) {
        BackHandler(onBack = leave)
        LazyColumn(wide) {
            item { TextButton(onClick = leave, modifier = Modifier.padding(horizontal = 4.dp)) { Text(if (from == ProjectTab.FINDINGS) "Back to the list" else "Back to ${from.label}", color = c.fg2) } }
            item(key = chosen.id) { RowDetail(chosen, vm, devices, onOpenRow, SecurityProjects.retestsOf(d.retests, chosen.id)) }
        }
        return
    }

    LazyColumn(wide, state = list) {
        item(key = "head") {
            Column(PAD, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("${project.cwd} on $device${if (online) "" else " (offline)"}", style = ConclaveType.meta, color = c.fg3)
                val line = SecurityProjects.scopeLine(d.scope, device, LocalDate.now(ZoneOffset.UTC).toString())
                Text(line.text, style = ConclaveType.meta, color = if (line.warn) c.warn else c.fg3)
                if (!securityOn) Text("Security is off in Settings. What was recorded still shows here.", style = ConclaveType.meta, color = c.warn)
                Button(onClick = newChat, colors = solidButtonColors(), modifier = Modifier.padding(top = 4.dp)) { Text("New chat") }
            }
            if (project.archived) Notice("This project is archived. Its chats and findings are kept.", "Restore") { vm.archive(false) }
            if (error != null) Notice("The last read failed, so this may be old: ${reason(error)}.", "Try again", warn = true, onAction = vm::refresh)
        }
        item(key = "tabs") {
            val counts = mapOf(
                ProjectTab.FINDINGS to rows.count { it.status == null }, ProjectTab.ENDPOINTS to endpoints.size, ProjectTab.WEAKNESSES to weaknesses.count { it.cwe != null },
                ProjectTab.BUGS to d.bugs.size, ProjectTab.CHATS to d.sessions.size,
            )
            LinkTabs(tab, ProjectTab.entries.map { Triple(it, it.label, counts[it]?.takeIf { n -> n > 0 }) }, { from = it; tab = it }, role = Role.Tab)
            if (d.more && tab !in setOf(ProjectTab.BUGS, ProjectTab.CHATS, ProjectTab.SETUP)) Quiet("The newest ${rows.size} findings are shown. Older ones are still on the hub, so counts here are partial.", PAD)
        }
        when (tab) {
            ProjectTab.OVERVIEW -> if (d.sessions.isEmpty() && rows.isEmpty()) {
                item { Quiet("No chats yet. Start one in this folder: it gets the brief and the scope, and the entry points and findings it records show here.", Modifier.padding(16.dp)) }
                item { Brief(project, onEditBrief) }
            } else {
                val work = SecurityProjects.needsWork(rows)
                item { Text(SecurityProjects.countsLine(rows, endpoints, d.tests != null), style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) }
                item {
                    ReviewPart("Needs work now", work.size.takeIf { it > 0 }?.toString(), if (work.size > FEW) "All findings" to { tab = ProjectTab.FINDINGS } else null)
                    if (work.isEmpty()) Quiet("No open finding that is confirmed or partial.", Modifier.padding(horizontal = 16.dp, vertical = 12.dp))
                }
                items(work.take(FEW), key = { "w:" + it.id }) { r -> RowItem(r, vm, scoped = true) { show(r) } }
                item {
                    val repeats = rows.count { it.status == null && it.state != "refuted" } - work.size
                    if (repeats > 0) Quiet("$repeats earlier ${if (repeats == 1) "record" else "records"} of the same findings left out.", Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
                    Brief(project, onEditBrief)
                    ReviewPart("Chats", d.sessions.size.takeIf { it > 0 }?.toString(), if (d.sessions.size > FEW) "All chats" to { tab = ProjectTab.CHATS } else null)
                }
                items(d.sessions.take(FEW), key = { "c:" + it.id }) { ChatRow(it, sessions.firstOrNull { s -> s.id == it.id }, onOpenChat) }
                if (d.sweeps.isNotEmpty()) item {
                    ReviewPart("Sweeps", "${d.sweeps.size}")
                    d.sweeps.forEach { s ->
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Column(Modifier.weight(1f)) {
                                Text(s.huntClass, style = ConclaveType.code, color = c.fg)
                                Text(SecurityProjects.sweepLine(s), style = ConclaveType.meta, color = c.fg3)
                            }
                            if (s.checked < s.sites) StateWordText("partial", StateTone.WARN)
                        }
                    }
                }
            }
            ProjectTab.FINDINGS -> findingRows(rows, vm, closed, verdict, query, { closed = it }, { verdict = it }, { query = it }) { show(it) }
            ProjectTab.ENDPOINTS -> endpointRows(d, endpoints, vm, only, { only = it }, openEndpoint, { openEndpoint = it }, onOpenChat) { show(it) }
            ProjectTab.WEAKNESSES -> {
                if (weaknesses.isEmpty()) item { Quiet("No weaknesses yet. They come from the CWE of each confirmed or partial finding.", Modifier.padding(16.dp)) }
                weaknesses.forEach { w ->
                    item(key = "cwe:" + w.cwe) {
                        ReviewPart(w.cwe ?: "No weakness named", "${w.rows.size}")
                        CweNames.of(w.cwe)?.let { Quiet(it, Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp)) }
                    }
                    items(w.rows, key = { "x:" + it.id }) { r -> RowItem(r, vm, scoped = true) { show(r) } }
                }
            }
            ProjectTab.BUGS -> {
                item {
                    Quiet(
                        if (d.bugs.isEmpty()) "No bug has this target. Ask a chat to add one with ${project.name} as its target." else "Bugs on the Bug dashboard whose target is named ${project.name}. Upper and lower case do not matter.",
                        Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                    )
                }
                items(SecurityProjects.bugs(d.bugs), key = { "b:" + it.id }) { BugRow(it, SecurityProjects.retestsOf(d.retests, it.id)) }
            }
            ProjectTab.CHATS -> {
                if (d.sessions.isEmpty()) item { Quiet("No chats yet. A new one starts in this folder with the project's brief, scope and findings.", Modifier.padding(16.dp)) }
                items(d.sessions, key = { "c:" + it.id }) { ChatRow(it, sessions.firstOrNull { s -> s.id == it.id }, onOpenChat) }
            }
            ProjectTab.SETUP -> item { ProjectSetup(d, vm, owner = me?.isOwner == true) { Brief(project, onEditBrief) } }
        }
        item(key = "end") { Box(Modifier.heightIn(min = 32.dp)) }
    }
}

// ===================================================================== parts

@Composable
internal fun Quiet(text: String, modifier: Modifier = Modifier) {
    Text(text, style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = modifier)
}

/** A problem, read out when it appears. */
@Composable
internal fun Alert(text: String, modifier: Modifier = Modifier, color: Color = Conclave.colors.fault) {
    Text(text, style = ConclaveType.meta, color = color, modifier = modifier.semantics { liveRegion = LiveRegionMode.Polite })
}

@Composable
internal fun Notice(text: String, action: String, warn: Boolean = false, onAction: () -> Unit) {
    val c = Conclave.colors
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Alert(text, Modifier.weight(1f), if (warn) c.warn else c.fg2)
        TextButton(onClick = onAction) { Text(action) }
    }
}

/** Text links in one line that scrolls, the current one underlined: tabs, or a filter. */
@Composable
internal fun <T> LinkTabs(value: T, options: List<Triple<T, String, Int?>>, onChange: (T) -> Unit, role: Role = Role.RadioButton) {
    val c = Conclave.colors
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp).selectableGroup()) {
        options.forEach { (v, label, count) ->
            val on = v == value
            Row(
                Modifier.selectable(selected = on, role = role, onClick = { onChange(v) }).heightIn(min = 48.dp).padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                Text(label, style = ConclaveType.button, color = if (on) c.fg else c.fg3, textDecoration = if (on) TextDecoration.Underline else null)
                if (count != null) Text("$count", style = ConclaveType.metaNum, color = c.fg3)
            }
        }
    }
}

@Composable
private fun Brief(project: SecurityProject, onEdit: () -> Unit) {
    ReviewPart("Brief", action = "Edit brief" to onEdit)
    if (project.brief.isEmpty()) {
        Quiet("No brief yet. New chats start with it: the goal, and what to leave alone.", Modifier.padding(horizontal = 16.dp, vertical = 12.dp))
    } else {
        Text(project.brief, style = ConclaveType.body, color = Conclave.colors.fg2, modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp))
    }
}

@Composable
private fun ChatRow(chat: SecurityProjectSession, live: dev.conclave.client.model.Session?, onOpen: (String) -> Unit) {
    val c = Conclave.colors
    val state = SecurityProjects.chatState(live?.status?.name?.lowercase() ?: chat.status)
    Row(
        Modifier.fillMaxWidth().clickable(onClickLabel = "Open chat", role = Role.Button) { onOpen(chat.id) }.heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(live?.title?.ifEmpty { null } ?: chat.title.ifEmpty { "Untitled chat" }, style = ConclaveType.rowTitle, color = c.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(
                listOf(plural(chat.findings, "finding"), Format.modelLabel(chat.model), Format.relative(maxOf(chat.updatedAt, live?.updatedAt ?: 0))).filter { it.isNotEmpty() }.joinToString(" · "),
                style = ConclaveType.meta, color = c.fg3,
            )
        }
        if (state != null) StateWordText(state.first, state.second)
    }
}

/** What each retest said, newest first. */
@Composable
internal fun Retests(list: List<SecurityRetest>) {
    val c = Conclave.colors
    list.forEach { r ->
        val (word, tone) = SecurityProjects.retestWord(r.result)
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
            Row {
                StateWordText(word, tone, Modifier.weight(1f))
                Text(Format.relative(r.at), style = ConclaveType.metaNum, color = c.fg3)
            }
            if (r.evidence.isNotEmpty()) Text(r.evidence, style = ConclaveType.meta, color = c.fg2)
        }
    }
}

@Composable
private fun BugRow(bug: SecurityBug, retests: List<SecurityRetest>) {
    val c = Conclave.colors
    var open by rememberSaveable(bug.id) { mutableStateOf(false) }
    val (status, tone) = SecurityProjects.bugStatus(bug.status)
    Column(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(bug.title, style = ConclaveType.rowTitle, color = c.fg)
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                StateWordText(bug.severity + (bug.cvss?.let { " $it" } ?: ""), SecurityProjects.severityTone(bug.severity))
                StateWordText(status, tone)
                if (bug.cwe.isNotEmpty()) Text(bug.cwe, style = ConclaveType.meta, color = c.fg2, maxLines = 1)
            }
            if (bug.ref.isNotEmpty()) Text(bug.ref, style = ConclaveType.code, color = c.fg3)
            if (bug.note.isNotEmpty()) Text(bug.note, style = ConclaveType.meta, color = c.fg2)
        }
        if (retests.isNotEmpty()) {
            val last = SecurityProjects.retestWord(retests[0].result).first
            TextButton(onClick = { open = !open }, modifier = Modifier.padding(horizontal = 4.dp).semantics { stateDescription = if (open) "Expanded" else "Collapsed" }) {
                Text("${plural(retests.size, "retest")}, last: $last", color = c.fg2)
            }
            if (open) Retests(retests)
        }
        HorizontalDivider(PAD, thickness = 1.dp, color = c.rule)
    }
}

// ===================================================================== findings and endpoints

private fun LazyListScope.findingRows(
    rows: List<ReviewRow>, vm: ReviewRowsViewModel, closed: Boolean, verdict: String?, query: String,
    onClosed: (Boolean) -> Unit, onVerdict: (String?) -> Unit, onQuery: (String) -> Unit, onPick: (ReviewRow) -> Unit,
) {
    if (rows.isEmpty()) return item { Quiet("No findings yet. A chat of this project adds them as it records them.", Modifier.padding(16.dp)) }
    val matching = ReviewBoard.pick(rows, ReviewBoard.Filter(query = query))
    val (shut, open) = matching.partition { it.status != null }
    val found = if (closed) shut else open
    val shown = if (verdict == null) found else found.filter { it.state == verdict }
    item(key = "filters") {
        val counts = ReviewBoard.countStates(found)
        LinkTabs(closed, listOf(Triple(false, "Open", open.size), Triple(true, "Closed", shut.size)), onClosed)
        LinkTabs(verdict, listOf<String?>(null).plus(ReviewBoard.STATES).map { Triple(it, it?.replaceFirstChar(Char::uppercase) ?: "Any verdict", if (it == null) found.size else counts[it]) }, onVerdict)
        OutlinedTextField(query, onQuery, placeholder = { Text("Search findings, places, notes") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp))
        if (shown.isEmpty()) Quiet("No ${if (closed) "closed" else "open"} findings${if (query.isNotBlank() || verdict != null) " match" else ""}.", Modifier.padding(16.dp))
    }
    items(shown, key = { "f:" + it.id }) { r -> RowItem(r, vm, scoped = true) { onPick(r) } }
}

private fun LazyListScope.endpointRows(
    d: SecurityProjectDetail, all: List<SecurityProjects.Endpoint>, vm: ReviewRowsViewModel, only: String, onOnly: (String) -> Unit,
    open: String?, onOpen: (String?) -> Unit, onOpenChat: (String) -> Unit, onPick: (ReviewRow) -> Unit,
) {
    if (all.isEmpty()) return item { Quiet("No entry points yet. A hunt adds them when its recon ends.", Modifier.padding(16.dp)) }
    val untested = all.filter { it.tests.isEmpty() }
    val quiet = all.filter { it.rows.isEmpty() }
    val shown = when {
        only == "untested" && d.tests != null -> untested
        only == "quiet" -> quiet
        else -> all
    }
    item(key = "filters") {
        LinkTabs(only, listOfNotNull(Triple("all", "All", all.size), if (d.tests != null) Triple("untested", "Not tested", untested.size) else null, Triple("quiet", "No finding yet", quiet.size)), onOnly)
        if (only == "quiet") Quiet("No finding yet does not mean it was tested or is safe.", PAD)
        if (shown.isEmpty()) Quiet(if (only == "untested") "Every entry point has a test." else "Every entry point has a finding.", Modifier.padding(16.dp))
    }
    val chats = d.sessions.mapTo(HashSet()) { it.id }
    items(shown, key = { "e:" + it.key }) { e -> EndpointRow(e, d.tests != null, vm, e.key == open, chats, { onOpen(if (e.key == open) null else e.key) }, onOpenChat, onPick) }
}

@Composable
private fun EndpointRow(
    e: SecurityProjects.Endpoint, tested: Boolean, vm: ReviewRowsViewModel, open: Boolean, chats: Set<String>,
    onToggle: () -> Unit, onOpenChat: (String) -> Unit, onPick: (ReviewRow) -> Unit,
) {
    val c = Conclave.colors
    val more = e.rows.isNotEmpty() || e.tests.isNotEmpty()
    Column {
        Row(
            Modifier.fillMaxWidth()
                .then(if (more) Modifier.clickable(onClickLabel = if (open) "Hide details" else "Show details", role = Role.Button, onClick = onToggle).semantics { stateDescription = if (open) "Expanded" else "Collapsed" } else Modifier)
                .heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                if (e.method.isNotEmpty()) Text(e.method, style = ConclaveType.meta, color = c.fg3)
                Text(ReviewBoard.label(e.path), style = ConclaveType.code, color = c.fg)
                Text(e.where.joinToString(", ").ifEmpty { "Handler not recorded" }, style = ConclaveType.meta, color = c.fg3)
                val words = listOfNotNull(if (tested) SecurityProjects.coverage(e.tests) else null, if (e.rows.isNotEmpty()) plural(e.rows.size, "finding") else if (tested) null else "no finding yet")
                Text(words.joinToString(" · "), style = ConclaveType.meta, color = if (e.tests.any { it.result == "vulnerable" }) c.fault else c.fg2)
            }
            if (more) Icon(if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, contentDescription = null, tint = c.fg3, modifier = Modifier.align(Alignment.CenterVertically))
        }
        if (open && more) Column(Modifier.padding(start = 16.dp)) {
            e.tests.forEach { TestRow(it, it.sessionId in chats, onOpenChat) }
            e.rows.forEach { r -> RowItem(r, vm, scoped = true) { onPick(r) } }
        }
        HorizontalDivider(PAD, thickness = 1.dp, color = c.rule)
    }
}

/** One test: its weakness, role and result; a tap opens the evidence. */
@Composable
private fun TestRow(t: SecurityTest, hasChat: Boolean, onOpenChat: (String) -> Unit) {
    val c = Conclave.colors
    var open by rememberSaveable(t.weakness, t.role) { mutableStateOf(false) }
    Column {
        Row(
            Modifier.fillMaxWidth().clickable(onClickLabel = if (open) "Hide evidence" else "Show evidence", role = Role.Button) { open = !open }
                .semantics { stateDescription = if (open) "Expanded" else "Collapsed" }.heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f)) {
                Text(listOfNotNull(t.weakness, CweNames.of(t.weakness)).joinToString(" "), style = ConclaveType.body, color = c.fg)
                Text("${if (t.role.isEmpty()) "without a login" else "as ${t.role}"}, ${Format.relative(t.at)}", style = ConclaveType.meta, color = c.fg3)
            }
            StateWordText(t.result, SecurityProjects.RESULT_TONE[t.result] ?: StateTone.DIM)
        }
        if (open) {
            Text(t.evidence.ifEmpty { "No evidence was recorded." }, style = ConclaveType.meta, color = c.fg2, modifier = PAD)
            if (hasChat) TextButton(onClick = { onOpenChat(t.sessionId) }, modifier = Modifier.padding(horizontal = 4.dp)) { Text("Open the chat") }
        }
    }
}

// ===================================================================== finding status

/**
 * Whether a finding is still open (web FindingStatus.tsx): marked fixed,
 * dismissed with a reason, or opened again. The hunt's verdict stays as it is.
 */
@Composable
internal fun FindingStatus(row: ReviewRow, vm: ReviewRowsViewModel) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var asking by rememberSaveable(row.id) { mutableStateOf(false) }
    var why by rememberSaveable(row.id) { mutableStateOf("") }
    var error by remember(row.id) { mutableStateOf<String?>(null) }
    var busy by remember(row.id) { mutableStateOf(false) }
    val save = { status: String, reason: String? ->
        if (!busy) {
            busy = true
            error = null
            scope.launch {
                error = vm.saveStatus(row, status, reason)
                busy = false
                if (error == null) {
                    asking = false
                    why = ""
                }
            }
        }
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        HorizontalDivider(thickness = 1.dp, color = c.rule)
        Text("Status: ${row.status ?: "open"}", style = ConclaveType.body, color = c.fg, modifier = Modifier.padding(top = 10.dp).semantics { liveRegion = LiveRegionMode.Polite })
        if (row.status != null && !row.statusReason.isNullOrEmpty()) Text(row.statusReason.orEmpty(), style = ConclaveType.meta, color = c.fg2)
        Row {
            if (row.status != null) {
                TextButton(onClick = { save("open", null) }, enabled = !busy) { Text("Reopen") }
            } else {
                TextButton(onClick = { save("fixed", null) }, enabled = !busy) { Text("Mark fixed") }
                TextButton(onClick = { error = null; asking = true }, enabled = !busy) { Text("Dismiss") }
            }
        }
        if (!asking) error?.let { Alert(it) }
        HorizontalDivider(thickness = 1.dp, color = c.rule)
    }
    if (asking) {
        FormDialog("Dismiss finding", "Dismiss", busy, onClose = { asking = false; error = null }, onSave = { if (why.isBlank()) error = "Say why, so no chat reports it again." else save("dismissed", why.trim()) }) {
            FormField("Reason", why, { why = it.take(SecurityProjects.REASON_MAX) }, "Chats of this project read it, so they do not report the finding again.", error, lines = 4)
        }
    }
}

// ===================================================================== forms

/** A form over the page. A tap outside does not close it, so nothing typed is lost by a slip. */
@Composable
internal fun FormDialog(title: String, save: String, busy: Boolean, onClose: () -> Unit, onSave: () -> Unit, content: @Composable () -> Unit) {
    AlertDialog(
        onDismissRequest = onClose,
        properties = DialogProperties(dismissOnClickOutside = false),
        title = { Text(title) },
        text = { Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) { content() } },
        confirmButton = { TextButton(onClick = onSave, enabled = !busy) { Text(if (busy) "Saving…" else save) } },
        dismissButton = { TextButton(onClick = onClose) { Text("Cancel") } },
    )
}

/** A field with its help, or what is wrong with it, under it. [mono]: hosts and labels, with no autocorrect. */
@Composable
internal fun FormField(label: String, value: String, onChange: (String) -> Unit, help: String? = null, error: String? = null, lines: Int = 1, mono: Boolean = false, placeholder: String? = null) {
    OutlinedTextField(
        value, onChange,
        label = { Text(label) },
        placeholder = placeholder?.let { { Text(it) } },
        supportingText = (error ?: help)?.let { { Text(it, Modifier.semantics { if (error != null) liveRegion = LiveRegionMode.Polite }) } },
        isError = error != null,
        singleLine = lines == 1,
        minLines = lines,
        maxLines = if (lines == 1) 1 else 10,
        textStyle = if (mono) ConclaveType.code else ConclaveType.body,
        keyboardOptions = if (mono) PLAIN_KEYS else SENTENCE_KEYS,
        modifier = Modifier.fillMaxWidth(),
    )
}

/** Rename and Edit brief: one field over the copy it was opened from, so a change made meanwhile is shown and not overwritten. */
@Composable
private fun EditProject(what: String, project: SecurityProject, onClose: () -> Unit, latest: () -> SecurityProject?, onSave: (SecurityProjectPatch, String, (String?) -> Unit) -> Unit) {
    val name = what == "name"
    val of = { p: SecurityProject -> if (name) p.name else p.brief }
    var text by rememberSaveable { mutableStateOf(of(project)) }
    var fromText by rememberSaveable { mutableStateOf(of(project)) }
    var fromAt by rememberSaveable { mutableLongStateOf(project.updatedAt) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val save = save@{
        if (name && text.isBlank()) {
            error = "Give the project a name."
            return@save
        }
        busy = true
        onSave(SecurityProjectPatch(name = if (name) text.trim() else null, brief = if (name) null else text.trim(), updatedAt = fromAt), if (name) "Renamed the project" else "Saved the brief") { failed ->
            busy = false
            if (failed == null) {
                onClose()
            } else {
                val now = latest() ?: project
                error = if (of(now) == fromText) failed else "It changed while you were editing, and now reads: ${of(now).ifEmpty { "(empty)" }} Save again to replace it with yours."
                fromText = of(now)
                fromAt = now.updatedAt
            }
        }
    }
    FormDialog(if (name) "Rename project" else "Edit brief", "Save", busy, onClose, save) {
        if (name) {
            FormField("Name", text, { text = it.take(SecurityProjects.NAME_MAX) }, "Bugs are matched to the project by this name.", error)
        } else {
            FormField("What every chat of this project is told", text, { text = it.take(SecurityProjects.BRIEF_MAX) }, "New chats start with it.", error, lines = 6)
        }
    }
}
