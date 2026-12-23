@file:OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.panel

import android.widget.Toast
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.runtime.saveable.rememberSaveable
import dev.conclave.app.ui.theme.LocalNext
import dev.conclave.client.chatFolders
import dev.conclave.client.createChatFolder
import dev.conclave.client.logic.NextLook
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import dev.conclave.client.logic.GroupTarget
import dev.conclave.client.logic.CanvasFile
import androidx.compose.material.icons.automirrored.outlined.MenuOpen
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionPatch
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SwapVert
import androidx.compose.material.icons.outlined.TaskAlt
import androidx.compose.material.icons.outlined.WbSunny
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.data.HubProblem
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.Glyphs
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.hubName
import dev.conclave.app.ui.common.rememberNow
import dev.conclave.app.ui.home.ModeSwitch
import dev.conclave.app.ui.motion.Motion
import dev.conclave.app.ui.motion.reducedMotion
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.app.update.waiting
import dev.conclave.client.ConnectionState
import dev.conclave.client.logic.Delegated
import dev.conclave.client.logic.DelegatedRow
import dev.conclave.client.logic.Drawer
import dev.conclave.client.logic.GroupBy
import dev.conclave.client.logic.Meetings
import dev.conclave.client.logic.Panel
import dev.conclave.client.logic.Recent
import dev.conclave.client.logic.SharedChatWords
import dev.conclave.client.logic.SharedProjectWords
import dev.conclave.app.ui.friends.ShareProjectSheet
import dev.conclave.client.acceptChatInvite
import dev.conclave.client.declineChatInvite
import dev.conclave.client.model.ChatInviteCard
import dev.conclave.client.logic.RecentDot
import dev.conclave.client.logic.ShowFilter
import dev.conclave.client.logic.SortBy
import dev.conclave.client.logic.Start
import dev.conclave.client.logic.StartMode
import dev.conclave.client.meetings
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.Meeting
import dev.conclave.client.update.UpdatePrompt
import dev.conclave.app.data.HubRepository
import dev.conclave.client.ConclaveClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * The side panel, simple as the Claude app's: New and Search at the top
 * (Search opens the command palette, [onSearch]), the Chat, Assistant and
 * Code switch, then the conversations of that [mode] in groups (Group by:
 * project, device or time), Delegated work (a Delegate call's sessions, in
 * every mode, folding), and at the foot the account row (avatar, name,
 * the hub's state) that opens Settings. Every other page is in Settings,
 * except Meetings under Search while it is on (docs/design/MEETING-MODE.md
 * 11.1) and Today, Tasks and Routines in Assistant mode (Drawer.pages); the Inbox count is
 * in the top bar. [currentId] marks the open
 * conversation, [inSettings] the account row. In Chat mode, "Shared with
 * you" lists chats someone else owns and invites with Accept and Decline
 * (web features/chat/shared.tsx).
 */
@Composable
fun SidePanel(
    currentId: String?,
    inSettings: Boolean,
    mode: StartMode,
    onMode: (StartMode) -> Unit,
    onNew: () -> Unit,
    onOpen: (id: String, chat: Boolean) -> Unit,
    onSettings: () -> Unit,
    modifier: Modifier = Modifier,
    onSearch: () -> Unit = {},
    open: Boolean = true,
    inMeetings: Boolean = false,
    onMeetings: () -> Unit = {},
    inRoutines: Boolean = false,
    onRoutines: () -> Unit = {},
    inReview: Boolean = false,
    onReview: () -> Unit = {},
    inBugs: Boolean = false,
    onBugs: () -> Unit = {},
    inToday: Boolean = false,
    onToday: () -> Unit = {},
    inTasks: Boolean = false,
    onTasks: () -> Unit = {},
    inCanvas: Boolean = false,
    onCanvas: () -> Unit = {},
    inGoals: Boolean = false,
    onGoals: () -> Unit = {},
    onMoreModes: () -> Unit = {},
    onNewAt: (StartMode, GroupTarget) -> Unit = { _, _ -> },
    inAll: Boolean = false,
    onAll: () -> Unit = {},
    onUsage: () -> Unit = {},
    onDevices: () -> Unit = {},
    onLogs: () -> Unit = {},
    /** A Canvas file from the panel's list in Canvas; [canvasOn] marks the open one. */
    onCanvasFile: (CanvasFile) -> Unit = {},
    canvasOn: (CanvasFile) -> Boolean = { false },
    /** A tablet: folds the panel to its strip (web FoldButton). */
    onFold: (() -> Unit)? = null,
    onOpenSharedProject: (String) -> Unit = {},
) {
    val container = LocalAppContainer.current
    val hub = container.hub
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    val sessions by hub.sessions.collectAsStateWithLifecycle()
    val approvals by hub.approvals.collectAsStateWithLifecycle()
    val questions by hub.questions.collectAsStateWithLifecycle()
    val projects by hub.projects.collectAsStateWithLifecycle()
    val devices by hub.devices.collectAsStateWithLifecycle()
    val me by hub.me.collectAsStateWithLifecycle()
    val settings by container.settings.state.collectAsStateWithLifecycle()
    // Sort and group: Chat keeps its own choices apart from the rest (as on the iPad)
    val chatList = mode == StartMode.CHAT
    val by = (if (chatList) settings?.drawerGroupChat else settings?.drawerGroup) ?: if (chatList) GroupBy.TIME else GroupBy.PROJECT
    // the row is hidden in Assistant, so no sort or filter the owner cannot see applies there
    val sort = if (mode == StartMode.ASSISTANT) SortBy.ACTIVITY else (if (chatList) settings?.drawerSortChat else settings?.drawerSort) ?: SortBy.ACTIVITY
    val show = if (mode == StartMode.ASSISTANT) ShowFilter.ALL else (if (chatList) settings?.drawerShowChat else settings?.drawerShow) ?: ShowFilter.ALL
    val waitingIds = remember(approvals, questions) { (approvals.map { it.sessionId } + questions.map { it.sessionId }).toSet() }
    // a chat someone else owns lists under Shared with you, not with your own (web Sidebar.tsx)
    val sharedChats by hub.sharedChats.collectAsStateWithLifecycle()
    val invites by hub.chatInvites.collectAsStateWithLifecycle()
    // Next look: chat folders (owner only); a filed chat lists in its folder, not in the groups below
    val nextOn = LocalNext.current != null
    val allFolders by hub.chatFolders.collectAsStateWithLifecycle()
    val folders = if (nextOn) allFolders else emptyList()
    val filed = remember(folders) { NextLook.filed(folders) }
    var openFolders by rememberSaveable { mutableStateOf(setOf<String>()) }
    var folderMenu by remember { mutableStateOf<String?>(null) }
    var filing by remember { mutableStateOf<String?>(null) }
    var makingFolder by remember { mutableStateOf(false) }
    val own = remember(sessions, sharedChats, filed) { sharedChats.map { it.chatId }.toSet().let { ids -> if (ids.isEmpty() && filed.isEmpty()) sessions else sessions.filterNot { it.id in ids || it.id in filed } } }
    val shared = remember(sessions, sharedChats) { sharedChats.mapNotNull { card -> sessions.firstOrNull { it.id == card.chatId }?.let { card to it } } }
    // Next look: a row's topic icon (TopicIcons) reads its session
    val byId = remember(sessions) { sessions.associateBy { it.id } }
    val groups = remember(own, waitingIds, mode, by, sort, show, projects, devices) {
        Drawer.groups(own, mode, by, sort = sort, show = show, waiting = waitingIds, projects = projects, devices = devices)
    }
    // Delegated work: its own group in every mode
    val delegated = remember(own, waitingIds, devices, show) {
        Drawer.delegated(own, waitingIds, devices, show = show)
    }
    // Assistant mode: the hub makes its home thread on the first ask; an older hub answers null (404) and the list stays as it was
    val hasHome = remember(sessions) { Drawer.homeOf(sessions) != null }
    LaunchedEffect(mode, hasHome) {
        if (mode == StartMode.ASSISTANT && !hasHome) runCatching { hub.api { it.assistantHome() } }.getOrNull()?.let { hub.putSession(it) }
    }
    // folded groups as "mode:key" (Delegated work: "delegated", one for every mode), as the web and iPad
    // kept on this phone (SettingsStore), as the web keeps them
    val folded = settings?.panelFolded ?: emptySet()
    fun fold(k: String) {
        scope.launch { container.settings.setPanelFolded(if (k in folded) folded - k else folded + k) }
    }
    // long press on a conversation: its menu (Move to main list, Rename, Pin, Archive, Delete)
    var menuFor by remember { mutableStateOf<String?>(null) }
    var renaming by remember { mutableStateOf<String?>(null) }
    // Share on a project group (web ShareProjectButton): the owner's, as shared projects are
    val sharedProjects by hub.sharedProjects.collectAsStateWithLifecycle()
    var sharing by remember { mutableStateOf<Pair<String, String>?>(null) }
    var deleting by remember { mutableStateOf<Recent?>(null) }
    val context = LocalContext.current

    Column(modifier.fillMaxHeight().statusBarsPadding().navigationBarsPadding().imePadding()) {
        Column(Modifier.padding(horizontal = 8.dp, vertical = 8.dp)) {
            // the home thread is the one Assistant conversation: no New in Assistant mode then
            if (!(mode == StartMode.ASSISTANT && hasHome)) {
                PanelRow("New", selected = false, onClick = onNew, strong = true, leading = {
                    Icon(Glyphs.NewChat, contentDescription = null, tint = c.fg2, modifier = Modifier.size(20.dp))
                })
            }
            // the command palette (web CommandPalette.tsx), full screen as on a phone
            PanelRow("Search", selected = false, onClick = onSearch, strong = true, leading = {
                Icon(Icons.Outlined.Search, contentDescription = null, tint = c.fg2, modifier = Modifier.size(20.dp))
            })
            // Meetings while it is on (web Settings, Appearance, Modes); Today, Tasks and Routines in Assistant only (Settings has Tasks and Routines in every mode)
            Drawer.pages(mode, Start.modeOn(me?.preferences, "meetings") || inMeetings).forEach { p ->
                when (p) {
                    Drawer.Page.MEETINGS -> MeetingsRow(open, selected = inMeetings, onClick = onMeetings)
                    Drawer.Page.REVIEW -> PanelRow("Security desk", selected = inReview, strong = true, onClick = onReview)
                    Drawer.Page.BUGS -> PanelRow("Bug dashboard", selected = inBugs, strong = true, onClick = onBugs)
                    Drawer.Page.TODAY -> PanelRow("Today", selected = inToday, strong = true, onClick = onToday, leading = {
                        Icon(Icons.Outlined.WbSunny, contentDescription = null, tint = c.fg2, modifier = Modifier.size(20.dp))
                    })
                    Drawer.Page.TASKS -> PanelRow("Tasks", selected = inTasks, strong = true, onClick = onTasks, leading = {
                        Icon(Icons.Outlined.TaskAlt, contentDescription = null, tint = c.fg2, modifier = Modifier.size(20.dp))
                    })
                    Drawer.Page.GOALS -> PanelRow("Goals", selected = inGoals, strong = true, onClick = onGoals, leading = {
                        Icon(Icons.Outlined.Flag, contentDescription = null, tint = c.fg2, modifier = Modifier.size(20.dp))
                    })
                    Drawer.Page.ROUTINES -> PanelRow("Routines", selected = inRoutines, strong = true, onClick = onRoutines, leading = {
                        Icon(Icons.Outlined.Schedule, contentDescription = null, tint = c.fg2, modifier = Modifier.size(20.dp))
                    })
                }
            }
            // Canvas is in the switch but is a page, not a StartMode: sharing into the app offers only the modes that start a conversation.
            // Security and Canvas turned off in Settings (Modes) leave the switch, unless in use; More modes opens Settings
            Row(verticalAlignment = Alignment.CenterVertically) {
                // a tablet's panel (it has the fold button) shows the icon row, as the web sidebar; a phone's the tabs
                val tablet = onFold != null
                ModeSwitch(mode, onChange = onMode, modifier = (if (tablet) Modifier else Modifier.weight(1f)).padding(start = 4.dp, top = 12.dp), canvas = inCanvas, onCanvas = onCanvas, onMore = onMoreModes, compact = tablet)
                if (onFold != null) {
                    Spacer(Modifier.weight(1f))
                    IconButton(onClick = onFold, modifier = Modifier.padding(top = 12.dp)) {
                        Icon(Icons.AutoMirrored.Outlined.MenuOpen, contentDescription = "Fold the side panel", tint = c.fg2)
                    }
                }
            }
        }

        // Canvas lists its programs and workflows instead of conversations (web SideFiles)
        if (inCanvas) {
            CanvasPanelList(onCanvasFile, canvasOn, onAll = onCanvas, Modifier.weight(1f).fillMaxWidth().padding(horizontal = 8.dp))
        } else LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 8.dp)) {
            if (nextOn && mode != StartMode.ASSISTANT) nextFolders(
                folders, sessions, openFolders, currentId,
                onToggle = { id -> openFolders = if (id in openFolders) openFolders - id else openFolders + id },
                onNew = { makingFolder = true },
                onMenu = { folderMenu = it.id },
                onOpen = { s -> onOpen(s.id, s.isChat) },
                onChatMenu = { menuFor = it },
            )
            // hidden in Assistant, as on the iPad
            if (mode != StartMode.ASSISTANT) {
                item(key = "group-by") {
                    SortGroupRow(
                        by,
                        sort,
                        show,
                        onGroup = { next -> scope.launch { container.settings.setDrawerGroup(next, chatList) } },
                        onSort = { next -> scope.launch { container.settings.setDrawerSort(next, chatList) } },
                        onShow = { next -> scope.launch { container.settings.setDrawerShow(next, chatList) } },
                    )
                }
            }
            if (groups.isEmpty()) {
                item(key = "empty") {
                    Text(
                        when {
                            show != ShowFilter.ALL -> show.emptyWords
                            mode == StartMode.CHAT -> "No chats yet."
                            else -> "No sessions yet."
                        },
                        style = ConclaveType.meta,
                        color = c.fg3,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    )
                }
            }
            groups.forEach { g ->
                val foldKey = "${mode.wire}:${g.key}"
                val shut = foldKey in folded
                item(key = "h:" + g.key) {
                    val t = g.target
                    val pid = g.key.removePrefix("p:").takeIf { g.key.startsWith("p:") && me?.isOwner == true }
                    // Next look: dates and Pinned as small uppercase labels; a project or device keeps its name (web side.css nx-gh-date)
                    val label = nextOn && listOf("p:", "f:", "d:").none { g.key.startsWith(it) }
                    GroupHeading(g.title, open = !shut, onToggle = { fold(foldKey) }, label = label, onPlus = t?.let { { onNewAt(mode, it) } }, trailing = pid?.let { p -> {
                        val shared = SharedProjectWords.sharedFrom(p, sharedProjects) != null
                        TextButton(onClick = { sharing = p to g.title }, modifier = Modifier.padding(top = GroupHeadTop - 8.dp).semantics { contentDescription = if (shared) "${g.title} is shared with friends" else "Share ${g.title} with friends" }) {
                            Text(if (shared) "Shared" else "Share", style = ConclaveType.meta.copy(fontSize = 13.sp), color = c.fg3)
                        }
                    } })
                }
                if (!shut) items(g.items, key = { "s:" + g.key + ":" + it.id }) { r ->
                    PanelRow(
                        r.title,
                        selected = r.id == currentId,
                        onClick = { onOpen(r.id, r.chat) },
                        onLongClick = { menuFor = r.id },
                        unread = r.unread,
                        next = nextOn,
                        leading = if (nextOn) TopicIcons.of(byId[r.id])?.let { icon -> @Composable { Icon(icon, contentDescription = null, tint = c.fg3, modifier = Modifier.size(16.dp)) } } else null,
                        trailing = {
                            // an imported chat's source and original date (Imported.kt)
                            r.note?.let { Text(it, style = ConclaveType.meta.copy(fontSize = 12.sp), color = c.fg3, maxLines = 1) }
                            // the state as a word, as the web's StateText: running in signal, waiting in amber
                            Panel.stateWord(r.dot)?.let { w -> Text(w, style = ConclaveType.meta.copy(fontSize = 12.sp), color = if (r.dot == RecentDot.RUNNING) c.signal else c.warn, maxLines = 1) }
                        },
                    )
                }
            }
            if (delegated.isNotEmpty()) {
                val shown = "delegated" !in folded
                item(key = "h:delegated") {
                    GroupHeading(Delegated.WORDS, open = shown, onToggle = { fold("delegated") }, label = nextOn)
                }
                if (shown) {
                    items(delegated, key = { "d:" + it.id }) { r ->
                        DelegatedPanelRow(r, selected = r.id == currentId, onClick = { onOpen(r.id, false) }, onLongClick = { menuFor = r.id })
                    }
                }
            }
            // chats someone else owns, and invites to accept (SHARED-WITH-MEMBERS.md 6), in Chat mode as on the web
            if (mode == StartMode.CHAT && (shared.isNotEmpty() || invites.isNotEmpty())) {
                item(key = "h:shared") {
                    Text(
                        if (nextOn) SharedChatWords.HEADING.uppercase() else SharedChatWords.HEADING,
                        style = if (nextOn) NextLabelStyle else GroupHeadStyle,
                        color = if (nextOn) c.fg3 else c.fg,
                        modifier = Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = GroupHeadTop, bottom = 4.dp).semantics { heading() },
                    )
                }
                items(shared, key = { "sh:" + it.first.chatId }) { (card, s) ->
                    SharedRow(Panel.title(s), SharedChatWords.cardLine(card), selected = s.id == currentId, onClick = { onOpen(s.id, true) })
                }
                items(invites, key = { "inv:" + it.chatId }) { card ->
                    InviteRow(
                        card,
                        onAccept = {
                            scope.launch {
                                runCatching { hub.api { it.acceptChatInvite(card.chatId) } }
                                    .onSuccess {
                                        Toast.makeText(context, "Joined.", Toast.LENGTH_SHORT).show()
                                        hub.reloadSharedChats()
                                    }
                                    .onFailure { Toast.makeText(context, errorText(it), Toast.LENGTH_LONG).show() }
                            }
                        },
                        onDecline = {
                            scope.launch {
                                runCatching { hub.api { it.declineChatInvite(card.chatId) } }
                                    .onSuccess {
                                        Toast.makeText(context, "Declined.", Toast.LENGTH_SHORT).show()
                                        hub.chatInvites.value = hub.chatInvites.value.filterNot { it.chatId == card.chatId }
                                    }
                                    .onFailure { Toast.makeText(context, errorText(it), Toast.LENGTH_LONG).show() }
                            }
                        },
                    )
                }
            }
            // every conversation, with its own Group by, Sort by and Pinned only (web Sidebar.tsx)
            item(key = "all") {
                Text(
                    "All conversations",
                    style = ConclaveType.body,
                    color = if (inAll) c.fg else c.fg3,
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp).heightIn(min = 48.dp).clip(RoundedCornerShape(10.dp)).background(if (inAll) c.surface2 else Color.Transparent).clickable(onClick = onAll).padding(horizontal = 12.dp, vertical = 14.dp),
                )
            }
            item(key = "foot") { Spacer(Modifier.size(12.dp)) }
        }

        HorizontalDivider(thickness = 1.dp, color = c.rule)
        Box {
            var accountMenu by remember { mutableStateOf(false) }
            AccountRow(selected = inSettings, onClick = { accountMenu = true })
            AccountMenu(accountMenu, onDismiss = { accountMenu = false }, onSettings = onSettings, onUsage = onUsage, onDevices = onDevices, onLogs = onLogs)
        }
    }
    menuFor?.let { id ->
        sessions.firstOrNull { it.id == id }?.let { s ->
            RowMenu(
                s,
                scope,
                onDismiss = { menuFor = null },
                onRename = { renaming = s.id },
                onDelete = { deleting = Recent(s.id, Panel.title(s), s.isChat, RecentDot.NONE) },
                onError = { Toast.makeText(context, errorText(it), Toast.LENGTH_LONG).show() },
                onMoveToFolder = if (nextOn) { { filing = s.id } } else null,
            )
        }
    }
    // Next look's folder sheets; a refusal says so and the list stays as the hub has it
    val runFolders: (suspend (dev.conclave.client.ConclaveClient) -> List<dev.conclave.client.model.ChatFolder>?) -> Unit = { call ->
        scope.launch { runCatching { hub.folders(call) }.onFailure { Toast.makeText(context, errorText(it), Toast.LENGTH_LONG).show() } }
    }
    filing?.let { id -> MoveToFolderSheet(id, folders, runFolders, onDismiss = { filing = null }) }
    folderMenu?.let { id -> folders.firstOrNull { it.id == id }?.let { f -> FolderMenu(f, folders, runFolders, onDismiss = { folderMenu = null }) } }
    if (makingFolder) NameDialog("New folder", "", onDone = { name ->
        makingFolder = false
        if (name != null) runFolders { it.createChatFolder(name); it.chatFolders() }
    })
    renaming?.let { id ->
        sessions.firstOrNull { it.id == id }?.let { s ->
            RenameDialog(s, scope, onDone = { renaming = null }, onError = { Toast.makeText(context, errorText(it), Toast.LENGTH_LONG).show() })
        }
    }
    deleting?.let { r ->
        val what = if (r.chat) "chat" else "session"
        ConfirmDialog(
            title = "Delete $what?",
            text = "“${r.title}” and its messages are deleted on the hub.",
            confirmLabel = "Delete",
            destructive = true,
            onConfirm = {
                deleting = null
                scope.launch {
                    runCatching { hub.api { it.deleteSession(r.id) } }
                        .onSuccess {
                            hub.sessions.value = hub.sessions.value.filterNot { it.id == r.id }
                            if (r.id == currentId) onNew()
                        }
                        .onFailure { Toast.makeText(context, "Could not delete: ${it.message}", Toast.LENGTH_LONG).show() }
                }
            },
            onDismiss = { deleting = null },
        )
    }
    sharing?.let { (pid, name) ->
        ShareProjectSheet(onDismiss = { sharing = null }, onShared = onOpenSharedProject, localProjectId = pid, startName = name)
    }
}

