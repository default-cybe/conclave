@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SmallFloatingActionButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.ErrorBanner
import dev.conclave.app.ui.common.LoadingBox
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.MessagesEffect
import dev.conclave.app.ui.common.ModelPickerSheet
import dev.conclave.app.ui.common.OfflineBanner
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.conversation.AgentOption
import dev.conclave.app.ui.conversation.ChatComposer
import dev.conclave.app.ui.conversation.ChatHandoff
import dev.conclave.app.ui.conversation.ChoiceRow
import dev.conclave.app.ui.conversation.ComposerModel
import dev.conclave.app.ui.conversation.ContextSheet
import dev.conclave.app.ui.conversation.SlashModel
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.conversation.IncognitoMark
import dev.conclave.app.ui.conversation.ConversationSheet
import dev.conclave.app.ui.conversation.MemoryOption
import dev.conclave.app.ui.conversation.NextModelAct
import dev.conclave.app.ui.conversation.OptionRow
import dev.conclave.app.ui.conversation.OptionsChip
import dev.conclave.app.ui.conversation.OptionsSheet
import dev.conclave.app.ui.conversation.PermissionChip
import dev.conclave.app.ui.conversation.QuietChip
import dev.conclave.app.ui.conversation.StyleOption
import dev.conclave.app.ui.conversation.RunningTasksLine
import dev.conclave.app.ui.conversation.SessionWork
import dev.conclave.app.ui.conversation.live
import dev.conclave.app.ui.conversation.SheetAction
import dev.conclave.app.ui.conversation.SheetRow
import dev.conclave.app.ui.conversation.SwitchRow
import dev.conclave.app.ui.conversation.deviceLabel
import dev.conclave.app.ui.conversation.folderLabel
import dev.conclave.app.ui.conversation.LocalQuietLevel
import dev.conclave.app.ui.conversation.placeWords
import dev.conclave.app.ui.conversation.memoryModeOf
import dev.conclave.app.ui.friends.FriendShareLine
import dev.conclave.app.ui.friends.SendToFriendSheet
import dev.conclave.app.ui.motion.Swap
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.gapItem
import dev.conclave.app.ui.motion.gapRow
import dev.conclave.app.ui.motion.rememberGapHold
import dev.conclave.app.ui.motion.rememberGapList
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.app.ui.theme.chatDensity
import dev.conclave.client.ConnectionState
import dev.conclave.client.logic.CyberAccess
import dev.conclave.client.logic.Asks
import dev.conclave.client.logic.ChatItem
import dev.conclave.client.logic.ChatItems
import dev.conclave.client.logic.ContextUse
import dev.conclave.client.logic.Delegated
import dev.conclave.client.logic.Effort
import dev.conclave.client.logic.MessageFocus
import dev.conclave.client.logic.NextModel
import dev.conclave.client.logic.PendingQueue
import dev.conclave.client.logic.RepoAction
import dev.conclave.client.logic.RepoWords
import dev.conclave.client.logic.SessionExtras
import dev.conclave.client.logic.SessionLive
import dev.conclave.client.logic.SessionModes
import dev.conclave.client.logic.ShareWords
import dev.conclave.client.logic.DesignDirections
import dev.conclave.client.logic.Slash
import dev.conclave.client.logic.SlashPick
import dev.conclave.client.logic.SlashSection
import dev.conclave.client.logic.SlashSheet
import dev.conclave.client.logic.Start
import dev.conclave.client.model.CreateSessionInput
import dev.conclave.client.logic.StartMode
import dev.conclave.client.logic.Tasks
import dev.conclave.client.model.CommandDef
import dev.conclave.client.model.Message
import dev.conclave.app.ui.conversation.TurnSpeedText
import dev.conclave.client.model.MessageKind
import dev.conclave.client.model.PermissionMode
import dev.conclave.client.model.Role
import dev.conclave.client.model.SessionMode
import dev.conclave.client.model.SessionStatus
import dev.conclave.client.model.TodoStatus
import dev.conclave.client.model.plainText
import dev.conclave.client.model.repo
import dev.conclave.client.model.visibleText
import dev.conclave.client.motion.RimState
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/** What the model picker is choosing a model for: a second opinion, or the model to switch to (a limit notice's Switch model). */
private enum class PickFor { SECOND_OPINION, SWITCH }

/**
 * One agent session (MOBILE-V2 5): the top bar with its title (a tap opens
 * its sheet), your messages in bubbles, the agent's turns as plain text
 * with each stretch of thoughts and tool calls as one row and a workflow or
 * subagent as a compact row of its own, "2 running tasks" above the
 * composer while they work, the working line while it works, and an
 * approval or a question inline at the end, a subagent's or a workflow
 * agent's too, under "Subagent email asks" (Asks.kt). Tokens, cost and
 * where it runs are in the sheet. Under the composer (docs/DESIGN.md 40)
 * the permission mode and Code's folder at the left, the model with its
 * effort and the context ring at the right; the agent (custom ones only),
 * the computer, the mode and Ultra are under "+", the hub's commands
 * behind "/".
 */
