package dev.conclave.app.ui.review

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.ui.chat.FindingCard
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.Segmented
import dev.conclave.app.ui.common.StateWordText
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.outlineButtonBorder
import dev.conclave.app.ui.common.outlineButtonColors
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.CweNames
import dev.conclave.client.logic.ReviewBoard
import dev.conclave.client.logic.ReviewDesk
import dev.conclave.client.logic.Start
import dev.conclave.client.logic.StartMode
import dev.conclave.client.model.Message
import dev.conclave.client.model.ReviewRow
import dev.conclave.client.model.SecurityRetest
import dev.conclave.client.model.Session
import kotlin.math.roundToInt

/**
 * A finding to open when its session opens (web hubRows setFocus): on its
 * desk ([chat] false) or in the chat. Taken once.
 */
object ReviewFocus {
    private val pending = HashMap<String, Pair<String, Boolean>>()

    @Synchronized
    fun set(sessionId: String, messageId: String, chat: Boolean) {
        pending[sessionId] = messageId to chat
    }

    @Synchronized
    fun take(sessionId: String): Pair<String, Boolean>? = pending.remove(sessionId)
}

private fun cap(s: String) = s.replaceFirstChar { it.uppercase() }

internal fun plural(n: Int, word: String) = "$n ${if (n == 1) word else word + "s"}"

internal fun deviceName(id: String, devices: List<dev.conclave.client.model.Device>) = devices.firstOrNull { it.id == id }?.name ?: id.ifEmpty { "unknown device" }

// ===================================================================== the session's desk

/**
 * One Security session's review desk (web ReviewDesk.tsx): its finding
 * notices read-only with their evidence, an imported SARIF/garak/KTAP file,
 * notes (on the hub, or on this phone for imports, incognito or an older
 * hub), the Markdown draft and local tools; its evidence map and the views
 * across projects in tabs.
 */