/** A group heading (Today, a project, a device): semibold in full fg, so it stands out from the regular fg-2 rows (web Sidebar.tsx GroupHeading). Sentence case, never uppercase. */
private val GroupHeadStyle = ConclaveType.meta.copy(fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
/** The Next look's date, Pinned and Delegated headings: 11sp uppercase with tracking in fg3, a label rather than a row (web side.css). */
private val NextLabelStyle = ConclaveType.meta.copy(fontSize = 11.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.9.sp)
/** Space above a group heading, so it starts a section. */
private val GroupHeadTop = 20.dp

/**
 * A group's heading and its chevron: a tap folds the group (web Sidebar.tsx
 * GroupHeading). A project or folder group in Code and Security has "+"
 * ([onPlus]), a new session where its newest one works.
 */
@Composable
private fun GroupHeading(title: String, open: Boolean, onToggle: () -> Unit, label: Boolean = false, onPlus: (() -> Unit)? = null, trailing: (@Composable () -> Unit)? = null) {
    val c = Conclave.colors
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { FoldRow(title, open, onToggle, label) }
        // an owner's project group: Share or Shared (web ShareProjectButton)
        trailing?.invoke()
        if (onPlus != null) {
            IconButton(onClick = onPlus, modifier = Modifier.padding(top = GroupHeadTop - 8.dp).size(40.dp)) {
                Icon(Icons.Outlined.Add, contentDescription = "New session in $title", tint = c.fg3, modifier = Modifier.size(18.dp))
            }
        }
    }
}