@Composable
fun ChatScreen(
    sessionId: String,
    onBack: () -> Unit,
    onOpenChat: (String) -> Unit,
    onIsChat: () -> Unit = {},
    onOpenWorkflowRuns: (String) -> Unit = {},
    onOpenFriend: ((String) -> Unit)? = null,
    onOpenShare: ((String) -> Unit)? = null,
    onOpenUsage: (() -> Unit)? = null,
    /** Side by side in the session menu; null (a Side by side column itself) leaves it out. */
    onOpenSplit: (() -> Unit)? = null,
    onOpenAgents: (() -> Unit)? = null,
    onOpenMemory: (() -> Unit)? = null,
) {
    val container = LocalAppContainer.current
    val hub = container.hub
    val vm: ChatViewModel = viewModel(key = "chat:$sessionId") { ChatViewModel(hub, sessionId, container.drafts) }
    // seen only while it is resumed on screen, a Side by side column too; covered or in the background it is not
    LifecycleResumeEffect(vm) {
        vm.onScreen.value = true
        onPauseOrDispose { vm.onScreen.value = false }
    }
    val session by vm.session.collectAsStateWithLifecycle()
    val items by vm.items.collectAsStateWithLifecycle()
    val live by vm.live.collectAsStateWithLifecycle()
    val queued by vm.pending.collectAsStateWithLifecycle()
    val previews by vm.previews.collectAsStateWithLifecycle()
    val running by vm.running.collectAsStateWithLifecycle()
    val loading by vm.loading.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val draft by vm.draft.collectAsStateWithLifecycle()
    val attachments by vm.attachments.collectAsStateWithLifecycle()
    val sending by vm.sending.collectAsStateWithLifecycle()
    val lossAsk by vm.lossAsk.collectAsStateWithLifecycle()
    val nextFor by vm.nextFor.collectAsStateWithLifecycle()
    val btws by vm.btws.collectAsStateWithLifecycle()
    val unsent by vm.unsent.collectAsStateWithLifecycle()
    val connection by hub.connection.collectAsStateWithLifecycle()
    val models by hub.models.collectAsStateWithLifecycle()
    val agents by hub.agents.collectAsStateWithLifecycle()
    val devices by hub.devices.collectAsStateWithLifecycle()
    val me by hub.me.collectAsStateWithLifecycle()
    val runs by vm.runs.collectAsStateWithLifecycle()
    val sessions by hub.sessions.collectAsStateWithLifecycle()
    // folders across devices: the banner above the composer, moving, and Choose folder
    val locVm: LocationViewModel = viewModel(key = "loc:$sessionId") { LocationViewModel(hub, sessionId) }
    val chooser by locVm.chooser.collectAsStateWithLifecycle()
    var pickDevice by remember { mutableStateOf(false) }
    // the folder and computer chip's sheet, when it holds both
    var pickWhere by remember { mutableStateOf(false) }
    val snackbar = rememberToasts()
    MessagesEffect(vm.messages, snackbar)
    MessagesEffect(locVm.messages, snackbar)
    // the account's notes line under the top bar (NotesStrip.kt)
    val notesVm: NotesViewModel = viewModel(key = "notes") { NotesViewModel(hub) }
    var addingNote by remember { mutableStateOf(false) }
    MessagesEffect(notesVm.messages, snackbar)
    // text or files shared to this session from another app ("Share to"): in the box, not sent
    LaunchedEffect(sessionId) {
        hub.pendingShare.collect { s ->
            if (s != null && s.to == sessionId && hub.pendingShare.compareAndSet(s, null)) {
                vm.addShared(s.text, s.attachments)?.let { snackbar.showSnackbar(it) }
            }
        }
    }
    // a repo session: its state from the hub, on open, when its summary changes, and after each turn
    val repoVm: RepoViewModel = viewModel(key = "repo:$sessionId") { RepoViewModel(hub, sessionId) }
    val repoLive by repoVm.repo.collectAsStateWithLifecycle()
    val repoBusy by repoVm.busy.collectAsStateWithLifecycle()
    var repoAsk by remember { mutableStateOf<RepoAsk?>(null) }
    var sendingToFriend by remember { mutableStateOf(false) }
    MessagesEffect(repoVm.messages, snackbar)
    val repoMeta = session?.repo
    LaunchedEffect(repoMeta, running) { if (repoMeta != null) repoVm.reload() }
    val repoAction: (RepoAction) -> Unit = { a ->
        when (a) {
            RepoAction.PUSH -> if ((repoLive?.dirty ?: 0) > 0) repoAsk = RepoAsk.COMMIT else repoVm.push(null)
            RepoAction.OPEN_PR -> repoVm.startPr()
            RepoAction.CLEAN_UP -> repoAsk = RepoAsk.CLEAN
        }
    }

    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()
    OlderOnTop(listState, vm::loadOlder)

    var actionsFor by remember { mutableStateOf<Message?>(null) }
    var pickFor by remember { mutableStateOf<Pair<PickFor, Message?>?>(null) }
    var rewindFor by remember { mutableStateOf<Message?>(null) }
    /** Your message to edit: it and what follows leave, its words go back in the box. */
    var editFor by remember { mutableStateOf<Message?>(null) }
    /** An earlier turn to run again: it and what came after it go, so it asks first. */
    var retryFor by remember { mutableStateOf<Message?>(null) }
    var showTodos by remember { mutableStateOf(false) }
    var sheet by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var checkpoints by remember { mutableStateOf(false) }
    // the session panel: Details and Files (web ContextPanel)
    var details by remember { mutableStateOf(false) }
    var connectorsOpen by remember { mutableStateOf(false) }
    var pickingLane by remember { mutableStateOf(false) }
    var modeSetup by remember { mutableStateOf(false) }

    // a chat opened as a session goes where chats are (CHAT-AND-MOTION 2.2)
    LaunchedEffect(session?.kind) {
        if (session?.isChat == true) onIsChat()
    }
    // a line handed over by the screen that started this one (what a "/" command said)
    LaunchedEffect(sessionId) {
        val (text, _) = ChatHandoff.takeNote(sessionId) ?: return@LaunchedEffect
        snackbar.showSnackbar(text)
    }
    // "/" in the box lists the hub's commands
    var commands by remember { mutableStateOf<List<CommandDef>>(emptyList()) }
    var skills by remember { mutableStateOf<List<dev.conclave.client.model.SkillDef>>(emptyList()) }
    LaunchedEffect(connection) {
        if (connection == ConnectionState.OPEN) {
            commands = runCatching { hub.api { it.commands() } }.getOrDefault(commands)
            skills = runCatching { hub.api { it.skills() } }.getOrDefault(skills)
        }
    }
    // the "/" menu in sections (web slash.ts): built-ins, skills, custom; settings commands open a sheet
    val slashItems = remember(session?.mode, session?.kind, session?.agent, skills, commands, agents) {
        session?.let { ss -> Slash.slashItems(Slash.chatMode(ss), skills, commands, agents.firstOrNull { it.name == ss.agent }) }.orEmpty()
    }
    var slashSheet by remember { mutableStateOf<SlashSheet?>(null) }
    fun openSheet(sh: SlashSheet) {
        vm.draft.value = ""
        when (sh) {
            SlashSheet.MCP -> connectorsOpen = true
            else -> slashSheet = sh
        }
    }
    fun share(arg: String) {
        val (format, type) = Slash.exportFormat(arg)
        vm.export(format) { _, text -> context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_TEXT, text), "Share session")) }
    }
    /** A new session like this one (/new: same agent, model, device; /clear: the same settings too), opened. */
    fun fresh(same: Boolean) {
        val ss = session ?: return
        vm.draft.value = ""
        scope.launch {
            runCatching {
                hub.api {
                    it.createSession(
                        CreateSessionInput(agent = ss.agent, model = ss.model, device = ss.device, cwd = if (same) ss.cwd else null, mode = if (same) ss.mode else null, permissionMode = if (same) ss.permissionMode else null, modeConfig = if (same) ss.modeConfig else null),
                    )
                }
            }.onSuccess { onOpenChat(it.id) }.onFailure { snackbar.showSnackbar(errorText(it as? Exception ?: Exception(it))) }
        }
    }
    /** A "/name args" line: built-ins run here (web Composer.tsx runBuiltin), anything else on the hub. */
    fun runLine(line: String): Boolean {
        val (name, arg) = Slash.command(line) ?: return false
        val it = Slash.findSlash(slashItems, name) ?: return false
        if (it.section != SlashSection.COMMANDS) {
            vm.runCommand(line)
            return true
        }
        when (it.name) {
            "agents" -> if (arg.isNotEmpty()) { vm.draft.value = ""; vm.setAgent(arg) } else openSheet(SlashSheet.AGENTS)
            "model", "handoff" -> if (arg.isNotEmpty()) { vm.draft.value = ""; vm.pickModel(arg) } else openSheet(SlashSheet.MODEL)
            "export" -> { vm.draft.value = ""; share(arg) }
            "jury", "debate" -> { vm.draft.value = ""; vm.modeThenAsk(Slash.modeOf(it.name)!!, arg) }
            "new" -> fresh(same = false)
            "clear" -> fresh(same = true)
            "fork" -> { vm.draft.value = ""; vm.forkNow(onOpenChat) }
            "rewind" -> { vm.draft.value = ""; Slash.rewindSeq(live.messages)?.let { seq -> vm.rewindTo(seq) } }
            "btw" -> if (arg.isEmpty()) vm.draft.value = "/btw " else vm.send()
            else -> {
                val sh = it.sheet
                if (sh != null && arg.isEmpty()) openSheet(sh) else vm.runCommand(line)
            }
        }
        return true
    }

    val latestNoticeId = live.messages.lastOrNull { it.kind == MessageKind.NOTICE }?.id
    // an assistant turn is one item, so its tool calls fold into one line
    val rows = remember(items) { ChatItems.turns(items) }
    // a message search hit (Search): scroll to it, paging back until it is loaded. The rows are the list's last items, reversed
    val focus by hub.focusMessage.collectAsStateWithLifecycle()
    LaunchedEffect(focus, rows) {
        val (sid, mid) = focus?.takeIf { it.first == sessionId } ?: return@LaunchedEffect
        val i = rows.indexOfFirst { mid in MessageFocus.ids(it) }
        if (i < 0) return@LaunchedEffect vm.loadOlder()
        val total = snapshotFlow { listState.layoutInfo.totalItemsCount }.first { it >= rows.size }
        listState.scrollToItem(total - 1 - i)
        if (hub.focusMessage.value?.first == sid) hub.focusMessage.value = null
    }
    val lastTurnKey = rows.lastOrNull { it is ChatItem.Turn }?.key

    // the turn's live line and the composer's Rim say the same thing (CHAT-AND-MOTION 1.9)
    val status = session?.status
    // a subagent or a workflow agent under this session waits on you: so does the turn that started it (Asks.kt)
    val childWaits = status == SessionStatus.RUNNING && Asks.below(live.approvals + live.questions, sessionId)
    val waitingOnYou = status == SessionStatus.WAITING_APPROVAL || status == SessionStatus.WAITING_INPUT || childWaits
    val resuming = status == SessionStatus.WAITING_RESET
    val turnLive = running || waitingOnYou || resuming
    // a refused turn whose notice offers the next model of Refusal fallback: on the notice and in the turn's row
    val nextModel = remember(live.messages, status) { NextModel.of(live.messages, status) }
    val tryingNext = nextModel != null && nextFor == nextModel.reply.id
    val turn = remember(sessionId) { TurnClock() }
    val turnStart = live.messages.lastOrNull { it.role == Role.USER }?.createdAt?.takeIf { it in 1..System.currentTimeMillis() }
    turn.update(turnLive, turnStart, System.currentTimeMillis())
    val activity = remember(live.messages, live.runningTools) { SessionLive.activity(live.messages, live.runningTools) }
    // workflows and subagents: their rows in the turns, and "2 running tasks" above the composer
    val work = SessionWork(session, runs).live(live)
    val tasks = remember(session, live.messages, live.toolResults, runs, sessions) { Tasks.running(session, live.messages, live.toolResults, runs, sessions) }
    val rim = when {
        waitingOnYou -> RimState.WAITING
        running || sending -> RimState.LIVE
        status == SessionStatus.ERROR -> RimState.FAILED
        resuming || session == null -> RimState.IDLE
        else -> RimState.DONE
    }
    // a Security session: its review desk or the chat (web ReviewSwitch); the composer, Stop and drafts stay in both
    val security = session?.let { Start.modeOf(it) == StartMode.SECURITY && Start.modeOn(me?.preferences, "security") } == true
    // the desk first, as on the web; side by side only where both fit (web ReviewSwitch roomy)
    var reviewView by androidx.compose.runtime.saveable.rememberSaveable(sessionId) { mutableStateOf(dev.conclave.client.logic.ReviewDesk.REVIEW) }
    val roomy = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp >= 840
    val shownView = dev.conclave.client.logic.ReviewDesk.shownView(reviewView, roomy)
    val reviewOn = security && shownView != dev.conclave.client.logic.ReviewDesk.CHAT
    val reviewSplit = security && shownView == dev.conclave.client.logic.ReviewDesk.SPLIT
    var deskFocus by remember(sessionId) { mutableStateOf<String?>(null) }
    LaunchedEffect(sessionId, security) {
        if (!security) return@LaunchedEffect
        dev.conclave.app.ui.review.ReviewFocus.take(sessionId)?.let { (mid, chat) ->
            if (chat) { reviewView = dev.conclave.client.logic.ReviewDesk.CHAT; hub.focusMessage.value = sessionId to mid } else { if (shownView == dev.conclave.client.logic.ReviewDesk.CHAT) reviewView = dev.conclave.client.logic.ReviewDesk.REVIEW; deskFocus = mid }
        }
    }
    val asksHere = live.approvals.size + live.questions.size
    val queuedHere = queued.size
    val needsChat = dev.conclave.client.logic.ReviewDesk.needsChat(asksHere, queuedHere, waitingOnYou)
    // a request or your own new message: the desk gives way, so nothing waiting on you stays out of sight
    val sentHere = live.messages.lastOrNull { it.role == Role.USER && !dev.conclave.client.logic.AgentResults.isContextOnly(it) }?.id
    val loadedHere = !loading
    val switchWas = remember(sessionId) { arrayOf<Any?>(needsChat, loadedHere, sentHere) }
    LaunchedEffect(needsChat, loadedHere, sentHere) {
        val (wasNeeds, wasLoaded, wasSent) = Triple(switchWas[0] as Boolean, switchWas[1] as Boolean, switchWas[2] as String?)
        switchWas[0] = needsChat; switchWas[1] = loadedHere; switchWas[2] = sentHere
        if (security && dev.conclave.client.logic.ReviewDesk.switchToChat(shownView, wasNeeds, needsChat, wasLoaded, wasSent, sentHere)) reviewView = dev.conclave.client.logic.ReviewDesk.CHAT
    }
    val deskFindings = remember(live.messages) { live.messages.count { dev.conclave.client.logic.Findings.of(it) != null } }

    Scaffold(
        topBar = {
            Column {
                TopBar(title = session?.title?.ifBlank { null } ?: "New session", onTitle = if (session != null) ({ sheet = true }) else null)
                if (session?.isIncognito == true) IncognitoMark(code = true)
                if (security) {
                    val tabs = listOf(
                        dev.conclave.client.logic.ReviewDesk.REVIEW to (if (deskFindings > 0) "Review ($deskFindings)" else "Review"),
                        dev.conclave.client.logic.ReviewDesk.CHAT to (if (asksHere > 0) "Chat ($asksHere)" else "Chat"),
                    ) + if (roomy) listOf(dev.conclave.client.logic.ReviewDesk.SPLIT to "Side by side") else emptyList()
                    dev.conclave.app.ui.common.Segmented(shownView, tabs, { reviewView = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp))
                    if (reviewOn && !reviewSplit && needsChat) Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(dev.conclave.client.logic.ReviewDesk.needsChatWords(asksHere, queuedHere), style = ConclaveType.meta, color = Conclave.colors.warn, modifier = Modifier.weight(1f).semantics { liveRegion = androidx.compose.ui.semantics.LiveRegionMode.Polite })
                        TextButton(onClick = { reviewView = dev.conclave.client.logic.ReviewDesk.CHAT }) { Text("Open chat") }
                    }
                }
                // made from a friend's share: whose turns are quoted here
                session?.let { FriendShareLine(it, onOpenShare) }
                NotesStrip(notesVm, addingNote, onAdding = { addingNote = it })
            }
        },
        bottomBar = {
            // over the keyboard; the composer's own bar padding gives way to it
            Column(Modifier.imePadding()) {
                // the agent is busy while it runs: the failed checks would wait behind its turn
                val fix = repoLive?.takeIf { RepoWords.canFixChecks(it) && !running }?.let { { repoVm.fixChecks(); Unit } }
                session?.repo?.let { RepoRow(it, live = repoLive, busy = repoBusy, onAction = repoAction, onFix = fix) }
                TodoStrip(live.todos)
                session?.let { s -> LocationBanner(s, locVm, devices, onPickDevice = { pickDevice = true }) }
                RunningTasksLine(tasks, work, live.toolResults, asks = live.approvals + live.questions)
                // the session's browser on the hub, live: Watch and Take over (web BrowserLive)
                // and a Code session's Preview switch on the same row; a picked element goes into the box
                session?.let {
                    BrowserLiveLine(it.id, live.messages, live.runningTools, preview = Start.modeOf(it) == StartMode.CODE) { pick ->
                        vm.draft.value = listOf(vm.draft.value.trimEnd(), pick).filter(String::isNotEmpty).joinToString("\n\n")
                    }
                }
                RetryProvider(session, live.messages, models)
                val s = session
                val info = hub.modelInfo(s?.model)
                val coding = s != null && Start.modeOf(s) == StartMode.CODE
                // Code's computer says itself only when there is more than one (docs/DESIGN.md 40); the assistant runs on the hub
                val showComputer = coding && s?.parentId == null && Start.showsComputer(devices, repo = s?.repo != null)
                val comments by vm.comments.list.collectAsStateWithLifecycle()
                val commentsSending by vm.comments.sending.collectAsStateWithLifecycle()
                val busy = running || waitingOnYou
                CommentTray(comments, busy, commentsSending, onSend = { vm.sendComments(busy) }, onEdit = vm.comments::edit, onRemove = { vm.comments.remove(listOf(it)) })
                // a message that is one of the hub's commands runs as that command
                val sendBox: () -> Unit = {
                    if (attachments.isNotEmpty() || !runLine(draft)) {
                        vm.send()
                        // the reply comes into view and is followed, even when you had scrolled up (reverse layout: 0 is the bottom)
                        scope.launch { listState.animateScrollToItem(0) }
                    }
                }
                ChatComposer(
                    ComposerModel(
                        draft = draft,
                        onDraft = { vm.draft.value = it },
                        attachments = attachments,
                        onAttach = vm::addAttachment,
                        onRemove = vm::removeAttachment,
                        model = s?.model?.ifBlank { null },
                        onModel = { vm.pickModel(it) },
                        running = running,
                        busy = sending,
                        placeholder = if (running) "Reply or steer" else if (waitingOnYou) "Reply, sent after you answer" else Start.placeholder(StartMode.CODE),
                        onSend = sendBox,
                        onStop = vm::stop,
                        // a command runs as one, never into the turn (web Composer send routes it first)
                        onSteer = { if (attachments.isNotEmpty() || !runLine(draft)) vm.steer() },
                        askAside = running || waitingOnYou,
                        btws = btws,
                        onDismissBtw = vm::dismissBtw,
                        unsent = unsent,
                        onResend = vm::resendUnsent,
                        onEditUnsent = vm::editUnsent,
                        onDropUnsent = vm::dropUnsent,
                        headsUp = s?.status != SessionStatus.WAITING_RESET,
                        rim = rim,
                        effort = info?.effort,
                        effortValue = s?.chat?.thinking,
                        follow = s?.let { ss -> Effort.follow(ss.agent, agents.firstOrNull { it.name == ss.agent }?.thinking, ss.model) },
                        onEffort = vm::setEffort,
                        cyberChoices = CyberAccess.choices(info),
                        cyberValue = s?.chat?.cyber,
                        onCyber = vm::setCyber,
                        sameModel = s?.chat?.sameModel == true,
                        onSameModel = if (s != null) vm::setSameModel else null,
                        security = s?.chat?.security == true,
                        // Security off in Settings: no switch, unless this session has it on (so it can still be turned off)
                        onSecurity = if (s != null && (Start.modeOn(me?.preferences, "security") || s.chat?.security == true)) vm::setSecurity else null,
                        context = ContextUse.of(live.messages, s, info),
                        onUsage = onOpenUsage,
                        // child sessions (subagents, Delegate jobs, workflow agents): their families join the limits chip
                        planModels = s?.let { p -> sessions.filter { it.parentId == p.id }.map { it.model } }.orEmpty(),
                        left = {
                            if (s != null) {
                                // Bypass is never hidden, not even in the Chat style (design review #6)
                                if (s.mode != SessionMode.CHAT || s.permissionMode == PermissionMode.BYPASS) PermissionChip(s.permissionMode, onChange = vm::setPermissionMode)
                                // the folder and the computer as one chip: "conclave · MacBook" (web Where.tsx FolderChip)
                                val folder = coding && s.repo == null
                                if (folder || showComputer) {
                                    val words = placeWords(if (folder) folderLabel(s.cwd) else null, if (showComputer) deviceLabel(s.device, devices) else null, s.device, LocalQuietLevel.current)
                                    QuietChip(if (folder) words else "on $words", onClickLabel = "Change where it works", onClick = {
                                        when {
                                            folder && showComputer -> pickWhere = true
                                            folder -> locVm.openChooser(locVm.location.value, s.device)
                                            else -> pickDevice = true
                                        }
                                    })
                                }
                                // Jury, Debate and Loop: their jurors, debaters or check (web Composer.tsx)
                                SessionModes.setupWords(s.mode, s.modeConfig)?.let { w ->
                                    QuietChip(w, onClickLabel = "Set up ${SessionModes.label(s.mode)}", onClick = { modeSetup = true })
                                }
                            }
                        },
                        // one Options chip beside the model (web chat/Composer.tsx): the style with Ultra, the agent in Code, memory
                        options = { turn ->
                            if (s == null) OptionsChip(turn = turn)
                            if (s != null) {
                                val customs = Start.customAgents(agents, s.agent).map { it.name to it.description.ifBlank { null } }
                                OptionsChip(
                                    style = StyleOption(s.mode, onMode = vm::setMode, ultra = s.ultra == true, onUltra = if (s.mode != SessionMode.CHAT) ({ on: Boolean -> vm.setUltra(on) }) else null),
                                    agent = if (coding) AgentOption(s.agent, listOf(Start.CODE_AGENT to "The default. Hands work to its subagents itself") + customs, onChange = vm::setAgent) else null,
                                    memory = if (s.isIncognito) null else MemoryOption(memoryModeOf(s.chat), onChange = vm::setMemory),
                                    turn = turn,
                                )
                            }
                        },
                        commands = commands,
                        slash = s?.let { ss ->
                            SlashModel(slashItems, sectioned = true, cwd = ss.cwd, device = ss.device, browse = { dev, dir -> hub.api { it.browse(dev ?: ss.device, dir) } }, devices = devices, readFile = { dev, p -> hub.api { it.readDeviceFile(dev, p) } }, onPick = { item ->
                                when (Slash.pickAction(item)) {
                                    SlashPick.SHEET -> openSheet(item.sheet!!)
                                    SlashPick.FILL -> vm.draft.value = "/${item.name} "
                                    else -> runLine("/${item.name}")
                                }
                            })
                        },
                        // Code: Design direction (web Composer.tsx plus)
                        plus = if (coding && s != null) { dismiss ->
                            OptionRow("Design direction…", DesignDirections.plusDetail(s.meta), onClick = {
                                dismiss()
                                slashSheet = SlashSheet.DESIGN
                            })
                        } else null,
                    ),
                    groups = models,
                    onError = { msg -> scope.launch { snackbar.showSnackbar(msg) } },
                )
            }
        },
        snackbarHost = { ToastHost(snackbar) },
        containerColor = Conclave.colors.bg,
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            val desk = session
            val deskPane: @Composable (Modifier) -> Unit = { m ->
                Box(m) {
                    if (desk != null) dev.conclave.app.ui.review.ReviewDeskPane(
                        desk, live.messages, deskFocus,
                        // side by side the chat is already there: only scroll it to the notice
                        onShowChat = { mid -> if (!reviewSplit) reviewView = dev.conclave.client.logic.ReviewDesk.CHAT; if (mid != null) hub.focusMessage.value = sessionId to mid },
                        onOpenRow = { row, chat -> dev.conclave.app.ui.review.ReviewFocus.set(row.sessionId, row.id, chat); onOpenChat(row.sessionId) },
                    )
                }
            }
            if (reviewOn && !reviewSplit) {
                deskPane(Modifier.fillMaxSize())
                return@Box
            }
            Row(Modifier.fillMaxSize()) {
            if (reviewSplit) deskPane(Modifier.weight(0.45f).fillMaxHeight())
            Column(Modifier.weight(1f).fillMaxHeight()) {
                OfflineBanner(connection)
                error?.let { ErrorBanner(it, onRetry = { vm.load() }) }
                // allow and close the gap: a decided prompt confirms in place, then slides away
                val approvalHold = rememberGapHold()
                val approvalRows = rememberGapList(live.approvals, { it.id }, approvalHold)
                val questionRows = rememberGapList(live.questions, { it.id })
                if (loading && items.isEmpty()) {
                    LoadingBox()
                } else {
                    // tool rows name files relative to the session's folder; the text is at the Text size of Settings, Appearance
                    CompositionLocalProvider(LocalSessionCwd provides session?.cwd, LocalDensity provides chatDensity(), dev.conclave.app.ui.common.LocalCommentOn provides vm.comments::add, dev.conclave.app.ui.conversation.LocalChatMessages provides live.messages) {
                        LazyColumn(
                            state = listState,
                            reverseLayout = true,
                            modifier = Modifier.fillMaxSize(),
                        ) {
                            items(questionRows, key = { "q:" + it.key }) { e ->
                                QuestionPrompt(e.item, onAnswer = { vm.answer(e.item.id, it).await() }, modifier = gapItem().gapRow(e.leaving).padding(horizontal = 20.dp, vertical = 6.dp), viewing = sessionId)
                            }
                            items(approvalRows, key = { "a:" + it.key }) { e ->
                                val a = e.item
                                ApprovalPrompt(
                                    a,
                                    onDecide = { vm.resolveApproval(a.id, it).await() },
                                    cwd = session?.cwd,
                                    onConfirm = approvalHold::confirm,
                                    modifier = gapItem().gapRow(e.leaving).padding(horizontal = 20.dp, vertical = 6.dp),
                                    // a subagent's request says who asks, above it
                                    viewing = sessionId,
                                )
                            }
                            // while it works, the last line: the animated mark and the step in words
                            if (turnLive && status != SessionStatus.ERROR) {
                                item(key = "live") {
                                    SessionLiveLine(
                                        status = if (childWaits) SessionStatus.WAITING_APPROVAL else status,
                                        running = running && !childWaits,
                                        activity = activity,
                                        turn = turn,
                                        resumeAt = session?.resumeAt,
                                        modifier = Modifier.padding(horizontal = 20.dp, vertical = 6.dp),
                                        sessionId = sessionId,
                                    )
                                }
                            }
                            // what you sent while it works waits after the turn, in the order it will run (CHAT-AND-MOTION 2.11)
                            // never one whose message is in the list already: a key twice would end the screen
                            val taken = rows.flatMapTo(HashSet()) { r -> (r as? ChatItem.User)?.let { PendingQueue.pendingIds(it.message) }.orEmpty() }
                            items(queued.filter { it.id !in taken }.asReversed(), key = { PendingQueue.key(it.id) }) { p ->
                                PendingUserMessage(p, local = previews[p.id], onRemove = { vm.removeQueued(p.id) }, onSend = { vm.sendHeld(p.id) }, onEdit = if (PendingQueue.canEdit(p, previews[p.id])) ({ vm.editQueued(p) }) else null)
                            }
                            // a message that took a waiting one's place keeps its row (the same key), so nothing moves or rises
                            items(rows.asReversed(), key = { (it as? ChatItem.User)?.let { u -> PendingQueue.keyOf(u.message) } ?: it.key }) { item ->
                                when (item) {
                                    // a tap opens your message's actions; a long press selects its text
                                    is ChatItem.User -> UserMessage(item.message, onTap = { actionsFor = item.message })
                                    is ChatItem.Turn -> {
                                        val last = item.key == lastTurnKey
                                        TurnView(
                                            messages = item.messages,
                                            live = live,
                                            running = last && turnLive,
                                            cwd = session?.cwd,
                                            work = work,
                                            // every turn ends with its icons once it is done; earlier ones quieter
                                            foot = if (!(last && turnLive)) {
                                                {
                                                    TurnFoot(
                                                        text = item.messages.filter { it.role == Role.ASSISTANT }.joinToString("\n\n") { it.content.plainText() }.trim(),
                                                        // the last turn goes again at once; an earlier one asks first, as what follows it goes
                                                        onRetry = if (NextModel.providerFailure(live.messages) != null) null else {
                                                            { if (last) vm.retryLast() else retryFor = item.messages.first() }
                                                        },
                                                        onMore = { actionsFor = item.messages.last() },
                                                        quiet = !last,
                                                        messages = item.messages,
                                                        extra = nextModel?.takeIf { o -> item.messages.any { it.id == o.reply.id } }?.let { o ->
                                                            { NextModelAct(busy = tryingNext, onClick = { vm.tryNextModel(o.reply) }) }
                                                        },
                                                    )
                                                }
                                            } else {
                                                null
                                            },
                                        )
                                    }
                                    // turns() joins these; one alone reads as a turn of its own
                                    is ChatItem.Assistant -> TurnView(listOf(item.message), live, running = false, cwd = session?.cwd, work = work)
                                    is ChatItem.Aside -> AsideMessage(item.message, live)
                                    is ChatItem.Jury -> JuryView(item.answers, item.verdict, live)
                                    is ChatItem.Notice -> NoticeLine(
                                        message = item.message,
                                        session = session,
                                        isLatestNotice = item.message.id == latestNoticeId,
                                        onResume = { vm.resumeNow() },
                                        onSwitchModel = { pickFor = PickFor.SWITCH to null },
                                        onTryNext = nextModel?.takeIf { it.notice.id == item.message.id }?.let { o -> { vm.tryNextModel(o.reply) } },
                                        tryingNext = tryingNext,
                                        result = item.result,
                                    )
                                    is ChatItem.Summary -> SummaryLine(item.message)
                                }
                            }
                        }
                    }
                }
            }
            }
            if (listState.firstVisibleItemIndex > 2) {
                SmallFloatingActionButton(
                    onClick = { scope.launch { listState.animateScrollToItem(0) } },
                    containerColor = Conclave.colors.bgRaise,
                    contentColor = Conclave.colors.fg2,
                    modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp),
                ) { Icon(Icons.Outlined.KeyboardArrowDown, contentDescription = "Jump to latest") }
            }
        }
    }

    val s = session
    if (sheet && s != null) {
        fun then(block: () -> Unit): () -> Unit = {
            sheet = false
            block()
        }
        val done = live.todos.count { it.status == TodoStatus.COMPLETED }
        ConversationSheet(
            s,
            deviceName = deviceLabel(s.device, devices),
            onDismiss = { sheet = false },
            actions = buildList {
                if (running) add(SheetAction("Stop", onClick = then { vm.stop() }))
                // delegated work (docs/DESIGN.md 43): a normal session of its kind from now on
                if (Delegated.isDelegated(s)) add(SheetAction(Delegated.MOVE, onClick = then { vm.moveToMainList() }))
                add(SheetAction("Details", onClick = then { details = true }))
                add(SheetAction("Rename", onClick = then { renaming = true }))
                add(SheetAction("Add a note", onClick = then { addingNote = true }))
                if (!running) add(SheetAction("Compact", onClick = then { vm.runCommand("/compact") }))
                // web Side by side: watch it next to others (sessions only, not chats)
                if (!s.isChat && onOpenSplit != null) {
                    add(SheetAction("Side by side", onClick = then {
                        hub.saveSplit(dev.conclave.client.logic.Split.add(dev.conclave.client.logic.Split.shown(hub.me.value?.preferences?.splitView, hub.sessions.value), s.id))
                        onOpenSplit()
                    }))
                }
                add(SheetAction("Checkpoints", onClick = then { checkpoints = true }))
                add(SheetAction("Connectors", onClick = then { connectorsOpen = true }))
                // Security sessions once a lane is set (web LaneChip)
                val lane = SessionExtras.laneOf(s.meta)
                if (s.chat?.security == true && lane != null) add(SheetAction("Lane: ${lane.short}", onClick = then { pickingLane = true }))
                add(
                    SheetAction("Share as Markdown", onClick = then {
                        vm.export { _, md -> context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/markdown").putExtra(Intent.EXTRA_TEXT, md), "Share session")) }
                    }),
                )
                if (ShareWords.canSend(s)) add(SheetAction("Send to friend", onClick = then { sendingToFriend = true }))
                // a repo session: Push, Open pull request, View pull request, Check now, Clean up (docs/DESIGN.md 30)
                val r = repoLive
                if (s.repo != null && r != null) {
                    val can = RepoWords.actions(r)
                    if (RepoWords.canFixChecks(r) && !running) add(SheetAction("Fix failing checks", onClick = then { repoVm.fixChecks() }))
                    if (can.push) add(SheetAction("Push", onClick = then { repoAction(RepoAction.PUSH) }))
                    if (can.openPr) add(SheetAction("Open pull request", onClick = then { repoAction(RepoAction.OPEN_PR) }))
                    val prUrl = r.pr?.url
                    if (can.viewPr && prUrl != null) add(SheetAction("View pull request", onClick = then { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(prUrl))) } }))
                    if (RepoWords.canCheck(r)) add(SheetAction("Check now", onClick = then { repoVm.reload(refresh = true) }))
                    if (can.cleanUp) add(SheetAction("Clean up", onClick = then { repoAction(RepoAction.CLEAN_UP) }))
                    // a folder worktree ("Run in a worktree"): Merge into its base, Discard
                    if (RepoWords.canMerge(r)) add(SheetAction("Merge into ${r.base}", onClick = then { repoAsk = RepoAsk.MERGE }))
                    if (RepoWords.canDiscard(r)) add(SheetAction("Discard", onClick = then { repoAsk = RepoAsk.DISCARD }))
                }
                add(
                    SheetAction("Archive", onClick = then {
                        // a repo session whose worktree is still there asks whether to clean up too
                        if (s.repo?.cleaned == false) {
                            repoAsk = RepoAsk.ARCHIVE
                        } else {
                            vm.archive()
                            onBack()
                        }
                    }),
                )
                add(SheetAction("Move to Chat", onClick = then { vm.moveToChat() }))
                add(SheetAction(if (s.pinned) "Unpin" else "Pin", onClick = then { vm.togglePin() }))
                if (live.todos.isNotEmpty()) add(SheetAction("Todo list, $done of ${live.todos.size} done", onClick = then { showTodos = true }))
                add(SheetAction("Workflow runs", onClick = then { onOpenWorkflowRuns(sessionId) }))
                add(SheetAction("Compact context", onClick = then { vm.compact() }))
                if (!s.isChat) add(SheetAction("Move to hub (copy folder)", onClick = then { vm.moveToHub() }))
                add(SheetAction("Delete", danger = true, onClick = then { deleting = true }))
            },
        )
    }

    if (details && s != null) {
        dev.conclave.app.ui.conversation.SessionPanelSheet(
            s,
            messages = live.messages,
            todos = live.todos,
            tasks = tasks,
            runs = runs,
            results = live.toolResults,
            info = hub.modelInfo(s.model),
            devices = devices,
            toasts = snackbar,
            onRewound = { rewound ->
                details = false
                // the hub cut the history: read it all again, not only what came after the old end
                vm.rewound(rewound)
            },
            onDismiss = { details = false },
        )
    }

    session?.let { s0 ->
        RepoDialogs(s0, repoVm, repoAsk, onAsk = { repoAsk = it }, onArchive = {
            vm.archive()
            onBack()
        })
        if (checkpoints) {
            val list by vm.checkpoints.collectAsStateWithLifecycle()
            LaunchedEffect(Unit) { vm.loadCheckpoints() }
            var confirm by remember { mutableStateOf<dev.conclave.client.model.Checkpoint?>(null) }
            dev.conclave.app.ui.conversation.OptionsSheet("Checkpoints", onDismiss = { checkpoints = false }) {
                val l = list
                when {
                    l == null -> LoadingBox()
                    l.isEmpty() -> Text("No checkpoints yet. The hub takes one before each file change.", style = ConclaveType.body, color = Conclave.colors.fg3, modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp))
                    else -> l.forEach { cp ->
                        val words = listOf(dev.conclave.client.logic.Format.relative(cp.createdAt, System.currentTimeMillis()), if (cp.files == 1) "1 file" else "${cp.files} files", cp.commit.take(7)).joinToString(" · ")
                        OptionRow(words, "Restore files only", onClick = { confirm = cp })
                    }
                }
            }
            confirm?.let { cp ->
                ConfirmDialog(
                    title = "Restore files only?",
                    text = "Files go back to how they were at this checkpoint. Every message stays.",
                    confirmLabel = "Restore files",
                    destructive = true,
                    onConfirm = {
                        confirm = null
                        checkpoints = false
                        vm.restoreFiles(cp.id)
                    },
                    onDismiss = { confirm = null },
                )
            }
        }
        slashSheet?.let { sh ->
            if (sh == SlashSheet.CONTEXT) {
                ContextSheet(ContextUse.of(live.messages, s0, hub.modelInfo(s0.model)), onUsage = onOpenUsage, onDismiss = { slashSheet = null })
            } else {
                SlashSheets(
                    sh, s0, slashItems, skills, live.messages,
                    SlashSheetActions(
                        onPick = { item ->
                            slashSheet = null
                            when (Slash.pickAction(item)) {
                                SlashPick.SHEET -> openSheet(item.sheet!!)
                                SlashPick.FILL -> vm.draft.value = "/${item.name} "
                                else -> runLine("/${item.name}")
                            }
                        },
                        onPermission = vm::setPermissionMode,
                        onAgent = vm::setAgent,
                        onModel = { vm.pickModel(it) },
                        onEffort = vm::setEffort,
                        onMemory = vm::setMemory,
                        onDesign = vm::setDesign,
                        onOpenSession = onOpenChat,
                        onOpenAgents = onOpenAgents,
                        onOpenMemory = onOpenMemory,
                    ),
                    onClose = { slashSheet = null },
                )
            }
        }
        if (connectorsOpen) {
            val list by vm.connectors.collectAsStateWithLifecycle()
            LaunchedEffect(Unit) { vm.loadConnectors() }
            val off = SessionExtras.mcpOff(s0.meta)
            OptionsSheet("Connectors", onDismiss = { connectorsOpen = false }) {
                val l = list
                when {
                    l == null -> LoadingBox()
                    l.isEmpty() -> Text("No connected servers to turn on or off here.", style = ConclaveType.body, color = Conclave.colors.fg3, modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp))
                    else -> l.forEach { m ->
                        SwitchRow(m.name, if (m.tools == 1) "1 tool" else "${m.tools} tools", m.name !in off) { on -> vm.setMcpOff(SessionExtras.toggled(off, m.name, on)) }
                    }
                }
            }
        }
        if (pickingLane) {
            val cur = SessionExtras.laneOf(s0.meta)
            OptionsSheet("Lane", onDismiss = { pickingLane = false }) {
                SessionExtras.LANES.forEach { l ->
                    ChoiceRow(l.label, selected = l.value == cur?.value, onClick = {
                        pickingLane = false
                        if (l.value != cur?.value) vm.setLane(l.value)
                    })
                }
            }
        }
        if (modeSetup && s0.mode in SessionModes.MORE_STYLES) {
            ModeSetupSheet(s0.mode, s0.modeConfig, models, onSave = {
                modeSetup = false
                vm.setModeConfig(it)
            }, onDismiss = { modeSetup = false })
        }
        if (sendingToFriend) {
            SendToFriendSheet(sessionId = s0.id, title = s0.title, chat = s0.isChat, onDismiss = { sendingToFriend = false }, onOpenFriend = onOpenFriend)
        }
        if (deleting) {
            ConfirmDialog(
                title = "Delete session?",
                text = "“${s0.title.ifBlank { "New session" }}” and its messages are deleted on the hub.",
                confirmLabel = "Delete",
                destructive = true,
                onConfirm = {
                    deleting = false
                    vm.delete { onBack() }
                },
                onDismiss = { deleting = false },
            )
        }
    }

    actionsFor?.let { m ->
        MessageActionsSheet(
            message = m,
            onDismiss = { actionsFor = null },
            onSendToFriend = if (session?.let { ShareWords.canSend(it) } == true) ({
                actionsFor = null
                sendingToFriend = true
            }) else null,
            onCopy = {
                copyToClipboard(context, if (m.role == Role.USER) m.content.visibleText() else m.content.plainText())
                actionsFor = null
            },
            onAskAnother = {
                actionsFor = null
                pickFor = PickFor.SECOND_OPINION to m
            },
            onFork = {
                actionsFor = null
                vm.fork(m) { id -> onOpenChat(id) }
            },
            onRewind = {
                actionsFor = null
                rewindFor = m
            },
            onEdit = if (m.role == Role.USER && m.content.visibleText().isNotBlank()) ({
                actionsFor = null
                editFor = m
            }) else null,
        )
    }

    editFor?.let { m ->
        ConfirmDialog(
            title = "Edit this message?",
            text = "Everything after it leaves the session, and the text goes back into the composer.",
            confirmLabel = "Edit",
            onConfirm = {
                vm.editSent(m)
                editFor = null
            },
            onDismiss = { editFor = null },
        )
    }

    pickFor?.let { (purpose, message) ->
        ModelPickerSheet(
            title = if (purpose == PickFor.SECOND_OPINION) "Ask another model" else "Switch to",
            groups = models,
            current = if (purpose == PickFor.SWITCH) session?.model else null,
            extra = if (purpose == PickFor.SECOND_OPINION) agents.map { "@" + it.name to it.name } else emptyList(),
            onPick = { ref ->
                pickFor = null
                if (purpose == PickFor.SECOND_OPINION && message != null) vm.secondOpinion(message, ref) else vm.pickModel(ref)
            },
            onDismiss = { pickFor = null },
        )
    }

    // a big chat's switch: the price, Full history or Short handover, and Ask once
    val step by vm.switchStep.collectAsStateWithLifecycle()
    step?.let { st ->
        SwitchSheet(
            model = st.model,
            estimate = st.estimate,
            onSwitch = { brief -> vm.switchTo(st.model, brief) },
            onAskOnce = { vm.askOnce(st.model) },
            onDismiss = { vm.switchStep.value = null },
        )
    }

    rewindFor?.let { m ->
        var restoreFiles by remember(m.id) { mutableStateOf(false) }
        ConfirmDialog(
            title = "Rewind here?",
            text = "Messages after this point are removed from the chat.",
            confirmLabel = "Rewind",
            destructive = true,
            onConfirm = {
                vm.rewind(m, restoreFiles)
                rewindFor = null
            },
            onDismiss = { rewindFor = null },
            extra = {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = restoreFiles, onCheckedChange = { restoreFiles = it })
                    Text("Also restore files from the checkpoint")
                }
            },
        )
    }

    retryFor?.let { m ->
        ConfirmDialog(
            title = "Run your message again?",
            text = "This turn and what came after it leave the session, then your message goes again.",
            confirmLabel = "Retry",
            onConfirm = {
                vm.retryBefore(m)
                retryFor = null
            },
            onDismiss = { retryFor = null },
        )
    }

    if (showTodos) TodoSheet(live.todos, onDismiss = { showTodos = false })

    if (pickWhere) {
        session?.let { s ->
            OptionsSheet("Where it works", onDismiss = { pickWhere = false }) {
                OptionRow("Folder", folderLabel(s.cwd), onClick = {
                    pickWhere = false
                    locVm.openChooser(locVm.location.value, s.device)
                })
                OptionRow("Computer", deviceLabel(s.device, devices), onClick = {
                    pickWhere = false
                    pickDevice = true
                })
            }
        }
    }
    if (pickDevice) {
        session?.let { ss ->
            MoveToDeviceDialog(
                session = ss,
                devices = devices,
                onPick = { d ->
                    pickDevice = false
                    locVm.moveTo(d.id)
                },
                onDismiss = { pickDevice = false },
            )
        }
    }

    val req = chooser
    val current = session
    if (req != null && current != null) {
        key(req) {
            FolderPickerSheet(req, current, locVm, devices, onDismiss = { locVm.closeChooser() })
        }
    }

    if (renaming) {
        var title by remember { mutableStateOf(session?.title.orEmpty()) }
        AlertDialog(
            onDismissRequest = { renaming = false },
            title = { Text("Rename session") },
            text = { OutlinedTextField(value = title, onValueChange = { title = it }, singleLine = true) },
            confirmButton = {
                TextButton(onClick = {
                    vm.rename(title.trim())
                    renaming = false
                }) { Text("Save") }
            },
            dismissButton = { TextButton(onClick = { renaming = false }) { Text("Cancel") } },
        )
    }
    // the hub could not read a file: the owner chooses, it is never dropped silently
    lossAsk?.let { words ->
        AlertDialog(
            onDismissRequest = vm::dismissLossAsk,
            title = { Text("Send without it?") },
            text = { Text(words) },
            confirmButton = { TextButton(onClick = vm::sendWithoutLost) { Text("Send without it") } },
            dismissButton = { TextButton(onClick = vm::dismissLossAsk) { Text("Cancel") } },
        )
    }
}