@Composable
fun ReviewDeskPane(session: Session, messages: List<Message>, focus: String?, onShowChat: (String?) -> Unit, onOpenRow: (ReviewRow, Boolean) -> Unit) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    val context = LocalContext.current
    val vm: ReviewDeskViewModel = viewModel(key = "review-desk:${session.id}") { ReviewDeskViewModel(hub, session.id, session.isIncognito) }
    var view by rememberSaveable(session.id) { mutableStateOf("session") }
    // a view saved before the graph became this session's map
    if (view == "graph") view = "map"
    val rows by vm.rows.collectAsState()
    val loads by vm.sessionLoads.collectAsState()
    val imported by vm.imported.collectAsState()
    val importError by vm.importError.collectAsState()
    val source by vm.source.collectAsState()
    val group by vm.group.collectAsState()
    val query by vm.query.collectAsState()
    val picked by vm.picked.collectAsState()
    val memory by vm.memory.collectAsState()
    var tools by remember { mutableStateOf(false) }
    var said by remember { mutableStateOf<String?>(null) }
    val findings = remember(messages) { ReviewDesk.findingItems(messages) }
    val project = ReviewBoard.projectName(session.cwd).takeIf { session.cwd.isNotEmpty() } ?: session.title
    LaunchedEffect(session.id, findings.size) {
        // an incognito session never syncs: its notes stay on this phone
        if (!session.isIncognito && findings.isNotEmpty()) vm.loadSession(session.id, force = findings.any { f -> rows.none { it.id == f.messageId } } && loads[session.id] == Load.READY)
    }
    // the map needs the hub's rows even when the transcript shows no finding
    LaunchedEffect(session.id, view) { if (view == "map" && !session.isIncognito) vm.loadSession(session.id) }
    LaunchedEffect(focus) { focus?.let { view = "session"; vm.pickSource(ReviewDesk.Source.SESSION); vm.picked.value = ReviewDesk.keyOf(it) } }
    val notes = vm.notes(findings, rows, memory)
    val draft = { ReviewDesk.draftMarkdown(project, findings, imported, notes) }
    val pick = rememberReportPicker(onReport = vm::setImport, onError = vm::importFailed)
    val saveDraft = rememberDraftSaver(draft) { said = it }
    if (tools) LocalToolsSheet { tools = false }

    val src = if (source == ReviewDesk.Source.IMPORT && imported != null) ReviewDesk.Source.IMPORT else ReviewDesk.Source.SESSION
    val items = if (src == ReviewDesk.Source.IMPORT) imported!!.items else findings
    val shown = ReviewDesk.filterItems(items, group, query)
    val chosen = shown.firstOrNull { it.key == picked }
    val openHere = { id: String -> view = "session"; vm.pickSource(ReviewDesk.Source.SESSION); vm.query.value = ""; vm.picked.value = ReviewDesk.keyOf(id) }

    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp)) {
            listOf("session" to "This session (${findings.size})", "map" to "Map", "inbox" to "All findings", "assets" to "Assets", "compare" to "Compare").forEach { (k, w) ->
                TextButton(onClick = { view = k }) { Text(w, color = if (view == k) c.fg else c.fg3, style = ConclaveType.meta) }
            }
        }
        if (view == "map") {
            HuntMap(vm, onPick = openHere)
            return@Column
        }
        if (view != "session") {
            ProjectViews(view, onOpen = { r, chat -> if (r.sessionId == session.id) { if (chat) onShowChat(r.id) else openHere(r.id) } else onOpenRow(r, chat) }, onTools = { tools = true })
            return@Column
        }
        if (chosen != null) {
            LazyColumn(Modifier.fillMaxSize()) {
                item { TextButton(onClick = { vm.picked.value = null }, modifier = Modifier.padding(horizontal = 8.dp)) { Text("Back to the list", color = c.fg2) } }
                item { DeskDetail(chosen, vm, rows, loads[session.id], notes[chosen.key], onShowChat) }
            }
            return@Column
        }
        LazyColumn(Modifier.fillMaxSize()) {
            item {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Review desk", style = ConclaveType.meta, color = c.fg3)
                    Text(project, style = ConclaveType.title, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(listOf(session.cwd, "read-only").filter { it.isNotEmpty() }.joinToString(" · "), style = ConclaveType.meta, color = c.fg3, maxLines = 2)
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        OutlinedButton(onClick = pick, colors = outlineButtonColors(), border = outlineButtonBorder()) { Text("Import report…") }
                        TextButton(onClick = { tools = true }) { Text("Local tools", color = c.fg2) }
                        if (findings.isNotEmpty() || imported != null) {
                            TextButton(onClick = { copyText(context, "Review draft", draft()); said = "Copied the review draft." }) { Text("Copy draft", color = c.fg2) }
                            TextButton(onClick = { saveDraft(ReviewDesk.draftFileName(project)) }) { Text("Save draft", color = c.fg2) }
                        }
                    }
                    said?.let { Text(it, style = ConclaveType.meta, color = c.fg3) }
                    importError?.let { Text(it, style = ConclaveType.body, color = c.fault, modifier = Modifier.semantics { contentDescription = it }) }
                }
            }
            if (findings.isEmpty() && imported == null) {
                item {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("No findings in this session yet. When a hunt posts one, it shows here with its evidence, grouped by state.", style = ConclaveType.body, color = c.fg2)
                        TextButton(onClick = { onShowChat(null) }) { Text("Open chat", color = c.fg2) }
                        listOf(
                            "Findings" to "The finding notices of this session, read-only, with the runs, the refuter and the assumptions.",
                            "Reports" to "A SARIF, garak or KTAP file you open here. Read on this device, never sent to the model.",
                            "Draft" to "Notes and remediation per row, copied or saved as Markdown. Never submitted.",
                        ).forEach { (k, v) -> Row { Text(k, style = ConclaveType.meta, color = c.fg2, modifier = Modifier.size(width = 80.dp, height = 40.dp)); Text(v, style = ConclaveType.meta, color = c.fg3) } }
                    }
                }
                return@LazyColumn
            }
            imported?.let { imp ->
                item {
                    Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Segmented(src, listOf(ReviewDesk.Source.SESSION to "This session (${findings.size})", ReviewDesk.Source.IMPORT to "Imported ${imp.report.format} (${imp.items.size})"), vm::pickSource, Modifier.fillMaxWidth())
                        if (src == ReviewDesk.Source.IMPORT) Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "Imported ${imp.report.format} report ${imp.name}. Read on this device only, never sent to the model or the hub, not checked by Conclave. It goes when you leave this session." +
                                    if (imp.report.omitted > 0) " ${imp.report.omitted} more results in the file are not listed." else "",
                                style = ConclaveType.meta, color = c.fg2, modifier = Modifier.weight(1f),
                            )
                            TextButton(onClick = vm::removeImport) { Text("Remove", color = c.fg2) }
                        }
                    }
                }
            }
            item {
                ReviewStatusBar(ReviewDesk.breakdown(items, src, imported?.report), totals = src == ReviewDesk.Source.IMPORT && imported?.report?.totals != null, modifier = Modifier.padding(16.dp))
                val groups = ReviewDesk.breakdown(items, src)
                Row(Modifier.padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    ChoiceMenu("State", group, listOf(ReviewDesk.ALL to "All (${items.size})") + groups.map { it.label to "${cap(it.label)} (${it.count})" }, { vm.group.value = it })
                }
                OutlinedTextField(query, { vm.query.value = it }, placeholder = { Text("Filter by words") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp))
            }
            if (shown.isEmpty()) item {
                Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Nothing matches these filters.", style = ConclaveType.meta, color = c.fg3)
                    TextButton(onClick = { vm.group.value = ReviewDesk.ALL; vm.query.value = "" }) { Text("Clear them") }
                }
            }
            ReviewDesk.breakdown(items, src).map { it.label }.forEach { g ->
                val inG = shown.filter { it.group == g }
                if (inG.isNotEmpty()) {
                    item { ReviewPart(cap(g), "${inG.size}") }
                    items(inG, key = { it.key }) { i ->
                        ReviewRowLine(i.title, listOfNotNull(i.location, i.severity, if (notes[i.key] != null) "noted" else null), i.state, i.tone) { vm.picked.value = i.key }
                    }
                }
            }
        }
    }
}