@Composable
private fun FoldRow(title: String, open: Boolean, onToggle: () -> Unit, label: Boolean = false) {
    val c = Conclave.colors
    Row(
        Modifier
            .fillMaxWidth()
            .padding(top = GroupHeadTop - 8.dp)
            .heightIn(min = 40.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClickLabel = if (open) "Fold" else "Show", onClick = onToggle)
            .semantics {
                heading()
                stateDescription = if (open) "Shown" else "Folded"
            }
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(if (label) title.uppercase() else title, style = if (label) NextLabelStyle else GroupHeadStyle, color = if (label) c.fg3 else c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        Spacer(Modifier.width(4.dp))
        Icon(Icons.Outlined.KeyboardArrowDown, contentDescription = null, tint = c.fg3, modifier = Modifier.size(16.dp).rotate(if (open) 0f else -90f))
    }
}

/**
 * A row of Delegated work: the title and its dot, then a quiet second line
 * with who did it and where and the conversation it came from ("Code on
 * MadX Arch, from Capstone chat"), as on the web. 56dp to touch; the open
 * one on a fill.
 */
@Composable
private fun DelegatedPanelRow(r: DelegatedRow, selected: Boolean, onClick: () -> Unit, onLongClick: () -> Unit) {
    val c = Conclave.colors
    Column(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) c.surface2 else Color.Transparent)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick, onLongClickLabel = "Actions")
            .semantics { this.selected = selected }
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalArrangement = Arrangement.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(r.title, style = ConclaveType.body, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            if (r.dot != RecentDot.NONE) {
                Spacer(Modifier.width(8.dp))
                Dot(r.dot)
            }
        }
        Text(
            if (r.from != null) "${r.who}, ${r.from}" else r.who,
            style = ConclaveType.meta,
            color = c.fg3,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * A conversation's menu on a long press (web Sidebar.tsx useRowActions):
 * delegated work offers Move to main list first and no Pin; then Rename,
 * Pin or Unpin, Archive, and Delete after a confirm. [scope] is the panel's:
 * the change goes on after the menu closes.
 */
@Composable
private fun RowMenu(s: Session, scope: CoroutineScope, onDismiss: () -> Unit, onRename: () -> Unit, onDelete: () -> Unit, onError: (Throwable) -> Unit, onMoveToFolder: (() -> Unit)? = null) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    val delegated = Delegated.isDelegated(s)
    fun patch(p: SessionPatch) = scope.change(hub, onError) { it.updateSession(s.id, p) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.bgRaise) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 12.dp)) {
            Text(Panel.title(s), style = ConclaveType.title, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp).semantics { heading() })
            if (delegated) MenuChoice(Delegated.MOVE, false) {
                onDismiss()
                scope.change(hub, onError) { it.moveToMainList(s.id) }
            }
            MenuChoice("Rename", false) {
                onDismiss()
                onRename()
            }
            if (onMoveToFolder != null) MenuChoice("Move to folder", false) {
                onDismiss()
                onMoveToFolder()
            }
            if (!delegated) MenuChoice(if (s.pinned) "Unpin" else "Pin", false) {
                onDismiss()
                patch(SessionPatch(pinned = !s.pinned))
            }
            MenuChoice("Archive", false) {
                onDismiss()
                patch(SessionPatch(archived = true))
            }
            HorizontalDivider(thickness = 1.dp, color = c.rule)
            DropdownMenuItem(text = { Text("Delete", color = c.fault) }, onClick = {
                onDismiss()
                onDelete()
            })
        }
    }
}