private fun copyToClipboard(context: Context, text: String) {
    val cm = context.getSystemService(ClipboardManager::class.java) ?: return
    cm.setPrimaryClip(ClipData.newPlainText("Conclave message", text))
}

/**
 * Under each turn once it is done (MOBILE-V2 5, as Claude's apps): Copy,
 * Retry, [extra] and More, always in view; fg-3 under the last turn, fg-4
 * under earlier ones ([quiet]). [extra]: one more action when it applies
 * ("Try the next model" on a refused turn).
 */
@Composable
private fun TurnFoot(text: String, onRetry: (() -> Unit)?, onMore: () -> Unit, quiet: Boolean = false, messages: List<Message> = emptyList(), extra: (@Composable () -> Unit)? = null) {
    val c = Conclave.colors
    val tint = if (quiet) c.fg4 else c.fg3
    val context = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1_500)
            copied = false
        }
    }
    // the icons line up with the text: their own padding is taken back
    Row(Modifier.offset(x = (-12).dp).heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        if (text.isNotBlank()) {
            IconButton(onClick = { copyToClipboard(context, text); copied = true }, modifier = Modifier.size(48.dp)) {
                Swap(on = copied, off = { Icon(Icons.Outlined.ContentCopy, contentDescription = "Copy", modifier = Modifier.size(18.dp), tint = tint) }) {
                    Icon(Icons.Outlined.Check, contentDescription = "Copied", modifier = Modifier.size(18.dp), tint = c.fg2)
                }
            }
        }
        if (onRetry != null) IconButton(onClick = onRetry, modifier = Modifier.size(48.dp)) {
            Icon(Icons.Outlined.Refresh, contentDescription = "Retry", modifier = Modifier.size(18.dp), tint = tint)
        }
        extra?.invoke()
        IconButton(onClick = onMore, modifier = Modifier.size(48.dp)) {
            Icon(Icons.Outlined.MoreHoriz, contentDescription = "More actions", modifier = Modifier.size(18.dp), tint = tint)
        }
        // the exact speed of the turn, from the hub's usage (Settings, Appearance)
        TurnSpeedText(messages, tint)
    }
}

