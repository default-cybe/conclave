@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.conversation

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.HubViewModel
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.MessagesEffect
import dev.conclave.app.ui.common.clockTime
import dev.conclave.app.ui.motion.ToastState
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.BackgroundShell
import dev.conclave.client.logic.ContextUse
import dev.conclave.client.logic.DiffFile
import dev.conclave.client.logic.FileCardData
import dev.conclave.client.logic.FileCards
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.PanelCard
import dev.conclave.client.logic.RunningTask
import dev.conclave.client.logic.SessionDetails
import dev.conclave.client.logic.Tasks
import dev.conclave.client.messageBlock
import dev.conclave.client.model.Checkpoint
import dev.conclave.client.model.Device
import dev.conclave.client.model.MemoryEntry
import dev.conclave.client.model.Message
import dev.conclave.client.model.ModelInfo
import dev.conclave.client.model.PermissionMode
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionFile
import dev.conclave.client.model.Todo
import dev.conclave.client.model.TodoStatus
import dev.conclave.client.model.repo
import dev.conclave.client.model.string
import dev.conclave.client.sessionFile
import dev.conclave.client.sessionFiles
import dev.conclave.client.sessionShells
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/*
 * The session panel (web features/chat/ContextPanel.tsx and FilesTab.tsx,
 * iPad SessionDetails.swift): "Details" in the session's sheet opens it.
 * Details is a column of cards that open with a tap (Context, Environment,
 * Plan, Changes, Background tasks, Memory used, by the session's kind);
 * Files is every file of the conversation, by group, pictures as a grid.
 */

/** What the panel reads from the hub, loaded when it opens and as the transcript grows. */
class SessionPanelViewModel(hub: HubRepository, private val sessionId: String) : HubViewModel(hub) {
    val diff = MutableStateFlow<dev.conclave.client.model.DiffResult?>(null)
    val checkpoints = MutableStateFlow<List<Checkpoint>>(emptyList())
    val shells = MutableStateFlow<List<dev.conclave.client.model.ShellInfo>?>(null)
    val memories = MutableStateFlow<List<MemoryEntry>>(emptyList())
    val files = MutableStateFlow<List<SessionFile>?>(null)

    fun load(changes: Boolean) {
        viewModelScope.launch { runCatching { hub.api { it.sessionFiles(sessionId) } }.onSuccess { files.value = it } }
        viewModelScope.launch { runCatching { hub.api { it.memories() } }.onSuccess { memories.value = it } }
        viewModelScope.launch { runCatching { hub.api { it.sessionShells(sessionId) } }.onSuccess { shells.value = it } }
        if (!changes) return
        viewModelScope.launch { runCatching { hub.api { it.diff(sessionId) } }.onSuccess { diff.value = it } }
        viewModelScope.launch { runCatching { hub.api { it.checkpoints(sessionId) } }.onSuccess { checkpoints.value = it.sortedByDescending { c -> c.createdAt } } }
    }

    /** The session back to a checkpoint; messages after it leave, and with [files] the files go back too. */
    fun restore(c: Checkpoint, files: Boolean, done: () -> Unit) = action(if (files) "Restored the session and its files." else "Restored the session.") {
        hub.api { it.rewind(sessionId, c.seq, files) }
        done()
    }

    /** The files back to a checkpoint; every message stays. */
    fun restoreFiles(c: Checkpoint) = action("Restored the files. The chat is unchanged.") {
        hub.api { it.restoreCheckpoint(sessionId, c.id) }
        load(changes = true)
    }

    /** A file's bytes: a shared file by its call, else the block it is in. */
    suspend fun bytes(f: SessionFile): ByteArray {
        f.toolUseId?.let { id -> return hub.api { it.sessionFile(sessionId, id, f.image) }.first }
        val block = hub.api { it.messageBlock(sessionId, f.messageId, f.index) }
        return withContext(Dispatchers.Default) { SessionDetails.bytesOf(f, block) } ?: throw IllegalStateException("${f.name} is no longer in the chat.")
    }
}