/** The desk's Map tab (web HuntMap.tsx): the findings this session recorded, never another session's. */
@Composable
private fun HuntMap(vm: ReviewDeskViewModel, onPick: (String) -> Unit) {
    val c = Conclave.colors
    val rows by vm.rows.collectAsState()
    val loads by vm.sessionLoads.collectAsState()
    val errors by vm.sessionErrors.collectAsState()
    val mine = rows.filter { it.sessionId == vm.sessionId }
    val load = loads[vm.sessionId]
    val pad = Modifier.padding(16.dp)
    when {
        vm.incognito -> Text("An incognito session is not kept on the hub, so it has no map.", style = ConclaveType.body, color = c.fg2, modifier = pad)
        load == Load.UNAVAILABLE -> Text("This hub cannot read one session at a time yet, so no map is shown.", style = ConclaveType.body, color = c.fg2, modifier = pad)
        load == Load.ERROR -> Row(pad, verticalAlignment = Alignment.CenterVertically) {
            Text("The findings could not be read: ${errors[vm.sessionId]}.", style = ConclaveType.body, color = c.fault, modifier = Modifier.weight(1f))
            TextButton(onClick = { vm.loadSession(vm.sessionId) }) { Text("Try again") }
        }
        // a later read keeps the map on screen
        mine.isEmpty() && load != Load.READY -> Text("Loading the findings…", style = ConclaveType.meta, color = c.fg3, modifier = pad)
        else -> LazyColumn(Modifier.fillMaxSize()) { item { EvidenceMap(mine) { onPick(it.id) } } }
    }
}

@Composable
private fun DeskDetail(item: ReviewDesk.Item, vm: ReviewDeskViewModel, rows: List<ReviewRow>, load: Load?, local: ReviewDesk.Note?, onShowChat: (String?) -> Unit) {
    val c = Conclave.colors
    val memory by vm.memory.collectAsState()
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.Top) {
            Text((item.finding?.n?.takeIf { it > 0 }?.let { "Finding $it " } ?: "") + item.title, style = ConclaveType.title, color = c.fg, modifier = Modifier.weight(1f))
            StateWordText(item.state, item.tone)
        }
        Text(listOfNotNull(item.location, item.severity).joinToString(" · "), style = ConclaveType.code, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp))
        if (item.detail.isNotEmpty()) Text(item.detail, style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(16.dp))
        // the notice's evidence card, as in the chat; an imported row is the file's word only
        item.finding?.let { FindingCard(it, inset = 16.dp) } ?: if (item.messageId == null) Text("From the imported file. Conclave did not check it.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp)) else Unit
        item.messageId?.let { id -> TextButton(onClick = { onShowChat(id) }, modifier = Modifier.padding(horizontal = 8.dp)) { Text("Show in chat") } }
        val row = item.messageId?.let { id -> rows.firstOrNull { it.id == id && it.sessionId == vm.sessionId } }
        val why = when {
            item.messageId == null -> "Local only: kept on this phone for the imported file, never sent to the hub or the model. Gone when you leave this session."
            vm.incognito -> "Incognito: kept on this phone only, never synced to the hub."
            load == Load.UNAVAILABLE -> "This hub cannot keep notes yet: kept on this phone for this session only. Never sent to the model."
            load == Load.ERROR -> "Saved notes could not be read: kept on this phone only for now."
            else -> "Not on the hub yet: kept on this phone for this session only."
        }
        when {
            row != null && !vm.incognito -> HubNoteEditor(row, vm)
            item.messageId != null && !vm.incognito && (load == null || load == Load.LOADING || load == Load.IDLE) -> Text("Loading the notes…", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(16.dp))
            else -> LocalNoteEditor(memory[item.key] ?: local, { vm.saveLocal(item.key, it) }, why)
        }
    }
}

// ===================================================================== across projects

/** The Security desk page (web SecurityPage): the projects, and findings from every Security session. A hub without projects shows the findings alone. */
@Composable
fun ReviewPage(onBack: (() -> Unit)?, onOpenRow: (ReviewRow, Boolean) -> Unit, onOpenProject: (String) -> Unit, onNewProject: () -> Unit) {
    val c = Conclave.colors
    val hub = LocalAppContainer.current.hub
    val me by hub.me.collectAsState()
    val projects: SecurityProjectsViewModel = viewModel(key = "security-projects") { SecurityProjectsViewModel(hub) }
    val list by projects.list.collectAsState()
    LifecycleResumeEffect(Unit) {
        projects.refresh()
        onPauseOrDispose {}
    }
    var picked by rememberSaveable { mutableStateOf("projects") }
    val hasProjects = list.load != Load.UNAVAILABLE
    val view = if (picked == "projects" && !hasProjects) "inbox" else picked
    var tools by remember { mutableStateOf(false) }
    if (tools) LocalToolsSheet { tools = false }
    Scaffold(topBar = { TopBar("Security desk", onBack = onBack, actions = { TextButton(onClick = { tools = true }) { Text("Local tools", color = c.fg2) } }) }, containerColor = c.bg) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            Text("Findings from every Security session, by project. Read from your hub; nothing is scanned.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp))
            if (!Start.modeOn(me?.preferences, "security")) Text("Security is off in Settings. Findings already recorded still show here.", style = ConclaveType.meta, color = c.warn, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp)) {
                (listOfNotNull(if (hasProjects) "projects" to "Projects" else null) + listOf("inbox" to "All findings", "assets" to "Assets", "compare" to "Compare")).forEach { (k, w) ->
                    TextButton(onClick = { picked = k }) { Text(w, color = if (view == k) c.fg else c.fg3, style = ConclaveType.meta) }
                }
            }
            if (view == "projects") ProjectList(list, onOpenProject, onNewProject, onRetry = projects::refresh) else ProjectViews(view, onOpenRow, onTools = { tools = true })
        }
    }
}

