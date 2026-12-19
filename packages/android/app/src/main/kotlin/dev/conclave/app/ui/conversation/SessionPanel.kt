@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.conversation

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaDataSource
import android.media.MediaMetadataRetriever
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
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
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.FilterChip
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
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
import dev.conclave.client.logic.FileTypes
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.LatestJob
import dev.conclave.client.logic.ThumbCache
import dev.conclave.client.logic.PanelCard
import dev.conclave.client.logic.RunningTask
import dev.conclave.client.logic.SessionDetails
import dev.conclave.client.logic.Tasks
import dev.conclave.client.messageBlock
import dev.conclave.client.pauseWorkflow
import dev.conclave.client.resumeWorkflow
import dev.conclave.client.stopWorkflow
import dev.conclave.client.urlBytes
import dev.conclave.client.model.Checkpoint
import dev.conclave.client.model.Device
import dev.conclave.client.model.MemoryEntry
import dev.conclave.client.model.Message
import dev.conclave.client.model.ModelInfo
import dev.conclave.client.model.PermissionMode
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionFile
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.ToolResultBlock
import dev.conclave.client.model.WorkflowRun
import dev.conclave.client.model.WorkflowRunStatus
import dev.conclave.client.model.Todo
import dev.conclave.client.model.TodoStatus
import dev.conclave.client.model.repo
import dev.conclave.client.model.string
import dev.conclave.client.sessionFile
import dev.conclave.client.sessionFiles
import dev.conclave.client.sessionShells
import kotlinx.coroutines.CancellationException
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
    /** Why the Files list or the Changes card did not load; null once they did. */
    val filesError = MutableStateFlow<String?>(null)
    val changesError = MutableStateFlow<String?>(null)
    private val latest = LatestJob()
    /** Decoded thumbnails of this session only, bounded. */
    val thumbs = ThumbCache<android.graphics.Bitmap>()

    private var withChanges = false

    /** Reads it all again; a load still running is cancelled, so its older answer never lands last. */
    fun load(changes: Boolean = withChanges) {
        withChanges = changes
        latest.launch(viewModelScope) {
            launch { fetch(filesError) { hub.api { it.sessionFiles(sessionId) } }?.let { files.value = it } }
            launch { runCatching { hub.api { it.memories() } }.onSuccess { memories.value = it } }
            launch { runCatching { hub.api { it.sessionShells(sessionId) } }.onSuccess { shells.value = it } }
            if (!changes) return@launch
            launch { fetch(changesError) { hub.api { it.diff(sessionId) } }?.let { diff.value = it } }
            launch { runCatching { hub.api { it.checkpoints(sessionId) } }.onSuccess { checkpoints.value = it.sortedByDescending { c -> c.createdAt } } }
        }
    }

    private suspend fun <T> fetch(error: MutableStateFlow<String?>, get: suspend () -> T): T? = try {
        get().also { error.value = null }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        error.value = e.message ?: "The hub did not answer."
        null
    }

    /** The session back to a checkpoint; messages after it leave, and with [files] the files go back too. */
    fun restore(c: Checkpoint, files: Boolean, done: (Session) -> Unit) = action(if (files) "Restored the session and its files." else "Restored the session.") {
        done(hub.api { it.rewind(sessionId, c.seq, files) })
    }

    /** Stop a running workflow or subagent (web StopButton). */
    fun stop(t: RunningTask) = action(
        when (t) {
            is RunningTask.Flow -> "Stopping ${t.run.name}."
            is RunningTask.Agent -> "Stopping the subagent."
        },
    ) {
        when (t) {
            is RunningTask.Flow -> hub.api { it.stopWorkflow(t.run.id) }
            is RunningTask.Agent -> t.child?.let { c -> hub.api { it.abort(c.id) } }
        }
    }

    /** The files back to a checkpoint; every message stays. */
    fun restoreFiles(c: Checkpoint) = action("Restored the files. The chat is unchanged.") {
        hub.api { it.restoreCheckpoint(sessionId, c.id) }
        load(changes = true)
    }

    /** A file's bytes: a shared file by its call, one listed by URL from there, else the block it is in. */
    suspend fun bytes(f: SessionFile): ByteArray {
        f.toolUseId?.let { id -> return hub.api { it.sessionFile(sessionId, id, f.image) }.first }
        f.url?.let { u -> return hub.api { it.urlBytes(u) } }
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
    runs: List<WorkflowRun>,
    results: Map<String, ToolResultBlock>,
    info: ModelInfo?,
    devices: List<Device>,
    toasts: ToastState,
    onRewound: (Session) -> Unit,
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
            // Files is a lazy list: a long chat's thumbnails load as they scroll in, not all at once
            if (tab == 1) {
                FilesTab(vm)
            } else {
                Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(top = 6.dp, bottom = 24.dp)) {
                    cards.forEach { card ->
                        when (card) {
                            PanelCard.CONTEXT -> ContextCard(session, messages, info)
                            PanelCard.ENVIRONMENT -> EnvironmentCard(session, devices)
                            PanelCard.PLAN -> PlanCard(todos)
                            PanelCard.CHANGES -> ChangesCard(vm, messages, onRewound)
                            PanelCard.TASKS -> TasksCard(vm, session, messages, results, tasks, runs)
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

/** A load that failed: why, in fault, and Try again. */
@Composable
private fun Retry(text: String, onRetry: () -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(text, style = ConclaveType.meta, color = Conclave.colors.fault, modifier = Modifier.weight(1f).padding(vertical = 4.dp))
        TextButton(onClick = onRetry) { Text("Try again") }
    }
}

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
private fun ChangesCard(vm: SessionPanelViewModel, messages: List<Message>, onRewound: (Session) -> Unit) {
    val c = Conclave.colors
    val diff by vm.diff.collectAsStateWithLifecycle()
    val error by vm.changesError.collectAsStateWithLifecycle()
    val checkpoints by vm.checkpoints.collectAsStateWithLifecycle()
    val files = remember(diff) { SessionDetails.diffFiles(diff?.diff ?: "") }
    val extra = ((diff?.files?.size ?: 0) - files.size).coerceAtLeast(0)
    val offline = diff?.offline == true
    var openFile by remember { mutableStateOf<DiffFile?>(null) }
    var restore by remember { mutableStateOf<Checkpoint?>(null) }
    var filesOnly by remember { mutableStateOf<Checkpoint?>(null) }
    var restoreFiles by remember { mutableStateOf(true) }
    val failed = diff == null && error != null
    Card("changes", "Changes", SessionDetails.changesValue(files, extra, offline, failed), if (failed) c.fault else null) {
        if (failed) Retry("The changes did not load. $error") { vm.load(changes = true) }
        else if (offline) Empty("Device offline: its changes cannot be read until it is back.")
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
private fun TasksCard(vm: SessionPanelViewModel, session: Session, messages: List<Message>, results: Map<String, ToolResultBlock>, running: List<RunningTask>, runs: List<WorkflowRun>) {
    val c = Conclave.colors
    val hubShells by vm.shells.collectAsStateWithLifecycle()
    val sessions by LocalAppContainer.current.hub.sessions.collectAsStateWithLifecycle()
    val shells = remember(messages, hubShells) { SessionDetails.shells(messages, hubShells) }
    val live = shells.filter { it.state == "running" }
    val finished = remember(session, messages, results, runs, sessions, shells) { SessionDetails.finished(session, messages, results, runs, sessions, shells) }
    var folded by rememberSaveable { mutableStateOf(true) }
    val n = running.size + live.size
    Card("tasks", "Background tasks", if (n > 0) "$n running" else if (finished.isNotEmpty()) "${finished.size} finished" else "None", if (n > 0) c.signal else null) {
        if (n == 0 && finished.isEmpty()) Empty("Workflows, subagents and background shells it starts show up here while they run.")
        running.forEach { t -> RunningLine(vm, t) }
        live.forEach { TaskLine("Shell ${it.description ?: it.command}", "${Format.relative(it.startedAt).removeSuffix(" ago")}, ${it.id}", c.signal) }
        if (finished.isEmpty()) return@Card
        // folded under what runs; with nothing running the card is the list
        if (n > 0) {
            HorizontalDivider(color = c.rule, modifier = Modifier.padding(top = 6.dp))
            TextButton(onClick = { folded = !folded }) { Text("${finished.size} finished", color = c.fg3) }
        }
        if (n == 0 || !folded) finished.forEach { TaskLine(it.title, it.word, if (it.failed) c.fault else c.fg3) }
    }
}

/** A running workflow or subagent: its title, its state in a word ("paused" too), Pause or Resume, and Stop (web RunningRow). */
@Composable
private fun RunningLine(vm: SessionPanelViewModel, t: RunningTask) {
    val c = Conclave.colors
    val word = SessionDetails.taskWord(t)
    val title = when (t) {
        is RunningTask.Flow -> "Workflow ${t.run.name}"
        is RunningTask.Agent -> "Subagent ${Tasks.description(t.use)}"
    }
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, style = ConclaveType.meta, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(word, style = ConclaveType.micro, color = if (word == "running") c.signal else c.warn)
        }
        when (t) {
            is RunningTask.Flow -> {
                val st = t.run.status
                if (st == WorkflowRunStatus.RUNNING || st == WorkflowRunStatus.PAUSED) {
                    PauseResume(st == WorkflowRunStatus.PAUSED, pause = { it.pauseWorkflow(t.run.id) }, resume = { it.resumeWorkflow(t.run.id) })
                }
                TextButton(onClick = { vm.stop(t) }) { Text("Stop") }
            }
            is RunningTask.Agent -> t.child?.let { child ->
                if (child.status != SessionStatus.WAITING_RESET) {
                    PauseResume(child.status == SessionStatus.PAUSED, pause = { it.pauseSession(child.id) }, resume = { it.resumeSession(child.id) })
                }
                TextButton(onClick = { vm.stop(t) }) { Text("Stop") }
            }
        }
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
    val error by vm.filesError.collectAsStateWithLifecycle()
    val all = files.orEmpty()
    var group by rememberSaveable { mutableStateOf("all") }
    var type by rememberSaveable { mutableStateOf("all") }
    val types = remember(all) { FileTypes.counts(all, { it.name }, { it.mediaType }) }
    // a type the list no longer has shows All, not an empty tab
    val typed = if (types.any { it.first == type }) type else "all"
    val list = if (typed == "all") all else all.filter { FileTypes.of(it.name, it.mediaType) == typed }
    var viewing by remember { mutableStateOf<Pair<List<SessionFile>, Int>?>(null) }
    val options = listOf("all" to "All") + SessionDetails.GROUPS
    val open: (List<SessionFile>, SessionFile) -> Unit = { shown, f -> viewing = shown to shown.indexOf(f) }
    val sections = if (group == "all") SessionDetails.GROUPS.map { (id, label) -> label to list.filter { it.group == id } }.filter { it.second.isNotEmpty() }
    else listOf(null to list.filter { it.group == group })
    LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 24.dp)) {
        item(key = "groups") {
            // chips size to their words, so "Screenshots" is never cut on a narrow phone
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                options.forEach { (id, label) ->
                    FilterChip(
                        selected = group == id,
                        onClick = { group = id },
                        enabled = id == "all" || list.any { it.group == id },
                        label = { Text(label, maxLines = 1) },
                    )
                }
            }
        }
        // the type filter (web FilesTab TypeChips): only the types the list has, with counts; a tap again is All
        if (types.size > 1) item(key = "types") {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                (listOf(Triple("all", "All", all.size)) + types).forEach { (id, label, n) ->
                    FilterChip(
                        selected = typed == id,
                        onClick = { type = FileTypes.next(typed, id) },
                        label = { Text("$label $n", maxLines = 1) },
                    )
                }
            }
        }
        if (files == null && error != null) item(key = "error") { Retry("The files did not load. $error") { vm.load() } }
        if (files != null && all.isEmpty()) item(key = "empty") { Empty("Files shared in this chat, pictures from tools and what you attach show up here.") }
        sections.forEach { (title, part) ->
            val media = part.filter(SessionDetails::isMedia)
            val rest = part.filterNot(SessionDetails::isMedia)
            if (title != null) item(key = "h:$title") { Text(title, style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(bottom = 8.dp, start = 4.dp)) }
            items(media.chunked(3), key = { "r:" + it.first().key }) { row ->
                Row(Modifier.fillMaxWidth().padding(bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    row.forEach { f -> Thumb(vm, f, Modifier.weight(1f)) { open(part, f) } }
                    repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
            items(rest, key = { "f:" + it.key }) { f ->
                Column(Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable { open(part, f) }.padding(horizontal = 4.dp, vertical = 6.dp)) {
                    Text(f.name, style = ConclaveType.body, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(listOfNotNull(f.size?.let { FileCards.sizeWords(it) }, clockTime(f.at)).joinToString(", "), style = ConclaveType.meta, color = c.fg3, maxLines = 1)
                }
            }
            item(key = "s:${title ?: group}") { Spacer(Modifier.height(10.dp)) }
        }
    }
    viewing?.let { (shown, i) -> MediaViewer(shown.map { it.item(vm) }, i, onDismiss = { viewing = null }) }
}

/**
 * A square thumbnail: a picture, or a video's first frame. Its bytes load
 * when its row scrolls in; a failed load says so, and a tap tries again.
 */
@Composable
private fun Thumb(vm: SessionPanelViewModel, f: SessionFile, modifier: Modifier, onClick: () -> Unit) {
    val c = Conclave.colors
    val key = f.key + "|" + f.messageId
    val video = f.mediaType.startsWith("video/")
    var bmp by remember(key) { mutableStateOf(vm.thumbs.peek(key)) }
    var failed by remember(key) { mutableStateOf(false) }
    var attempt by remember(key) { mutableStateOf(0) }
    LaunchedEffect(key, attempt) {
        if (bmp != null) return@LaunchedEffect
        try {
            bmp = vm.thumbs.get(key) {
                val bytes = vm.bytes(f)
                withContext(Dispatchers.Default) { (if (video) videoFrame(bytes) else picture(bytes)) ?: error("${f.name} has no picture.") }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            failed = true
        }
    }
    Box(
        modifier.aspectRatio(1f).clip(RoundedCornerShape(6.dp)).background(c.bgSunk).border(1.dp, c.rule, RoundedCornerShape(6.dp))
            .clickable(onClickLabel = if (failed) "Load ${f.name} again" else "Open ${f.name}") {
                if (failed) {
                    failed = false
                    attempt++
                } else {
                    onClick()
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        bmp?.let { Image(it.asImageBitmap(), contentDescription = "Open ${f.name}", contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize()) }
        if (bmp != null && video) Icon(Icons.Filled.PlayArrow, contentDescription = null, tint = Color.White, modifier = Modifier.size(28.dp).background(Color.Black.copy(alpha = 0.45f), RoundedCornerShape(14.dp)).padding(4.dp))
        if (bmp == null) Text(if (failed) "Not loaded. Tap to retry" else f.name.substringAfterLast('.').uppercase(), style = ConclaveType.micro, color = c.fg3, modifier = Modifier.padding(4.dp))
    }
}

/** A picture's thumbnail, sampled down to about 256 px on its short side. */
private fun picture(bytes: ByteArray): Bitmap? {
    val o = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o)
    var sample = 1
    while (minOf(o.outWidth, o.outHeight) / (sample * 2) >= 256) sample *= 2
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
}

/** A video's first frame, from its bytes in memory, scaled to about 256 px. */
private fun videoFrame(bytes: ByteArray): Bitmap? {
    val r = MediaMetadataRetriever()
    return try {
        r.setDataSource(object : MediaDataSource() {
            override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
                if (position >= bytes.size) return -1
                val n = minOf(size.toLong(), bytes.size - position).toInt()
                System.arraycopy(bytes, position.toInt(), buffer, offset, n)
                return n
            }
            override fun getSize(): Long = bytes.size.toLong()
            override fun close() = Unit
        })
        val frame = r.getFrameAtTime(0, MediaMetadataRetriever.OPTION_CLOSEST_SYNC) ?: return null
        val scale = 256f / maxOf(1, minOf(frame.width, frame.height))
        if (scale >= 1f) frame else Bitmap.createScaledBitmap(frame, (frame.width * scale).toInt().coerceAtLeast(1), (frame.height * scale).toInt().coerceAtLeast(1), true)
    } catch (e: RuntimeException) {
        null
    } finally {
        r.release()
    }
}