/**
 * A row's change on the hub, launched in the panel's scope so closing the
 * menu or dialog does not cancel it; cancellation is not an error.
 */
private fun CoroutineScope.change(hub: HubRepository, onError: (Throwable) -> Unit, call: suspend (ConclaveClient) -> Session) = launch {
    try {
        hub.putSession(hub.api(call))
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        onError(e)
    }
}

/** Rename: the title in a field, saved on the hub when it changed; [scope] is the panel's. */
@Composable
private fun RenameDialog(s: Session, scope: CoroutineScope, onDone: () -> Unit, onError: (Throwable) -> Unit) {
    val hub = LocalAppContainer.current.hub
    var text by remember(s.id) { mutableStateOf(s.title) }
    AlertDialog(
        onDismissRequest = onDone,
        title = { Text("Rename") },
        text = { OutlinedTextField(value = text, onValueChange = { text = it }, singleLine = true) },
        confirmButton = {
            TextButton(enabled = text.isNotBlank(), onClick = {
                val t = text.trim()
                if (t != s.title) scope.change(hub, onError) { it.updateSession(s.id, SessionPatch(title = t)) }
                onDone()
            }) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDone) { Text("Cancel") } },
    )
}

/** A chat someone else owns: its title, then "Maya's chat, Participant" (web SharedChatsGroup). 56dp to touch. */
@Composable
private fun SharedRow(title: String, line: String, selected: Boolean, onClick: () -> Unit) {
    val c = Conclave.colors
    Column(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) c.surface2 else Color.Transparent)
            .clickable(onClick = onClick)
            .semantics { this.selected = selected }
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalArrangement = Arrangement.Center,
    ) {
        Text(title, style = ConclaveType.body, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(line, style = ConclaveType.meta, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** An invite: the title and who invited you, with Accept and Decline under them, so a long title never squeezes them. */
@Composable
private fun InviteRow(card: ChatInviteCard, onAccept: () -> Unit, onDecline: () -> Unit) {
    val c = Conclave.colors
    Column(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 6.dp)) {
        Text(card.title, style = ConclaveType.body, color = c.fg2, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(SharedChatWords.inviteLine(card), style = ConclaveType.meta, color = c.fg3)
        Row(Modifier.offset(x = (-12).dp)) {
            TextButton(onClick = onAccept) { Text("Accept", style = ConclaveType.button.copy(fontWeight = FontWeight.SemiBold), color = c.fg) }
            TextButton(onClick = onDecline) { Text("Decline", style = ConclaveType.button, color = c.fg2) }
        }
    }
}

/**
 * "Sort and group" (the iPad's groupByRow): Group by, Sort by and Show in
 * one menu. The right side says what is in force ("Time, newest"); a filter
 * other than All takes its place in signal.
 */
@Composable
private fun SortGroupRow(
    by: GroupBy,
    sort: SortBy,
    show: ShowFilter,
    onGroup: (GroupBy) -> Unit,
    onSort: (SortBy) -> Unit,
    onShow: (ShowFilter) -> Unit,
) {
    val c = Conclave.colors
    var open by remember { mutableStateOf(false) }
    val filtered = show != ShowFilter.ALL
    val words = "Sort and group, by ${by.label}, ${sort.label}" + (if (filtered) ", showing ${show.label}" else "")
    Box(Modifier.padding(top = 8.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 40.dp)
                .clip(RoundedCornerShape(10.dp))
                .clickable(onClickLabel = "Sort and group") { open = true }
                .semantics { contentDescription = words }
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Outlined.SwapVert, contentDescription = null, tint = c.fg3, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(6.dp))
            Text("Sort and group", style = ConclaveType.meta.copy(fontWeight = FontWeight.Medium), color = c.fg3, maxLines = 1)
            Spacer(Modifier.weight(1f))
            if (filtered) {
                Text(show.label, style = ConclaveType.meta.copy(fontWeight = FontWeight.Medium), color = c.signal, maxLines = 1, overflow = TextOverflow.Ellipsis)
            } else {
                Text("${by.label}, ${sort.short}", style = ConclaveType.meta, color = c.fg4, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Icon(Icons.Outlined.KeyboardArrowDown, contentDescription = null, tint = c.fg4, modifier = Modifier.size(16.dp))
        }
    }
    // a sheet, as the phone's other choices are (ConversationSheet, SwitchSheet)
    if (open) {
        ModalBottomSheet(onDismissRequest = { open = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.bgRaise) {
            Column(Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(bottom = 12.dp)) {
                Text("Sort and group", style = ConclaveType.title, color = c.fg, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp).semantics { heading() })
                MenuHead("Group by")
                GroupBy.entries.forEach { g ->
                    MenuChoice(g.label, g == by) {
                        open = false
                        onGroup(g)
                    }
                }
                HorizontalDivider(thickness = 1.dp, color = c.rule)
                MenuHead("Sort by")
                SortBy.entries.forEach { s ->
                    MenuChoice(s.label, s == sort) {
                        open = false
                        onSort(s)
                    }
                }
                HorizontalDivider(thickness = 1.dp, color = c.rule)
                MenuHead("Show")
                ShowFilter.entries.forEach { f ->
                    MenuChoice(f.label, f == show) {
                        open = false
                        onShow(f)
                    }
                }
            }
        }
    }
}

/** A section's name in the Sort and group menu. */
@Composable
private fun MenuHead(text: String) {
    Text(
        text,
        style = ConclaveType.meta,
        color = Conclave.colors.fg3,
        modifier = Modifier.padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 4.dp).semantics { heading() },
    )
}

/** One choice in the Sort and group menu, checked when it is in force. */
@Composable
private fun MenuChoice(label: String, on: Boolean, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(label) },
        trailingIcon = { if (on) Icon(Icons.Filled.Check, contentDescription = "Selected", modifier = Modifier.size(18.dp)) },
        onClick = onClick,
    )
}