@Composable
fun SessionPanelSheet(
    session: Session,
    messages: List<Message>,
    todos: List<Todo>,
    tasks: List<RunningTask>,
    info: ModelInfo?,
    devices: List<Device>,
    toasts: ToastState,
    onRewound: () -> Unit,
    onDismiss: () -> Unit,
) {
    val c = Conclave.colors
    val hub = LocalAppContainer.current.hub
    val vm: SessionPanelViewModel = viewModel(key = "panel:${session.id}") { SessionPanelViewModel(hub, session.id) }
    val cards = SessionDetails.cards(session)
    LaunchedEffect(session.id, messages.size) { vm.load(changes = PanelCard.CHANGES in cards) }
    MessagesEffect(vm.messages, toasts)
    var tab by rememberSaveable { mutableStateOf(0) }
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = state, containerColor = c.bgRaise) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
            Text("Details", style = ConclaveType.title, color = c.fg, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)) {
                listOf("Details", "Files").forEachIndexed { i, label ->
                    SegmentedButton(selected = tab == i, onClick = { tab = i }, shape = SegmentedButtonDefaults.itemShape(i, 2), label = { Text(label) })
                }
            }
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(top = 6.dp, bottom = 24.dp)) {
                if (tab == 1) {
                    FilesTab(vm)
                } else {
                    cards.forEach { card ->
                        when (card) {
                            PanelCard.CONTEXT -> ContextCard(session, messages, info)
                            PanelCard.ENVIRONMENT -> EnvironmentCard(session, devices)
                            PanelCard.PLAN -> PlanCard(todos)
                            PanelCard.CHANGES -> ChangesCard(vm, messages, onRewound)
                            PanelCard.TASKS -> TasksCard(vm, messages, tasks)
                            PanelCard.MEMORY -> MemoryCard(vm, messages, session.id)
                        }
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// A card
// ---------------------------------------------------------------------------

/** A card's head: its title, the value at the right and a chevron; a tap opens it (web Card). */
@Composable
private fun Card(id: String, title: String, value: String?, valueColor: androidx.compose.ui.graphics.Color? = null, content: @Composable () -> Unit) {
    val c = Conclave.colors
    var open by rememberSaveable(id) { mutableStateOf(false) }
    HorizontalDivider(color = c.rule)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { open = !open }.padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, style = ConclaveType.rowTitle, color = c.fg)
        Spacer(Modifier.weight(1f).width(12.dp))
        if (value != null) Text(value, style = ConclaveType.metaNum, color = valueColor ?: c.fg2, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 12.dp))
        Icon(
            if (open) Icons.Filled.KeyboardArrowDown else Icons.AutoMirrored.Filled.KeyboardArrowRight,
            contentDescription = null,
            tint = c.fg4,
            modifier = Modifier.padding(start = 6.dp).size(16.dp),
        )
    }
    if (open) Column(Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, bottom = 14.dp)) { content() }
}

@Composable
private fun Empty(text: String) = Text(text, style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = Modifier.padding(vertical = 4.dp))