/** All findings, Assets and Compare (web ProjectViews.tsx). One view model for the app's life on the page. */
@Composable
fun ProjectViews(view: String, onOpen: (ReviewRow, Boolean) -> Unit, onTools: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    val vm: ReviewInboxViewModel = viewModel(key = "review-inbox") { ReviewInboxViewModel(hub) }
    val state by vm.inbox.collectAsState()
    val all by vm.rows.collectAsState()
    val ids by vm.inboxIds.collectAsState()
    val next by vm.next.collectAsState()
    val more by vm.loadingMore.collectAsState()
    val error by vm.error.collectAsState()
    val sessions by hub.sessions.collectAsState()
    val devices by hub.devices.collectAsState()
    var filter by remember { mutableStateOf(ReviewBoard.Filter()) }
    var picked by remember(view) { mutableStateOf<String?>(null) }
    val inbox = remember(all, ids, sessions) { ReviewBoard.visible(ids.mapNotNull { id -> all.firstOrNull { it.id == id } }, sessions) }
    val pad = Modifier.padding(16.dp)
    when (state) {
        Load.IDLE, Load.LOADING -> return Text("Loading the findings…", style = ConclaveType.meta, color = c.fg3, modifier = pad)
        Load.UNAVAILABLE -> return Text("This hub does not list findings across sessions yet. Update the hub to use All findings, Assets and Compare, and to keep notes on the hub. Each session's own desk still works.", style = ConclaveType.body, color = c.fg2, modifier = pad)
        Load.ERROR -> return Row(pad, verticalAlignment = Alignment.CenterVertically) {
            Text("The findings could not be read: $error.", style = ConclaveType.body, color = c.fault, modifier = Modifier.weight(1f))
            TextButton(onClick = vm::refresh) { Text("Try again") }
        }
        Load.READY -> Unit
    }
    if (inbox.isEmpty()) return Text("No findings from Security sessions yet. When a hunt posts one, it shows here with its project, session and evidence.", style = ConclaveType.body, color = c.fg2, modifier = pad)
    val chosen = picked?.let { id -> all.firstOrNull { it.id == id } }
    if (chosen != null) {
        LazyColumn(Modifier.fillMaxSize()) {
            item { TextButton(onClick = { picked = null }, modifier = Modifier.padding(horizontal = 8.dp)) { Text("Back to the list", color = c.fg2) } }
            item { RowDetail(chosen, vm, devices, onOpen) }
        }
        return
    }
    val shown = ReviewBoard.pick(inbox, filter)
    LazyColumn(Modifier.fillMaxSize()) {
        item {
            Row(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(if (next != null) "The newest ${inbox.size} findings are loaded. Older ones are still on the hub, so counts here are partial." else "${plural(inbox.size, "finding")} from the hub, all loaded.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.weight(1f))
                if (next != null) TextButton(onClick = vm::loadMore, enabled = !more) { Text(if (more) "Loading…" else "Load more") }
                TextButton(onClick = vm::refresh) { Text("Refresh", color = c.fg2) }
            }
            if (error != null) Text("Loading more failed: $error.", style = ConclaveType.meta, color = c.fault, modifier = Modifier.padding(horizontal = 16.dp))
        }
        if (view != "compare") item { Filters(inbox, filter, devices) { f -> filter = f; if (f.session != ReviewDesk.ALL) vm.loadSession(f.session) } }
        when (view) {
            "inbox" -> if (shown.isEmpty()) item { NoMatch { filter = ReviewBoard.Filter() } } else items(shown, key = { it.id }) { r -> RowItem(r, vm) { picked = r.id } }
            "assets" -> if (shown.isEmpty()) item { NoMatch { filter = ReviewBoard.Filter() } } else assets(shown, devices, vm) { picked = it.id }
            "compare" -> item { Compare(inbox, sessions, devices, vm) { picked = it.id } }
        }
    }
}

@Composable
private fun NoMatch(onClear: () -> Unit) {
    Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("Nothing matches these filters.", style = ConclaveType.meta, color = Conclave.colors.fg3)
        TextButton(onClick = onClear) { Text("Clear them") }
    }
}

@Composable
private fun Filters(rows: List<ReviewRow>, f: ReviewBoard.Filter, devices: List<dev.conclave.client.model.Device>, onChange: (ReviewBoard.Filter) -> Unit) {
    val projects = ReviewBoard.projects(rows)
    val inProject = if (f.project == ReviewDesk.ALL) rows else rows.filter { ReviewBoard.projectKey(it) == f.project }
    val sessions = ReviewBoard.sessions(inProject)
    val counts = ReviewBoard.countStates(ReviewBoard.pick(rows, f.copy(state = ReviewDesk.ALL)))
    Column(Modifier.padding(horizontal = 8.dp)) {
        ChoiceMenu("Project", f.project, listOf(ReviewDesk.ALL to "All projects (${projects.size})") + projects.map { it.key to "${it.name} on ${deviceName(it.device, devices)} (${it.count})" }, { onChange(f.copy(project = it, session = ReviewDesk.ALL)) })
        ChoiceMenu("Session", f.session, listOf(ReviewDesk.ALL to "All sessions (${sessions.size})") + sessions.map { it.id to "${it.title.ifEmpty { "Untitled session" }} (${it.count})" }, { onChange(f.copy(session = it)) })
        ChoiceMenu("State", f.state, listOf(ReviewDesk.ALL to "All (${counts.values.sum()})") + ReviewBoard.STATES.map { it to "${cap(it)} (${counts[it]})" }, { onChange(f.copy(state = it)) })
        OutlinedTextField(f.query, { onChange(f.copy(query = it)) }, placeholder = { Text("Search findings, places, notes") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp))
    }
}