/**
 * Meetings, with "Live" in fault red while one listens, else the countdown
 * to the next one within a day. The list is read while the panel is open
 * and again when a meeting changes; a hub without meetings shows the row bare.
 */
@Composable
private fun MeetingsRow(open: Boolean, selected: Boolean, onClick: () -> Unit) {
    val c = Conclave.colors
    val meta = rememberMeetingMeta(open)
    PanelRow("Meetings", selected = selected, onClick = onClick, strong = true, leading = {
        Icon(Icons.Outlined.Event, contentDescription = null, tint = c.fg2, modifier = Modifier.size(20.dp))
    }, trailing = if (meta == null) null else {
        { Text(meta, style = ConclaveType.metaNum, color = if (meta == "Live") c.fault else c.fg3, maxLines = 1) }
    })
}

/** Meetings' hint while [open]: "Live" while one listens, else the countdown to the next within a day (Meetings.panelMeta). */
@Composable
internal fun rememberMeetingMeta(open: Boolean): String? {
    val hub = LocalAppContainer.current.hub
    var list by remember { mutableStateOf<List<Meeting>>(emptyList()) }
    LaunchedEffect(open) {
        if (!open) return@LaunchedEffect
        list = runCatching { hub.api { it.meetings(view = "all", limit = 50) } }.getOrElse { list }
        hub.events.collect { e ->
            if (e is EngineEvent.MeetingUpdated) list = list.filterNot { it.id == e.meeting.id } + e.meeting
        }
    }
    val now by rememberNow(60_000)
    return remember(list, now) { Meetings.panelMeta(list, now) }
}