/** One key and value line (web KV): the key 84dp wide in fg-3. */
@Composable
private fun KV(key: String, value: String, mono: Boolean = false, color: androidx.compose.ui.graphics.Color? = null) {
    val c = Conclave.colors
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Text(key, style = ConclaveType.meta, color = c.fg3, modifier = Modifier.width(84.dp))
        Text(value, style = if (mono) CodeStyle else ConclaveType.meta, color = color ?: c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

// ---------------------------------------------------------------------------
// The cards
// ---------------------------------------------------------------------------

@Composable
private fun ContextCard(session: Session, messages: List<Message>, info: ModelInfo?) {
    val c = Conclave.colors
    val use = ContextUse.of(messages, session, info)
    val st = session.stats
    val total = use.tokensIn + use.tokensOut
    val measured = use.used > 0 && use.window > 0
    val pct = use.percent
    val tone = if (!measured) null else if (pct >= 90) c.fault else if (pct >= 70) c.warn else null
    val cost = use.costLine
    val value = (if (measured) "$pct%" else "Not measured") + if (total > 0) ", ${ContextUse.compact(total)} tokens, $cost" else ""
    Card("context", "Context", value, tone) {
        if (total == 0L) {
            Empty(if (session.status == dev.conclave.client.model.SessionStatus.RUNNING) "Token counts show up when the first reply finishes." else "No token counts yet.")
            return@Card
        }
        Row(Modifier.fillMaxWidth().padding(top = 4.dp)) {
            Stat(ContextUse.compact(use.tokensIn), "tokens in", Modifier.weight(1f))
            Stat(ContextUse.compact(use.tokensOut), "tokens out", Modifier.weight(1f))
            Stat(cost, "cost", Modifier.weight(1f))
        }
        val base = st.inputTokens + st.cacheReadTokens
        val cache = if (base > 0) (st.cacheReadTokens * 100.0 / base).toInt() else 0
        Meter("Context", if (use.used > 0) use.contextLine.substringBefore(",") else "not measured yet", use.share.toFloat())
        Meter("Cache hits", "$cache%", cache / 100f)
    }
}

@Composable
private fun Stat(value: String, label: String, modifier: Modifier) {
    val c = Conclave.colors
    Column(modifier) {
        Text(value, style = ConclaveType.rowTitle, color = c.fg, maxLines = 1)
        Text(label, style = ConclaveType.micro, color = c.fg3)
    }
}

@Composable
private fun Meter(label: String, value: String, share: Float) {
    val c = Conclave.colors
    Column(Modifier.fillMaxWidth().padding(top = 12.dp)) {
        Row(Modifier.fillMaxWidth()) {
            Text(label, style = ConclaveType.micro, color = c.fg3, modifier = Modifier.weight(1f))
            Text(value, style = ConclaveType.micro, color = c.fg2)
        }
        Box(Modifier.fillMaxWidth().padding(top = 6.dp).height(3.dp).clip(RoundedCornerShape(1.5.dp)).background(c.meterOff)) {
            Box(Modifier.fillMaxWidth(share.coerceIn(0f, 1f)).height(3.dp).background(c.fg3))
        }
    }
}

@Composable
private fun EnvironmentCard(session: Session, devices: List<Device>) {
    val c = Conclave.colors
    val device = devices.firstOrNull { it.id == session.device }
    val name = device?.name?.ifBlank { null } ?: session.device
    val online = device?.online ?: (session.device == "local")
    val repo = session.repo
    val branch = repo?.branch?.ifBlank { null } ?: session.meta?.string("branch")
    Card("environment", "Environment", if (online) name else "$name, offline") {
        KV("Device", "$name, ${if (online) "online" else "offline"}")
        if (repo != null) KV("Repository", repo.repo)
        KV(if (repo != null) "Worktree" else "Folder", SessionDetails.shortPath(session.cwd.ifEmpty { "~" }), mono = true)
        if (branch != null) KV("Branch", branch, mono = true)
        KV("Permissions", permissionLabel(session.permissionMode), color = if (session.permissionMode == PermissionMode.BYPASS) c.fault else null)
        if (session.tags.isNotEmpty()) KV("Tags", session.tags.joinToString(", "))
    }
}

@Composable
private fun PlanCard(todos: List<Todo>) {
    if (todos.isEmpty()) return
    val c = Conclave.colors
    val done = todos.count { it.status == TodoStatus.COMPLETED }
    Card("plan", "Plan", "$done of ${todos.size}") {
        todos.forEachIndexed { i, t ->
            val now = t.status == TodoStatus.IN_PROGRESS
            Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                Text("${i + 1}", style = CodeStyle, color = c.fg3, modifier = Modifier.width(18.dp))
                Text(if (now) t.activeForm ?: t.content else t.content, style = ConclaveType.meta, color = if (t.status == TodoStatus.COMPLETED) c.fg3 else c.fg, modifier = Modifier.weight(1f))
                Text(if (t.status == TodoStatus.COMPLETED) "done" else if (now) "now" else "", style = ConclaveType.micro, color = if (now) c.signal else c.fg3)
            }
        }
    }
}

@Composable
private fun ChangesCard(vm: SessionPanelViewModel, messages: List<Message>, onRewound: () -> Unit) {
    val c = Conclave.colors
    val diff by vm.diff.collectAsStateWithLifecycle()
    val checkpoints by vm.checkpoints.collectAsStateWithLifecycle()
    val files = remember(diff) { SessionDetails.diffFiles(diff?.diff ?: "") }
    val extra = ((diff?.files?.size ?: 0) - files.size).coerceAtLeast(0)
    val offline = diff?.offline == true
    var openFile by remember { mutableStateOf<DiffFile?>(null) }
    var restore by remember { mutableStateOf<Checkpoint?>(null) }
    var filesOnly by remember { mutableStateOf<Checkpoint?>(null) }
    var restoreFiles by remember { mutableStateOf(true) }
    Card("changes", "Changes", SessionDetails.changesValue(files, extra, offline)) {
        if (offline) Empty("Device offline: its changes cannot be read until it is back.")
        else if (files.isEmpty() && extra == 0 && checkpoints.isEmpty()) Empty("Files it changes show up here, with a checkpoint before each change.")
        files.forEach { f ->
            Row(Modifier.fillMaxWidth().clickable { openFile = f }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(f.path.split('/').takeLast(3).joinToString("/"), style = CodeStyle, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Text("+${f.added}", style = CodeStyle, color = c.ok, modifier = Modifier.padding(start = 12.dp))
                Text(" \u2212${f.removed}", style = CodeStyle, color = c.fault)
            }
        }
        if (extra > 0) Empty(if (files.isEmpty()) "${if (extra == 1) "1 file" else "$extra files"} changed, without a diff" else "and $extra more without a diff")
        if (checkpoints.isNotEmpty()) {
            HorizontalDivider(color = c.rule, modifier = Modifier.padding(top = 10.dp, bottom = 6.dp))
            Text("Checkpoints", style = ConclaveType.micro, color = c.fg3)
            checkpoints.forEach { cp ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("${SessionDetails.checkpointLabel(cp, messages)}, ${clockTime(cp.createdAt)}", style = ConclaveType.meta, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    TextButton(onClick = { filesOnly = cp }) { Text("Files only") }
                    TextButton(onClick = { restore = cp }) { Text("Restore") }
                }
            }
        }
    }
    openFile?.let { f ->
        OptionsSheet(f.path.substringAfterLast('/'), onDismiss = { openFile = null }) {
            Text(f.path, style = CodeStyle, color = c.fg3, modifier = Modifier.padding(horizontal = 20.dp))
            Box(Modifier.padding(16.dp)) { dev.conclave.app.ui.chat.DiffView(f.lines) }
        }
    }
    restore?.let { cp ->
        val what = if (cp.files > 0) "${cp.files} changed files" else "files"
        ConfirmDialog(
            title = "Restore to ${clockTime(cp.createdAt)}?",
            text = "${SessionDetails.checkpointLabel(cp, messages)}. Messages after this point leave the session.",
            confirmLabel = "Restore",
            destructive = true,
            onConfirm = {
                restore = null
                vm.restore(cp, restoreFiles, onRewound)
            },
            onDismiss = { restore = null },
            extra = { SwitchRow("Restore files too", "Put the $what back as they were.", restoreFiles) { restoreFiles = it } },
        )
    }
    filesOnly?.let { cp ->
        ConfirmDialog(
            title = "Restore files to ${clockTime(cp.createdAt)}?",
            text = "${SessionDetails.checkpointLabel(cp, messages)}. The files go back as they were then. Every message stays.",
            confirmLabel = "Restore files",
            destructive = true,
            onConfirm = {
                filesOnly = null
                vm.restoreFiles(cp)
            },
            onDismiss = { filesOnly = null },
        )
    }
}

@Composable
private fun TasksCard(vm: SessionPanelViewModel, messages: List<Message>, running: List<RunningTask>) {
    val c = Conclave.colors
    val hubShells by vm.shells.collectAsStateWithLifecycle()
    val shells = remember(messages, hubShells) { SessionDetails.shells(messages, hubShells) }
    val live = shells.filter { it.state == "running" }
    val finished = shells.filter { it.state != "running" }.reversed()
    val n = running.size + live.size
    Card("tasks", "Background tasks", if (n > 0) "$n running" else if (finished.isNotEmpty()) "${finished.size} finished" else "None", if (n > 0) c.signal else null) {
        if (n == 0 && finished.isEmpty()) Empty("Workflows, subagents and background shells it starts show up here while they run.")
        running.forEach { t ->
            val title = when (t) {
                is RunningTask.Flow -> "Workflow ${t.run.name}"
                is RunningTask.Agent -> "Subagent ${Tasks.description(t.use)}"
            }
            TaskLine(title, "running", c.signal)
        }
        live.forEach { TaskLine("Shell ${it.description ?: it.command}", "${Format.relative(it.startedAt).removeSuffix(" ago")}, ${it.id}", c.signal) }
        if (n > 0 && finished.isNotEmpty()) HorizontalDivider(color = c.rule, modifier = Modifier.padding(vertical = 6.dp))
        finished.forEach { TaskLine("Shell ${it.description ?: it.command}", it.word, if (it.state == "failed") c.fault else c.fg3) }
    }
}

@Composable
private fun TaskLine(title: String, word: String, tone: androidx.compose.ui.graphics.Color) {
    val c = Conclave.colors
    Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, style = ConclaveType.meta, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Text(word, style = ConclaveType.micro, color = tone, modifier = Modifier.padding(start = 10.dp))
    }
}

@Composable
private fun MemoryCard(vm: SessionPanelViewModel, messages: List<Message>, sessionId: String) {
    val c = Conclave.colors
    val all by vm.memories.collectAsStateWithLifecycle()
    val used = remember(all, messages) { SessionDetails.memoryUsed(all, messages, sessionId) }
    if (used.isEmpty()) return
    Card("memory", "Memory used", "${used.size}") {
        used.forEach { m ->
            Row(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                Box(Modifier.width(2.dp).heightIn(min = 32.dp).background(c.rule2))
                Column(Modifier.padding(start = 10.dp)) {
                    Text(m.content, style = ConclaveType.meta, color = c.fg)
                    Text(SessionDetails.memoryCite(m, sessionId), style = ConclaveType.micro, color = c.fg3, modifier = Modifier.padding(top = 2.dp))
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

/** One file as the viewer's item: its card, and its bytes from the hub. */
private fun SessionFile.item(vm: SessionPanelViewModel) =
    ViewerItem(FileCardData(key, name, mediaType, size ?: 0, image = image)) { vm.bytes(this) }

@Composable
private fun FilesTab(vm: SessionPanelViewModel) {
    val c = Conclave.colors
    val files by vm.files.collectAsStateWithLifecycle()
    val list = files.orEmpty()
    var group by rememberSaveable { mutableStateOf("all") }
    var viewing by remember { mutableStateOf<Pair<List<SessionFile>, Int>?>(null) }
    val options = listOf("all" to "All") + SessionDetails.GROUPS
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
        options.forEachIndexed { i, (id, label) ->
            SegmentedButton(
                selected = group == id,
                onClick = { group = id },
                enabled = id == "all" || list.any { it.group == id },
                shape = SegmentedButtonDefaults.itemShape(i, options.size),
                // no check mark and meta text: four segments fit "Screenshots" on a 360dp phone
                icon = {},
                label = { Text(label, style = ConclaveType.meta, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            )
        }
    }
    if (files != null && list.isEmpty()) Empty("Files shared in this chat, pictures from tools and what you attach show up here.")
    val open: (List<SessionFile>, SessionFile) -> Unit = { shown, f -> viewing = shown to shown.indexOf(f) }
    if (group == "all") {
        SessionDetails.GROUPS.forEach { (id, label) ->
            val part = list.filter { it.group == id }
            if (part.isNotEmpty()) FilesSection(vm, part, label, open)
        }
    } else {
        FilesSection(vm, list.filter { it.group == group }, null, open)
    }
    viewing?.let { (shown, i) -> MediaViewer(shown.map { it.item(vm) }, i, onDismiss = { viewing = null }) }
}

@Composable
private fun FilesSection(vm: SessionPanelViewModel, files: List<SessionFile>, title: String?, onOpen: (List<SessionFile>, SessionFile) -> Unit) {
    val c = Conclave.colors
    val media = files.filter(SessionDetails::isMedia)
    val rest = files.filterNot(SessionDetails::isMedia)
    Column(Modifier.fillMaxWidth().padding(bottom = 16.dp)) {
        if (title != null) Text(title, style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(bottom = 8.dp, start = 4.dp))
        media.chunked(3).forEach { row ->
            Row(Modifier.fillMaxWidth().padding(bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                row.forEach { f -> Thumb(vm, f, Modifier.weight(1f)) { onOpen(files, f) } }
                repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
        rest.forEach { f ->
            Column(Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable { onOpen(files, f) }.padding(horizontal = 4.dp, vertical = 6.dp)) {
                Text(f.name, style = ConclaveType.body, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(listOfNotNull(f.size?.let { FileCards.sizeWords(it) }, clockTime(f.at)).joinToString(", "), style = ConclaveType.meta, color = c.fg3, maxLines = 1)
            }
        }
    }
}

/** Decoded thumbnails by file, so a scroll back does not fetch again. */
private val thumbs = mutableStateMapOf<String, android.graphics.Bitmap?>()

/** A square thumbnail; its bytes are fetched only once it is composed (on screen). */
@Composable
private fun Thumb(vm: SessionPanelViewModel, f: SessionFile, modifier: Modifier, onClick: () -> Unit) {
    val c = Conclave.colors
    val key = f.key + f.messageId
    LaunchedEffect(key) {
        if (key in thumbs || f.mediaType.startsWith("video/")) return@LaunchedEffect
        thumbs[key] = runCatching {
            val bytes = vm.bytes(f)
            withContext(Dispatchers.Default) {
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = 4 })
            }
        }.getOrNull()
    }
    val bmp = thumbs[key]
    Box(
        modifier.aspectRatio(1f).clip(RoundedCornerShape(6.dp)).background(c.bgSunk).border(1.dp, c.rule, RoundedCornerShape(6.dp)).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        if (bmp != null) Image(bmp.asImageBitmap(), contentDescription = "Open ${f.name}", contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        else Text(if (key in thumbs) "Not loaded" else f.name.substringAfterLast('.').uppercase(), style = ConclaveType.micro, color = c.fg3)
    }
}