/** [scoped]: inside one project, which needs no name. */
@Composable
internal fun RowItem(r: ReviewRow, vm: ReviewRowsViewModel, extra: String? = null, scoped: Boolean = false, onClick: () -> Unit) {
    val drafts by vm.drafts.collectAsState()
    val noted = if (r.id in drafts) "draft" else if (r.note.isNotEmpty() || r.fix.isNotEmpty()) "noted" else null
    ReviewRowLine(r.title.ifEmpty { "Untitled finding" }, listOfNotNull(r.location.ifEmpty { null }, if (scoped) r.severity else ReviewBoard.projectName(r.cwd), r.sessionTitle, extra, r.status, noted), r.state, ReviewBoard.TONE.getValue(r.state), onClick = onClick)
}

private fun LazyListScope.assets(rows: List<ReviewRow>, devices: List<dev.conclave.client.model.Device>, vm: ReviewRowsViewModel, onPick: (ReviewRow) -> Unit) {
    item { Text("Grouped by the locations the findings record. Nothing is scanned or looked up.", style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) }
    for (g in ReviewBoard.assetGroups(rows)) {
        item(key = "p:" + g.project.key) { ReviewPart(g.project.name, "on ${deviceName(g.project.device, devices)}, ${g.assets.size + if (g.unknown.isEmpty()) 0 else 1}") }
        val list = g.assets.map { Triple(it.key, it.resource, it.rows) to "${ReviewBoard.stateWords(it.rows)}, ${plural(it.sessions, "session")}" } +
            if (g.unknown.isEmpty()) emptyList() else listOf(Triple(g.project.key + "\u0000?", "Unknown location", g.unknown) to "${ReviewBoard.stateWords(g.unknown)}, no place recorded")
        items(list, key = { it.first.first }) { (a, meta) -> AssetRow(a.second, meta, a.third, unknown = a.first.endsWith("\u0000?"), vm, onPick) }
    }
}

@Composable
private fun AssetRow(name: String, meta: String, rows: List<ReviewRow>, unknown: Boolean, vm: ReviewRowsViewModel, onPick: (ReviewRow) -> Unit) {
    val c = Conclave.colors
    var open by rememberSaveable(name) { mutableStateOf(false) }
    Column {
        Row(Modifier.fillMaxWidth().clickable(onClickLabel = if (open) "Hide findings" else "Show findings") { open = !open }.padding(horizontal = 16.dp, vertical = 10.dp)) {
            Column(Modifier.weight(1f)) {
                Text(name, style = if (unknown) ConclaveType.rowTitle else ConclaveType.code, color = if (unknown) c.fg2 else c.fg)
                Text(meta, style = ConclaveType.meta, color = c.fg3)
            }
            Text(plural(rows.size, "finding"), style = ConclaveType.meta, color = c.fg3)
        }
        if (open) Column(Modifier.padding(start = 16.dp)) { rows.forEach { r -> RowItem(r, vm) { onPick(r) } } }
    }
}