/** One row of the panel: 48dp to touch, the open conversation on a quiet fill. */
@Composable
private fun PanelRow(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    strong: Boolean = false,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
    onLongClick: (() -> Unit)? = null,
    unread: Boolean = false,
    /** Next look: a read row in fg2 at regular weight, an unread one in fg, semibold, with a dot. */
    next: Boolean = false,
) {
    val c = Conclave.colors
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) c.surface2 else Color.Transparent)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick, onLongClickLabel = onLongClick?.let { "Actions" })
            .semantics { this.selected = selected }
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (leading != null) {
            leading()
            Spacer(Modifier.width(12.dp))
        }
        Text(
            label,
            style = if (strong) ConclaveType.rowTitle.copy(fontSize = 16.sp) else if (unread) ConclaveType.body.copy(fontWeight = FontWeight.SemiBold) else ConclaveType.body,
            color = if (next && !unread && !selected) c.fg2 else c.fg,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (next && unread) {
            Spacer(Modifier.width(8.dp))
            Box(Modifier.size(6.dp).background(c.signal, CircleShape))
        }
        if (trailing != null) {
            Spacer(Modifier.width(8.dp))
            trailing()
        }
    }
}

/**
 * A conversation's dot: a small violet one that breathes while it runs, the
 * accent while it waits on you. Still when animations are off.
 */