/**
 * A message's actions: a sheet of plain rows, from a tap on your message or
 * "..." under a turn (Copy is in the turn's row, so the sheet has it for
 * your message only). The model picker under the composer switches models.
 */
@Composable
private fun MessageActionsSheet(
    message: Message,
    onDismiss: () -> Unit,
    onCopy: () -> Unit,
    onAskAnother: () -> Unit,
    onFork: () -> Unit,
    onRewind: () -> Unit,
    onSendToFriend: (() -> Unit)? = null,
    /** Your message: rewind to before it and put its words back in the box (web Turn.tsx Edit). */
    onEdit: (() -> Unit)? = null,
) {
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = Conclave.colors.bgRaise) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 12.dp)) {
            if (message.role == Role.USER) SheetRow("Copy", onClick = onCopy)
            if (onEdit != null) SheetRow("Edit", onClick = onEdit)
            if (message.role == Role.ASSISTANT) SheetRow("Ask another model", onClick = onAskAnother)
            SheetRow("Fork from here", onClick = onFork)
            SheetRow("Rewind to here", onClick = onRewind)
            if (onSendToFriend != null) SheetRow("Send to friend", onClick = onSendToFriend)
        }
    }
}

/**
 * Near the top of what a transcript holds (a reversed list, so its last
 * items): [load] reads the page before it. The count asks again after each
 * page lands, so a page that fits the screen still reads the next one.
 */
@Composable
internal fun OlderOnTop(state: LazyListState, load: () -> Unit) {
    val current by rememberUpdatedState(load)
    LaunchedEffect(state) {
        snapshotFlow { state.layoutInfo.run { totalItemsCount.takeIf { it > 0 && (visibleItemsInfo.lastOrNull()?.index ?: 0) >= it - 3 } } }
            .collect { if (it != null) current() }
    }
}