@Composable
private fun Compare(rows: List<ReviewRow>, sessions: List<Session>, devices: List<dev.conclave.client.model.Device>, vm: ReviewInboxViewModel, onPick: (ReviewRow) -> Unit) {
    val c = Conclave.colors
    val all by vm.rows.collectAsState()
    val loads by vm.sessionLoads.collectAsState()
    val complete by vm.complete.collectAsState()
    // the Security sessions this hub lists too, so a session with no row yet can be picked
    val hunts = sessions.filter { Start.modeOf(it) == StartMode.SECURITY && !it.isIncognito && it.cwd.isNotEmpty() }
    val infos = ReviewBoard.sessions(rows, hunts)
    val projects = infos.groupBy { ReviewBoard.projectKey(it.device, it.cwd) }.filterValues { it.size >= 2 }
    var project by rememberSaveable { mutableStateOf("") }
    var a by rememberSaveable { mutableStateOf("") }
    var b by rememberSaveable { mutableStateOf("") }
    if (projects.isEmpty()) return Text("A comparison needs two Security sessions in the same folder on the same device. None of the loaded projects has two yet.", style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(16.dp))
    val pk = project.takeIf { it in projects } ?: projects.keys.first()
    val list = projects.getValue(pk)
    // defaults: the newest as Later, the one before it as Earlier
    val later = list.firstOrNull { it.id == b } ?: list[0]
    val earlier = list.firstOrNull { it.id == a } ?: list.first { it.id != later.id }
    LaunchedEffect(earlier.id, later.id) { if (earlier.id != later.id) { vm.loadSession(earlier.id); vm.loadSession(later.id) } }
    val label = { s: ReviewBoard.SessionInfo -> s.title.ifEmpty { "Untitled session" } + if (s.at > 0) ", " + android.text.format.DateUtils.getRelativeTimeSpanString(s.at) else "" }
    Column(Modifier.padding(horizontal = 8.dp)) {
        ChoiceMenu("Project", pk, projects.map { (k, v) -> k to "${ReviewBoard.projectName(v[0].cwd)} on ${deviceName(v[0].device, devices)}" }, { project = it; a = ""; b = "" })
        ChoiceMenu("Earlier", earlier.id, list.map { it.id to label(it) }, { a = it })
        ChoiceMenu("Later", later.id, list.map { it.id to label(it) }, { b = it })
        Text("Findings match on their title and recorded location. Each session is read whole from the hub.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 8.dp))
        val la = loads[earlier.id]
        val lb = loads[later.id]
        val failed = listOf(la, lb).firstOrNull { it == Load.ERROR || it == Load.UNAVAILABLE }
        val m = Modifier.padding(8.dp)
        when {
            earlier.id == later.id -> Text("Pick two different sessions.", style = ConclaveType.body, color = c.warn, modifier = m)
            failed == Load.UNAVAILABLE -> Text("This hub cannot read one session at a time yet, so no comparison is shown.", style = ConclaveType.body, color = c.fault, modifier = m)
            failed != null -> Text("A session could not be read: ${vm.sessionErrors.collectAsState().value[earlier.id] ?: vm.sessionErrors.collectAsState().value[later.id]}. No comparison is shown.", style = ConclaveType.body, color = c.fault, modifier = m)
            la != Load.READY || lb != Load.READY || !ReviewBoard.sameProject(earlier, later) -> Text("Reading both sessions…", style = ConclaveType.meta, color = c.fg3, modifier = m)
            else -> {
                val res = ReviewBoard.compare(all.filter { it.sessionId == earlier.id }, all.filter { it.sessionId == later.id }, earlier.id in complete, later.id in complete)
                if (res.partial) Text("Partial: a session has more findings than were read. \"New\" and \"Not seen\" cover the loaded rows only and may be wrong.", style = ConclaveType.body, color = c.warn, modifier = m)
                Text("${res.both.size} in both, ${res.added.size} new in the later session, ${res.notSeen.size} not seen in it.", style = ConclaveType.body, color = c.fg2, modifier = m)
                MatchList("In both", "Recorded in both sessions.", res.both, later = true, moves = true, vm, onPick)
                MatchList(if (res.partial) "New in the loaded rows of the later session" else "New in the later session", "Recorded in the later session only.", res.added, later = true, moves = false, vm, onPick)
                MatchList(if (res.partial) "Not seen in the loaded rows of the later session" else "Not seen in the later session", "Recorded earlier, not recorded in the later session. Not seen does not mean fixed: the later session may not have looked.", res.notSeen, later = false, moves = false, vm, onPick)
            }
        }
    }
}

@Composable
private fun MatchList(title: String, help: String, matches: List<ReviewBoard.Match>, later: Boolean, moves: Boolean, vm: ReviewRowsViewModel, onPick: (ReviewRow) -> Unit) {
    val c = Conclave.colors
    ReviewPart(title, "${matches.size}")
    Text(help, style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
    if (matches.isEmpty()) Text("None.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp))
    matches.forEach { m ->
        val row = if (later) m.b[0] else m.a[0]
        val extra = listOfNotNull(if (moves && m.moved) "${m.from} then ${m.to}" else null, if (m.duplicates) "recorded ${m.a.size} and ${m.b.size} times" else null).joinToString(", ").ifEmpty { null }
        RowItem(row, vm, extra) { onPick(row) }
    }
}

/** One hub row: its record, the way to its session and chat, its evidence from the transcript, and its notes. */
@Composable
internal fun RowDetail(row: ReviewRow, vm: ReviewRowsViewModel, devices: List<dev.conclave.client.model.Device>, onOpen: (ReviewRow, Boolean) -> Unit, retests: List<SecurityRetest> = emptyList()) {
    val c = Conclave.colors
    val evidence by vm.evidence.collectAsState()
    val reading by vm.evidenceLoading.collectAsState()
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.padding(horizontal = 16.dp)) {
            Text(row.title.ifEmpty { "Untitled finding" }, style = ConclaveType.title, color = c.fg, modifier = Modifier.weight(1f))
            StateWordText(row.state, ReviewBoard.TONE.getValue(row.state))
        }
        Text(row.location.ifEmpty { "no location recorded" }, style = ConclaveType.code, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp))
        Text(listOf(ReviewBoard.projectName(row.cwd), deviceName(row.device, devices), row.cwd).filter { it.isNotEmpty() }.joinToString(" · "), style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp))
        val recorded = listOfNotNull(row.severity, row.cwe, CweNames.of(row.cwe), row.entry?.takeIf { it != row.location }).filter { it.isNotEmpty() }
        if (recorded.isNotEmpty()) Text(recorded.joinToString(" · "), style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp))
        if (row.summary.isNotEmpty()) Text(row.summary, style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(16.dp))
        Row(Modifier.padding(horizontal = 8.dp).horizontalScroll(rememberScrollState())) {
            OutlinedButton(onClick = { onOpen(row, false) }, colors = outlineButtonColors(), border = outlineButtonBorder(), modifier = Modifier.padding(horizontal = 8.dp)) {
                Text("Open in " + if (row.sessionTitle.isNotEmpty()) "“${row.sessionTitle}”" else "its session", maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            TextButton(onClick = { onOpen(row, true) }) { Text("Show in chat", color = c.fg2) }
        }
        FindingStatus(row, vm)
        if (retests.isNotEmpty()) {
            ReviewPart("Retests", "${retests.size}")
            Retests(retests)
        }
        when {
            evidence[row.id] != null -> FindingCard(evidence.getValue(row.id)!!, inset = 16.dp)
            row.id in evidence -> Text("The evidence is further back in the session. Show in chat to read it there.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(16.dp))
            row.sessionId in reading -> Text("Loading the evidence…", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(16.dp))
            else -> Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("The runs and votes are in the session.", style = ConclaveType.meta, color = c.fg3)
                TextButton(onClick = { vm.loadEvidence(row) }) { Text("Load the evidence") }
            }
        }
        HubNoteEditor(row, vm)
    }
}