@Composable
fun Dot(dot: RecentDot, modifier: Modifier = Modifier) {
    val c = Conclave.colors
    when (dot) {
        RecentDot.NONE -> Unit
        RecentDot.WAITING -> Box(modifier.size(7.dp).background(c.warn, CircleShape).semantics { contentDescription = "Waiting for you" })
        RecentDot.RUNNING -> {
            val still = modifier.size(7.dp).background(c.signal, CircleShape).semantics { contentDescription = "Running" }
            if (reducedMotion()) {
                Box(still)
            } else {
                val pulse = rememberInfiniteTransition(label = "dot")
                val alpha = pulse.animateFloat(0.35f, 1f, infiniteRepeatable(tween(900, easing = Motion.Ease), RepeatMode.Reverse), label = "dot-alpha")
                // read in the layer, so the breathing never recomposes the panel
                Box(Modifier.graphicsLayer { this.alpha = alpha.value }.then(still))
            }
        }
    }
}

/**
 * The account row at the foot: the avatar with the owner's first letter, the
 * name, and the hub with its state ("homelab · online"). A tap opens
 * the account menu (AccountMenu). A small dot on the avatar when the app's update waits and was
 * not skipped (client UpdatePrompt).
 */
@Composable
private fun AccountRow(selected: Boolean, onClick: () -> Unit) {
    val container = LocalAppContainer.current
    val hub = container.hub
    val c = Conclave.colors
    val owner by hub.ownerName.collectAsStateWithLifecycle()
    val connection by hub.connection.collectAsStateWithLifecycle()
    val problem by hub.problem.collectAsStateWithLifecycle()
    val update by container.updates.state.collectAsStateWithLifecycle()
    val settings by container.settings.state.collectAsStateWithLifecycle()
    val account = Drawer.account(owner, hubName(), connection, noNetwork = problem == HubProblem.NoNetwork)
    val dot = UpdatePrompt.showDot(update.waiting, settings?.updateSkipped)
    val state = when (connection) {
        ConnectionState.OPEN -> c.ok
        ConnectionState.CONNECTING -> c.fg3
        ConnectionState.CLOSED -> c.fault
    }
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 8.dp, vertical = 8.dp)
            .heightIn(min = 56.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) c.surface2 else Color.Transparent)
            .clickable(onClickLabel = "Account", onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box {
            Box(Modifier.size(36.dp).background(c.surface2, CircleShape), contentAlignment = Alignment.Center) {
                Text(account.initial, style = ConclaveType.rowTitle, color = c.fg)
            }
            if (dot) {
                Box(
                    Modifier
                        .align(Alignment.TopEnd)
                        .offset(x = 2.dp, y = (-2).dp)
                        .size(11.dp)
                        .border(2.dp, c.bg, CircleShape)
                        .padding(2.dp)
                        .background(c.signal, CircleShape)
                        .semantics { contentDescription = "Update available" },
                )
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(account.name, style = ConclaveType.rowTitle, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(7.dp).background(state, CircleShape))
                Spacer(Modifier.width(6.dp))
                Text(account.line, style = ConclaveType.meta, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