// ===================================================================== the evidence map

/**
 * Documented review records as a relationship map (web EvidenceGraph.tsx):
 * projects, recorded locations, findings and remediation several findings
 * share word for word. No attack paths, no inferred links. Pinch zooms, drag
 * pans; a tap picks a node and lights its wires; a finding opens its
 * evidence. The List view says the same and opens first on a phone.
 */
@Composable
private fun EvidenceMap(rows: List<ReviewRow>, onSelect: (ReviewRow) -> Unit) {
    val c = Conclave.colors
    val dataset = remember(rows) { rows.joinToString("\u0001") { it.sessionId + "\u0000" + it.id } }
    var list by remember(dataset) { mutableStateOf(true) }
    var state by remember(dataset) { mutableStateOf(ReviewDesk.ALL) }
    var query by remember(dataset) { mutableStateOf("") }
    var collapsed by remember(dataset) { mutableStateOf(if (rows.size > ReviewBoard.COLLAPSE_AT) ReviewBoard.groupRows(rows).map { it.ref.id }.toSet() else emptySet()) }
    var picked by remember(dataset) { mutableStateOf<String?>(null) }
    var scale by remember(dataset) { mutableFloatStateOf(0.6f) }
    var pan by remember(dataset) { mutableStateOf(Offset(16f, 16f)) }
    if (rows.isEmpty()) return Text("No documented review records to map yet. Findings show here once a review records them.", style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(16.dp))
    val shown = ReviewBoard.filterGraphRows(rows, state, query)
    val graph = remember(shown, collapsed) { ReviewBoard.buildGraph(shown, collapsed) }
    val pick = graph.nodes.firstOrNull { it.id == picked }
    val lit = graph.neighbours(pick?.id)
    Column {
        Column(Modifier.padding(horizontal = 8.dp)) {
            ChoiceMenu("State", state, listOf(ReviewDesk.ALL to "All (${rows.size})") + ReviewBoard.STATES.map { s -> s to "${cap(s)} (${rows.count { it.state == s }})" }, { state = it })
            OutlinedTextField(query, { query = it }, placeholder = { Text("Filter by words") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp))
            Segmented(list, listOf(false to "Map", true to "List"), { list = it }, Modifier.fillMaxWidth().padding(8.dp))
        }
        if (shown.isEmpty()) return@Column NoMatch { state = ReviewDesk.ALL; query = "" }
        if (list) return@Column GraphList(shown, onSelect)
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp)) {
            TextButton(onClick = { scale = (scale * 1.25f).coerceAtMost(1.8f) }) { Text("Zoom in") }
            TextButton(onClick = { scale = (scale / 1.25f).coerceAtLeast(0.15f) }) { Text("Zoom out") }
            TextButton(onClick = { scale = 0.6f; pan = Offset(16f, 16f) }) { Text("Reset view") }
            TextButton(onClick = { collapsed = emptySet() }) { Text("Expand all") }
            TextButton(onClick = { collapsed = graph.nodes.filter { it.kind == ReviewBoard.Kind.PROJECT }.map { it.id }.toSet() }) { Text("Collapse all") }
        }
        val byId = graph.nodes.associateBy { it.id }
        Box(
            Modifier.fillMaxWidth().height(460.dp).padding(horizontal = 16.dp).border(1.dp, c.rule, RoundedCornerShape(6.dp)).clipToBounds()
                .semantics { contentDescription = "Evidence map, ${graph.drawn} findings drawn. Only recorded links: project, location, finding, and remediation several findings share. The List view has the same records." }
                .pointerInput(dataset) { detectTransformGestures { _, move, zoom, _ -> scale = (scale * zoom).coerceIn(0.15f, 1.8f); pan += move } },
        ) {
            Box(Modifier.graphicsLayer { scaleX = scale; scaleY = scale; translationX = pan.x; translationY = pan.y; transformOrigin = androidx.compose.ui.graphics.TransformOrigin(0f, 0f) }) {
                val wire = c.rule2
                val live = c.fg
                Canvas(Modifier.size(graph.width.dp, graph.height.dp)) {
                    graph.edges.forEach { e ->
                        val f = byId[e.from] ?: return@forEach
                        val t = byId[e.to] ?: return@forEach
                        val on = pick != null && (e.from == pick.id || e.to == pick.id)
                        drawLine(if (on) live else wire, Offset((f.x + ReviewBoard.NODE_W).dp.toPx(), (f.y + ReviewBoard.NODE_H / 2).dp.toPx()), Offset(t.x.dp.toPx(), (t.y + ReviewBoard.NODE_H / 2).dp.toPx()), strokeWidth = if (on) 2.dp.toPx() else 1.dp.toPx())
                    }
                }
                graph.nodes.forEach { n ->
                    val dim = pick != null && n.id !in lit
                    Column(
                        Modifier.offset { IntOffset(n.x.dp.roundToPx(), n.y.dp.roundToPx()) }.size(ReviewBoard.NODE_W.dp, ReviewBoard.NODE_H.dp)
                            .graphicsLayer { alpha = if (dim) 0.4f else 1f }
                            .background(if (n.kind == ReviewBoard.Kind.PROJECT) c.bgSunk else c.bgRaise, RoundedCornerShape(8.dp))
                            .border(1.dp, if (n.id in lit) c.fg else c.rule2, RoundedCornerShape(8.dp))
                            .clickable(onClickLabel = if (n.kind == ReviewBoard.Kind.FINDING) "Open evidence" else "Pick ${n.kind.word.lowercase()}", role = Role.Button) { picked = n.id; if (n.kind == ReviewBoard.Kind.FINDING) onSelect(n.rows[0]) }
                            .semantics { contentDescription = "${n.kind.word}: ${n.label}. ${n.sub}${if (n.collapsed) ", collapsed" else ""}" }
                            .padding(horizontal = 10.dp),
                        verticalArrangement = Arrangement.Center,
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(n.label, style = if (n.kind == ReviewBoard.Kind.ASSET) ConclaveType.code else ConclaveType.meta, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                            if (n.kind == ReviewBoard.Kind.FINDING) StateWordText(n.rows[0].state, ReviewBoard.TONE.getValue(n.rows[0].state))
                            if (n.kind == ReviewBoard.Kind.PROJECT) Text(if (n.collapsed) "Show ${n.rows.size}" else "Hide", style = ConclaveType.meta, color = c.signal,
                                modifier = Modifier.clickable(onClickLabel = "${if (n.collapsed) "Expand" else "Collapse"} ${n.label}, ${plural(n.rows.size, "finding")}", role = Role.Button) { collapsed = if (n.id in collapsed) collapsed - n.id else collapsed + n.id }.padding(8.dp))
                        }
                        Text("${n.kind.word}, ${n.sub}", style = ConclaveType.meta, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
        if (graph.omitted > 0) Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("The map draws the newest ${ReviewBoard.DRAW_LIMIT} findings; ${graph.omitted} more match. Narrow the filters, hide projects, or use the list.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.weight(1f))
            TextButton(onClick = { list = true }) { Text("Open the list") }
        }
        pick?.let { n ->
            ReviewPart(n.kind.word, "${n.rows.size}")
            TextButton(onClick = { picked = null }, modifier = Modifier.padding(horizontal = 8.dp)) { Text("Clear the pick", color = c.fg2) }
            Text(n.label, style = if (n.kind == ReviewBoard.Kind.ASSET) ConclaveType.code else ConclaveType.body, color = c.fg, modifier = Modifier.padding(horizontal = 16.dp))
            Text(listOf(n.sub, if (n.kind != ReviewBoard.Kind.FINDING) ReviewBoard.stateWords(n.rows) else "").filter { it.isNotEmpty() }.joinToString(" · "), style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp))
            n.rows.take(50).forEach { r -> GraphRow(r, onSelect) }
            if (n.rows.size > 50) TextButton(onClick = { list = true }, modifier = Modifier.padding(horizontal = 8.dp)) { Text("${n.rows.size - 50} more in the list") }
        }
    }
}

@Composable
private fun GraphRow(r: ReviewRow, onSelect: (ReviewRow) -> Unit) {
    val fix = ReviewBoard.label(r.fix, 160)
    ReviewRowLine(ReviewBoard.label(r.title, 200).ifEmpty { "Untitled finding" }, listOf(ReviewBoard.label(r.location, 160), ReviewBoard.label(r.sessionTitle, 80), if (fix.isNotEmpty()) "fix: $fix" else ""), r.state, ReviewBoard.TONE.getValue(r.state)) { onSelect(r) }
}

/** The same records as nested lists: project, location, findings; then the shared remediation. */
@Composable
private fun GraphList(rows: List<ReviewRow>, onSelect: (ReviewRow) -> Unit) {
    val c = Conclave.colors
    var limit by remember(rows) { mutableStateOf(100) }
    var left = limit
    ReviewBoard.groupRows(rows).forEach { p ->
        if (left <= 0) return@forEach
        ReviewPart(p.ref.label, "${p.places.values.sumOf { it.items.size }}")
        Text(p.ref.sub, style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp))
        p.places.values.forEach { pl ->
            if (left <= 0) return@forEach
            val items = pl.items.take(left)
            left -= items.size
            Text(if (pl.label.isNotEmpty()) "Location: ${pl.label}" else "No location recorded", style = if (pl.label.isNotEmpty()) ConclaveType.code else ConclaveType.meta, color = c.fg2, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp))
            items.forEach { (_, r) -> GraphRow(r, onSelect) }
        }
    }
    if (rows.size > limit) TextButton(onClick = { limit += 100 }, modifier = Modifier.padding(horizontal = 8.dp)) { Text("Show ${minOf(100, rows.size - limit)} more of ${rows.size - limit}") }
    val fixes = ReviewBoard.sharedFixes(rows)
    if (fixes.isNotEmpty()) {
        ReviewPart("Shared remediation", "${fixes.size}")
        Text("Fix text that more than one finding records word for word. Not a claim that the findings are related.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp))
        fixes.forEach { (text, rs) ->
            Text(text, style = ConclaveType.rowTitle, color = c.fg, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp))
            rs.take(50).forEach { GraphRow(it, onSelect) }
            if (rs.size > 50) Text("${rs.size - 50} more findings record this fix.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp))
        }
    }
}
