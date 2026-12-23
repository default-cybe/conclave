package dev.conclave.app.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Button
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import dev.conclave.app.ConclaveApp
import dev.conclave.app.data.AuthState
import dev.conclave.app.data.HubProblem
import dev.conclave.app.data.SharePayload
import dev.conclave.app.ui.agents.AgentDetailScreen
import dev.conclave.app.ui.agents.AgentsScreen
import dev.conclave.app.ui.approvals.InboxScreen
import dev.conclave.app.ui.chat.ChatScreen
import dev.conclave.app.ui.common.InboxBadge
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.LocalInbox
import dev.conclave.app.ui.common.LocalNetwork
import dev.conclave.app.ui.common.LocalNewChat
import dev.conclave.app.ui.common.LocalNewWords
import dev.conclave.app.ui.common.LocalOpenPanel
import dev.conclave.app.ui.common.Mark
import dev.conclave.app.ui.common.rememberInboxCount
import dev.conclave.app.ui.common.rememberLocalNetworkAsk
import dev.conclave.app.ui.conversation.ChatStartScreen
import dev.conclave.app.ui.conversation.ChatStarts
import dev.conclave.app.ui.conversation.ChatThreadScreen
import dev.conclave.app.ui.conversation.LocalOpenSession
import dev.conclave.app.ui.conversation.StartModes
import dev.conclave.app.ui.devices.DevicesScreen
import dev.conclave.app.ui.friends.FriendScreen
import dev.conclave.app.ui.friends.FriendsScreen
import dev.conclave.app.ui.friends.ShareScreen
import dev.conclave.app.ui.friends.SharedProjectScreen
import dev.conclave.app.ui.friends.SharedProjectsScreen
import dev.conclave.app.ui.friends.SharesScreen
import dev.conclave.app.ui.home.HomeScreen
import dev.conclave.app.ui.home.assistantHome
import dev.conclave.app.ui.theme.LocalNext
import dev.conclave.app.ui.map.MapScreen
import dev.conclave.app.ui.meetings.MeetingDetailScreen
import dev.conclave.app.ui.meetings.MeetingFormScreen
import dev.conclave.app.ui.meetings.MeetingsScreen
import dev.conclave.app.ui.memory.ImportScreen
import dev.conclave.app.ui.search.SearchScreen
import dev.conclave.app.ui.memory.MemoryMapScreen
import dev.conclave.app.ui.memory.MemoryScreen
import dev.conclave.app.ui.motion.Launch
import dev.conclave.app.ui.motion.LaunchSplash
import dev.conclave.app.ui.motion.Motion
import dev.conclave.app.ui.motion.ProvideReducedMotion
import dev.conclave.app.ui.motion.RopeSplash
import dev.conclave.client.motion.RopeMoment
import dev.conclave.app.ui.pairing.FingerprintDialog
import dev.conclave.app.ui.pairing.IdentityScreen
import dev.conclave.app.ui.pairing.PairingScreen
import dev.conclave.app.ui.panel.FoldedPanel
import dev.conclave.app.ui.panel.SidePanel
import dev.conclave.app.ui.settings.LogsScreen
import dev.conclave.app.ui.routines.RoutinesScreen
import dev.conclave.app.ui.sessions.SessionsScreen
import dev.conclave.app.ui.sessions.ShareTargetScreen
import dev.conclave.app.ui.settings.ReflectScreen
import dev.conclave.app.ui.settings.RemoteScreen
import dev.conclave.app.ui.settings.SettingsPage
import dev.conclave.app.ui.settings.SettingsScreen
import dev.conclave.app.ui.tasks.TasksScreen
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.usage.UsageScreen
import dev.conclave.app.ui.workflows.LocalOpenWorkflowRun
import dev.conclave.app.ui.workflows.WorkflowLibraryScreen
import dev.conclave.app.ui.workflows.WorkflowRunScreen
import dev.conclave.app.ui.workflows.WorkflowRunsScreen
import dev.conclave.app.update.StartupUpdate
import dev.conclave.app.ui.canvas.CanvasListScreen
import dev.conclave.app.ui.canvas.CanvasScreen
import dev.conclave.client.logic.CanvasFile
import dev.conclave.client.logic.DeepLink
import dev.conclave.client.logic.Drawer
import dev.conclave.client.logic.HubAddress
import dev.conclave.client.logic.Start
import dev.conclave.client.logic.StartMode
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

object Routes {
    /** Home: a new chat, or with Code a task for an agent on a device (MOBILE-V2 3). */
    const val HOME = "home"

    /** One chat, or a chat on its way from Home (a ChatStarts key). */
    const val CHAT = "chat/{id}"

    /** The chats, newest first; with ?archived=true the archive. */
    const val CHATS = "chats?archived={archived}"

    /** Agent sessions on the devices, newest first; with ?archived=true the archive. */
    const val CODE = "code?archived={archived}"

    /** One agent session. */
    const val SESSION = "session/{id}"

    /** Approvals and questions, then what finished earlier. */
    const val INBOX = "inbox"

    // the pages Settings opens (the side panel lists only the conversations), and Settings
    const val TASKS = "tasks"

    /** All conversations: chats and sessions together, with List options (web /sessions). */
    const val ALL = "all"
    /** Settings > Logs, the owner's: the account menu's Report a problem. */
    const val LOGS = "logs"
    const val GOALS = "goals"
    const val SPLIT = "sessions/split"
    const val USAGE = "usage"
    const val AGENTS = "agents"
    const val AGENT = "agent/{name}"
    const val ROUTINES = "routines"
    /** Routines with one suggestion's Add sheet open (Discover's routine handoff, web /routines?suggest=). */
    const val ROUTINES_SUGGEST = "routines/suggest/{id}"
    const val EXTENSIONS = "extensions"
    const val EXTENSIONS_TAB = "extensions/{tab}"
    const val MEMORY = "memory"
    const val REFLECT = "reflect"
    const val DEVICES = "devices"
    const val SETTINGS = "settings"
    const val REMOTE = "remote"
    const val PROVIDERS = "providers"
    const val SUBSCRIPTIONS = "subscriptions"
    const val MEETING_SETTINGS = "settings-meetings"
    const val ACCOUNTS = "accounts"
    const val LIMIT_FALLBACK = "limit-fallback"
    const val REFUSAL_FALLBACK = "refusal-fallback"
    const val GATEWAY = "gateway"
    const val SECRETS = "secrets"
    const val CONNECTED_APPS = "connected-apps"

    /** One device's files, read only (web /devices/:id/files). */
    const val DEVICE_FILES = "device-files/{device}"
    fun deviceFiles(device: String) = "device-files/${android.net.Uri.encode(device)}"

    /** Settings, Backup and restore and Audit log (owner). */
    const val BACKUP = "backup"
    const val AUDIT = "audit"

    /** Settings, Workflows and subagents (owner). */
    const val WORKFLOW_SETTINGS = "workflow-settings"

    /** Settings, Defaults; with ?memory=true only its memory rows (the Memory page's Settings). */
    const val DEFAULTS = "defaults?memory={memory}"
    fun defaults(memory: Boolean = false) = if (memory) "defaults?memory=true" else "defaults"

    /** Workflow runs, newest first; with ?session= only that session's runs. */
    const val WORKFLOW_RUNS = "workflow-runs?session={session}"

    /** The workflow library and its launch form; with ?run= that workflow's form open (Search, Run a workflow). */
    const val WORKFLOW_LIBRARY = "workflow-library?run={run}"
    fun workflowLibrary(run: String? = null) = if (run == null) "workflow-library" else "workflow-library?run=${android.net.Uri.encode(run)}"

    /** One workflow run: phases, agents, the result. */
    const val WORKFLOW_RUN = "workflow-run/{id}"

    /** Memory, Import past chats; with ?device= that computer picked (an import offer's Import). */
    const val IMPORT = "memory/import?device={device}"
    fun importChats(device: String? = null) = if (device == null) "memory/import" else "memory/import?device=${android.net.Uri.encode(device)}"

    /** Settings, People (the owner's) and Your account (everyone's). */
    const val PEOPLE = "people"
    const val ACCOUNT = "account"

    /** Memory, Map: all memory as one picture (Tree, Rings, 3D), as the web's /memory/map. */
    const val MEMORY_MAP = "memory/map?view={view}&item={item}"

    /** Scan a new code while paired (a new tunnel address, or pair again). */
    const val PAIR = "pair"

    /** The day plan, today's calendar and the proposals waiting (docs/DESIGN.md, Calendar and mail). */
    const val TODAY = "today"
    const val REVIEW = "review"
    const val REVIEW_NEW = "review/new"
    const val BUGS = "bugs"
    const val REVIEW_PROJECT = "review/project/{id}"

    /** The Map: every device, project and agent as one picture (docs/DESIGN.md 29). */
    const val MAP = "map"

    /** Friends; with ?link= a friend's invite that opened the app, ready to use. */
    const val FRIENDS = "friends?link={link}"

    /** One friend: notes and shares both ways. */
    const val FRIEND = "friend/{id}"

    /** Shares both ways, under Friends. */
    const val SHARES = "shares"

    /** One share from a friend. */
    const val SHARE = "share/{id}"

    /** Projects shared with friends, and one of them (web /projects). */
    const val SHARED_PROJECTS = "projects"
    const val SHARED_PROJECT = "projects/{id}"

    /** Meetings (docs/design/MEETING-MODE.md 11.2), one meeting, and the form: new, start now, or edit one. */
    const val MEETINGS = "meetings"
    const val MEETING = "meeting/{id}"
    const val MEETING_FORM = "meeting-form?edit={edit}&now={now}"

    /** Canvas (docs/design/CANVAS-MODE.md), read only: the files, then one program or workflow (or one run of it) as block cards. */
    const val CANVAS = "canvas"
    const val CANVAS_PROGRAM = "canvas/program/{name}?device={device}&cwd={cwd}&session={session}"
    const val CANVAS_WORKFLOW = "canvas/workflow/{id}?run={run}&library={library}"

    fun chat(id: String) = "chat/${android.net.Uri.encode(id)}"
    fun session(id: String) = "session/${android.net.Uri.encode(id)}"
    fun chats(archived: Boolean = false) = if (archived) "chats?archived=true" else "chats"
    fun code(archived: Boolean = false) = if (archived) "code?archived=true" else "code"
    fun agent(name: String) = "agent/${android.net.Uri.encode(name)}"
    fun workflowRuns(sessionId: String? = null) = if (sessionId == null) "workflow-runs" else "workflow-runs?session=${android.net.Uri.encode(sessionId)}"
    fun workflowRun(id: String) = "workflow-run/${android.net.Uri.encode(id)}"
    fun friends(link: String? = null) = if (link == null) "friends" else "friends?link=${android.net.Uri.encode(link)}"
    fun reviewProject(id: String) = "review/project/${android.net.Uri.encode(id)}"
    fun friend(id: String) = "friend/${android.net.Uri.encode(id)}"
    fun share(id: String) = "share/${android.net.Uri.encode(id)}"
    fun sharedProject(id: String) = "projects/${android.net.Uri.encode(id)}"
    fun meeting(id: String) = "meeting/${android.net.Uri.encode(id)}"
    fun meetingForm(edit: String? = null, now: Boolean = false) = "meeting-form?edit=${android.net.Uri.encode(edit.orEmpty())}&now=$now"
    fun canvasFile(f: CanvasFile): String = when (f) {
        is CanvasFile.Program -> "canvas/program/${android.net.Uri.encode(f.name)}?device=${android.net.Uri.encode(f.device)}&cwd=${android.net.Uri.encode(f.cwd)}&session=${android.net.Uri.encode(f.sessionId)}"
        is CanvasFile.Workflow -> "canvas/workflow/${android.net.Uri.encode(f.id)}?run=${android.net.Uri.encode(f.runId.orEmpty())}&library=${f.group == CanvasFile.Group.LIBRARY}"
    }
    fun routinesSuggest(id: String) = "routines/suggest/${android.net.Uri.encode(id)}"
    fun extensions(tab: String?) = if (tab == null) EXTENSIONS else "extensions/${android.net.Uri.encode(tab)}"
    fun memoryMap(view: String? = null, item: String? = null) =
        "memory/map?view=${android.net.Uri.encode(view.orEmpty())}&item=${android.net.Uri.encode(item.orEmpty())}"

    /** Where Search's page keys go (client Palette.PAGES, plus pair, import and workflow-library). */
    fun ofPage(key: String): String? = when (key) {
        "inbox" -> INBOX
        "today" -> TODAY
        "review" -> REVIEW
        "bugs" -> BUGS
        "chats" -> chats()
        "sessions" -> code()
        "tasks" -> TASKS
        "workflows" -> workflowRuns()
        "workflow-library" -> workflowLibrary()
        "agents" -> AGENTS
        "routines" -> ROUTINES
        "extensions" -> EXTENSIONS
        "memory" -> MEMORY
        "import" -> importChats()
        "map" -> MAP
        "canvas" -> CANVAS
        "meetings" -> MEETINGS
        "friends" -> friends()
        "shares" -> SHARES
        "projects" -> SHARED_PROJECTS
        "usage" -> USAGE
        "devices" -> DEVICES
        "pair" -> PAIR
        "settings" -> SETTINGS
        "providers" -> PROVIDERS
        "subscriptions" -> SUBSCRIPTIONS
        "remote" -> REMOTE
        "reflect" -> REFLECT
        else -> null
    }
}

/**
 * A page from Settings: the Inbox and the lists on top of Home ([top]), as
 * the side panel's places were; the rest over Settings ([push]), so Back
 * goes to it.
 */
private fun openPage(page: SettingsPage, top: (String) -> Unit, push: (String) -> Unit) = when (page) {
    SettingsPage.INBOX -> top(Routes.INBOX)
    SettingsPage.CHATS -> top(Routes.chats())
    SettingsPage.SESSIONS -> top(Routes.code())
    SettingsPage.ALL -> top(Routes.ALL)
    SettingsPage.TASKS -> push(Routes.TASKS)
    SettingsPage.ROUTINES -> push(Routes.ROUTINES)
    SettingsPage.EXTENSIONS -> push(Routes.EXTENSIONS)
    SettingsPage.WORKFLOWS -> push(Routes.workflowRuns())
    SettingsPage.AGENTS -> push(Routes.AGENTS)
    SettingsPage.MEMORY -> push(Routes.MEMORY)
    SettingsPage.REFLECT -> push(Routes.REFLECT)
    SettingsPage.IMPORT -> push(Routes.importChats())
    SettingsPage.USAGE -> push(Routes.USAGE)
    SettingsPage.DEVICES -> push(Routes.DEVICES)
    SettingsPage.MAP -> push(Routes.MAP)
    SettingsPage.GOALS -> push(Routes.GOALS)
    SettingsPage.SPLIT -> push(Routes.SPLIT)
}

@Composable
fun AppRoot() {
    val container = LocalAppContainer.current
    val context = LocalContext.current
    val auth by container.hub.auth.collectAsStateWithLifecycle()
    // the launch, once per cold start, after the system splash; the long one with the name before the first pairing
    var launch by remember { mutableStateOf(Launch.take()) }
    val long = remember(auth is AuthState.Unpaired) { auth is AuthState.Unpaired && !Launch.longSeen(context) }
    // paired just now: the knot plays success before the app
    var paired by remember { mutableStateOf(false) }
    var was by remember { mutableStateOf<AuthState?>(null) }
    LaunchedEffect(auth) {
        if (was is AuthState.Unpaired && auth is AuthState.Paired) paired = true
        was = auth
    }
    Box(Modifier.fillMaxSize()) {
        when (val a = auth) {
            AuthState.Loading -> Unit
            AuthState.Unpaired -> PairingScreen()
            // another account: its screens, back stack and remembered data start fresh, nothing of the last one stays
            is AuthState.Paired -> key(a.account) { MainScaffold() }
        }
        if (launch && auth !is AuthState.Loading) {
            LaunchSplash(long = long, ready = true, onPlayed = { if (long) Launch.markLongSeen(context) }, onGone = { launch = false })
        }
        if (paired) RopeSplash(RopeMoment.SUCCESS, onGone = { paired = false })
        // the app's own update, once per start when it asks (update/UpdateDialog.kt): after the splash, never over pairing
        if (!launch && !paired && auth is AuthState.Paired) StartupUpdate()
    }
}

@Composable
private fun MainScaffold() {
    val container = LocalAppContainer.current
    val hub = container.hub
    val nav = rememberNavController()
    val backStack by nav.currentBackStackEntryAsState()
    val route = backStack?.destination?.route
    val pendingLink by hub.pendingLink.collectAsStateWithLifecycle()
    val share by hub.pendingShare.collectAsStateWithLifecycle()
    val problem by hub.problem.collectAsStateWithLifecycle()
    val newSignIn by hub.newSignIn.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val c = Conclave.colors

    // Ask for notification permission once after pairing (Android 13+).
    val settings by container.settings.state.collectAsStateWithLifecycle()
    // granted: the background connection can start now
    val notifLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        scope.launch { (context.applicationContext as ConclaveApp).syncBackground() }
    }
    LaunchedEffect(settings?.askedNotificationPermission) {
        val s = settings ?: return@LaunchedEffect
        if (!s.askedNotificationPermission && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            container.settings.setAskedNotificationPermission()
            notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    // Android 17: a hub on the home network needs Nearby devices. Pairing asks first; this covers
    // a phone that paired before the update. Allowed: connect again now instead of after the backoff.
    val localNetwork = rememberLocalNetworkAsk()
    LaunchedEffect(Unit) {
        val a = hub.currentUrl?.let { HubAddress.parse(it) }
        if (LocalNetwork.needed(a) && LocalNetwork.missing(context)) {
            localNetwork(a, { hub.problem.value = HubProblem.Refused(LocalNetwork.DENIED) }) { hub.retry() }
        }
    }

    // Chat, Assistant or Code is remembered on this phone (docs/DESIGN.md 40): put back once, then kept as it changes
    val mode by StartModes.mode.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) {
        StartModes.restore(StartMode.from(container.settings.current().startMode))
        StartModes.mode.collect { container.settings.setStartMode(it.wire) }
    }

    // a new conversation from anywhere: Home, in the mode asked for
    val startNew: (StartMode) -> Unit = { m ->
        StartModes.set(m)
        navigateTop(nav, Routes.HOME)
    }

    val drawer = rememberDrawerState(DrawerValue.Closed)

    // Deep links, shortcuts and share intents.
    LaunchedEffect(pendingLink) {
        val link = pendingLink ?: return@LaunchedEffect
        // NavHost sets its graph during layout; wait one frame before navigating.
        withFrameNanos { }
        // a link (a notification, a shortcut) opens its screen in front, not behind a side panel left open
        drawer.snapTo(DrawerValue.Closed)
        when (link) {
            is DeepLink.Session -> {
                // a session link that names a chat opens it as a chat
                val chat = hub.sessions.value.firstOrNull { it.id == link.id }?.isChat == true
                nav.navigate(if (chat) Routes.chat(link.id) else Routes.session(link.id)) { launchSingleTop = true }
                hub.pendingLink.value = null
            }
            is DeepLink.Chat -> {
                nav.navigate(Routes.chat(link.id)) { launchSingleTop = true }
                hub.pendingLink.value = null
            }
            DeepLink.Approvals -> {
                navigateTop(nav, Routes.INBOX)
                hub.pendingLink.value = null
            }
            is DeepLink.WorkflowRun -> {
                nav.navigate(Routes.workflowRun(link.id)) { launchSingleTop = true }
                hub.pendingLink.value = null
            }
            DeepLink.NewChat -> {
                // Home set to Chat (a shared file asks where it goes first: ShareTargetScreen below)
                startNew(StartMode.CHAT)
                hub.pendingLink.value = null
            }
            // paired already: the pair screen shows the code's address and pairs only when you tap Pair
            is DeepLink.Pair -> if (route != Routes.PAIR) nav.navigate(Routes.PAIR) { launchSingleTop = true }
            // a friend's invite: Friends shows it in Use a friend's link, sent only when you tap Send request
            is DeepLink.FriendInvite -> {
                nav.navigate(Routes.friends(link.link)) { launchSingleTop = true }
                hub.pendingLink.value = null
            }
            is DeepLink.Friends -> {
                val id = link.id
                if (id == null) navigateTop(nav, Routes.friends()) else nav.navigate(Routes.friend(id)) { launchSingleTop = true }
                hub.pendingLink.value = null
            }
            is DeepLink.Shares -> {
                val id = link.id
                nav.navigate(if (id == null) Routes.SHARES else Routes.share(id)) { launchSingleTop = true }
                hub.pendingLink.value = null
            }
            is DeepLink.SharedProjects -> {
                val id = link.id
                nav.navigate(if (id == null) Routes.SHARED_PROJECTS else Routes.sharedProject(id)) { launchSingleTop = true }
                hub.pendingLink.value = null
            }
            DeepLink.MapPage -> {
                navigateTop(nav, Routes.MAP)
                hub.pendingLink.value = null
            }
            DeepLink.MemoryPage -> {
                navigateTop(nav, Routes.MEMORY)
                hub.pendingLink.value = null
            }
            is DeepLink.Meetings -> {
                val id = link.id
                if (id == null) navigateTop(nav, Routes.MEETINGS) else nav.navigate(Routes.meeting(id)) { launchSingleTop = true }
                hub.pendingLink.value = null
            }
            is DeepLink.MemoryMap -> {
                // not single top: a link with another view or item opens it, not the map already open
                nav.navigate(Routes.memoryMap(link.view, link.item))
                hub.pendingLink.value = null
            }
            // the home-screen widgets (widgets/Widgets.kt)
            DeepLink.Usage -> {
                nav.navigate(Routes.USAGE) { launchSingleTop = true }
                hub.pendingLink.value = null
            }
            is DeepLink.Extensions -> {
                // the page checks the account too, for a link that comes before it is known
                if (link.opensFor(hub.me.value?.isOwner != false)) nav.navigate(Routes.extensions(link.tab)) { launchSingleTop = true }
                hub.pendingLink.value = null
            }
            // the route names match DeepLink.Settings.PAGES; an Accounts card (#sign-in, #api-keys) is its own page here
            is DeepLink.Settings -> {
                nav.navigate(link.route(hub.me.value?.isOwner == true)) { launchSingleTop = true }
                hub.pendingLink.value = null
            }
            DeepLink.Today -> {
                nav.navigate(Routes.TODAY) { launchSingleTop = true }
                hub.pendingLink.value = null
            }
            DeepLink.Review -> {
                nav.navigate(Routes.REVIEW) { launchSingleTop = true }
                hub.pendingLink.value = null
            }
            DeepLink.Bugs -> {
                nav.navigate(Routes.BUGS) { launchSingleTop = true }
                hub.pendingLink.value = null
            }
        }
    }

    val openId = if (route == Routes.CHAT || route == Routes.SESSION) backStack?.arguments?.getString("id") else null
    var searching by rememberSaveable { mutableStateOf(false) }
    // New in the bar: an open conversation's own mode, a chat's places Chat, the Code list Code, else the switch's
    fun newMode(): StartMode = Start.newMode(
        remembered = StartModes.mode.value,
        open = openId?.let { id -> hub.sessions.value.firstOrNull { it.id == id } },
        inChats = route == Routes.CHAT || route == Routes.CHATS,
        inCodeList = route == Routes.CODE,
    )
    // a hub with the Assistant home thread: Assistant has no New, Home sends into that one thread
    val hasHome by remember(hub) { hub.sessions.map { Drawer.homeOf(it) != null } }.collectAsStateWithLifecycle(false)
    val newChat: (() -> Unit)? = if (hasHome && newMode() == StartMode.ASSISTANT) null else { { startNew(newMode()) } }
    val newWords = newMode().newWords
    // the Inbox in the top bar, with what waits there: the side panel no longer lists it
    val openInbox: () -> Unit = remember(nav) { { navigateTop(nav, Routes.INBOX) } }
    val inbox = InboxBadge(rememberInboxCount(), openInbox)

    val panelSettings by container.settings.state.collectAsStateWithLifecycle()
    ProvideReducedMotion {
        BoxWithConstraints(Modifier.fillMaxSize().background(c.bg)) {
            val wide = maxWidth >= 840.dp
            fun close(then: () -> Unit) {
                then()
                if (!wide) scope.launch { drawer.close() }
            }
            val inCanvas = route?.startsWith(Routes.CANVAS) == true
            // Next look: Assistant is one chat, so the panel's switch opens it rather than a list
            val nextOn = LocalNext.current != null
            fun pickMode(next: StartMode, fromCanvas: () -> Unit) {
                if (nextOn && next == StartMode.ASSISTANT) {
                    StartModes.set(next)
                    scope.launch { assistantHome(hub)?.let { s -> close { openFromPanel(nav, if (s.isChat) Routes.chat(s.id) else Routes.session(s.id)) } } }
                } else if (inCanvas) fromCanvas() else StartModes.set(next)
            }
            val panel: @Composable (Modifier) -> Unit = { m ->
                SidePanel(
                    currentId = openId,
                    inSettings = route == Routes.SETTINGS,
                    mode = mode,
                    // another mode lists its conversations, and New starts one in it; the panel stays open.
                    // From Canvas (a page, not a mode) it opens Home in that mode, as the web's openNew
                    onMode = { next -> pickMode(next) { close { startNew(next) } } },
                    onNew = { close { startNew(StartModes.mode.value) } },
                    onOpen = { id, chat -> close { openFromPanel(nav, if (chat) Routes.chat(id) else Routes.session(id)) } },
                    onSettings = { close { navigateTop(nav, Routes.SETTINGS) } },
                    onSearch = { close { searching = true } },
                    inMeetings = route == Routes.MEETINGS,
                    onMeetings = { close { navigateTop(nav, Routes.MEETINGS) } },
                    inRoutines = route == Routes.ROUTINES,
                    onRoutines = { close { navigateTop(nav, Routes.ROUTINES) } },
                    inReview = route == Routes.REVIEW,
                    onReview = { close { navigateTop(nav, Routes.REVIEW) } },
                    inBugs = route == Routes.BUGS,
                    onBugs = { close { navigateTop(nav, Routes.BUGS) } },
                    inToday = route == Routes.TODAY,
                    onToday = { close { navigateTop(nav, Routes.TODAY) } },
                    inTasks = route == Routes.TASKS,
                    onTasks = { close { navigateTop(nav, Routes.TASKS) } },
                    inCanvas = inCanvas,
                    onCanvas = { close { navigateTop(nav, Routes.CANVAS) } },
                    inGoals = route == Routes.GOALS,
                    onGoals = { close { navigateTop(nav, Routes.GOALS) } },
                    onMoreModes = { close { navigateTop(nav, Routes.SETTINGS) } },
                    // a group's "+": Home in that mode, starting where the group's newest session works (web openNew at)
                    onNewAt = { m, t -> close { StartModes.at.value = t; startNew(m) } },
                    inAll = route == Routes.ALL,
                    onAll = { close { navigateTop(nav, Routes.ALL) } },
                    onUsage = { close { navigateTop(nav, Routes.USAGE) } },
                    onDevices = { close { navigateTop(nav, Routes.DEVICES) } },
                    onLogs = { close { navigateTop(nav, Routes.LOGS) } },
                    onCanvasFile = { f -> close { openFromPanel(nav, Routes.canvasFile(f)) } },
                    canvasOn = { f -> canvasOpen(route, backStack?.arguments, f) },
                    onFold = if (wide) { { scope.launch { container.settings.setPanelCollapsed(true) } } } else null,
                    onOpenSharedProject = { id -> close { nav.navigate(Routes.sharedProject(id)) } },
                    modifier = m,
                    open = wide || drawer.isOpen,
                )
            }
            if (wide) {
                // 840dp and wider: the panel always shows, so no menu button
                CompositionLocalProvider(LocalOpenPanel provides null, LocalNewChat provides newChat, LocalNewWords provides newWords, LocalInbox provides inbox) {
                    Row(Modifier.fillMaxSize()) {
                        // folded (web Sidebar.tsx Folded): a strip of icons, kept on this tablet
                        if (panelSettings?.panelCollapsed == true) {
                            Box(Modifier.width(64.dp).fillMaxHeight().background(c.bg)) {
                                FoldedPanel(
                                    mode = mode,
                                    onMode = { next -> pickMode(next) { startNew(next) } },
                                    inCanvas = inCanvas,
                                    onCanvas = { navigateTop(nav, Routes.CANVAS) },
                                    onMoreModes = { navigateTop(nav, Routes.SETTINGS) },
                                    onUnfold = { scope.launch { container.settings.setPanelCollapsed(false) } },
                                    onNew = { startNew(StartModes.mode.value) },
                                    onSearch = { searching = true },
                                    onSettings = { navigateTop(nav, Routes.SETTINGS) },
                                    onUsage = { navigateTop(nav, Routes.USAGE) },
                                    onDevices = { navigateTop(nav, Routes.DEVICES) },
                                    onLogs = { navigateTop(nav, Routes.LOGS) },
                                    onHome = { navigateTop(nav, Routes.HOME) },
                                    inInbox = route == Routes.INBOX,
                                    onInbox = openInbox,
                                    inMeetings = route == Routes.MEETINGS,
                                    onMeetings = { navigateTop(nav, Routes.MEETINGS) },
                                )
                            }
                        } else {
                            Box(Modifier.width(300.dp).fillMaxHeight().background(c.bg)) { panel(Modifier) }
                        }
                        Box(Modifier.width(1.dp).fillMaxHeight().background(c.rule))
                        AppNavHost(nav, Modifier.weight(1f))
                    }
                }
            } else {
                // 85% of the width, at most 360dp, over the scrim; a swipe opens it too
                val width = minOf(maxWidth * 0.85f, 360.dp)
                val openPanel: () -> Unit = remember(drawer) { { scope.launch { drawer.open() } } }
                ModalNavigationDrawer(
                    drawerState = drawer,
                    gesturesEnabled = true,
                    scrimColor = c.scrim,
                    drawerContent = {
                        // composed after the screens, so Back closes an open panel before it leaves a screen
                        BackHandler(enabled = drawer.isOpen) { scope.launch { drawer.close() } }
                        ModalDrawerSheet(
                            modifier = Modifier.width(width),
                            drawerShape = RectangleShape,
                            drawerContainerColor = c.bg,
                            drawerContentColor = c.fg,
                            windowInsets = WindowInsets(0, 0, 0, 0),
                        ) { panel(Modifier) }
                    },
                ) {
                    CompositionLocalProvider(LocalOpenPanel provides openPanel, LocalNewChat provides newChat, LocalNewWords provides newWords, LocalInbox provides inbox) {
                        AppNavHost(nav, Modifier.fillMaxSize())
                    }
                }
            }
            // text or files shared from another app: where they go, asked before anything opens. Only composed
            // here, so a share made while locked or unpaired waits in pendingShare until the app is open.
            val sh = share
            if (sh != null && sh.to == null) {
                ShareTargetScreen(
                    share = sh,
                    // Home in that mode takes it into its box; Code asks for its folder there as it always does
                    onNew = { m ->
                        hub.pendingShare.value = sh.copy(to = SharePayload.HOME)
                        startNew(m)
                    },
                    onOpen = { s ->
                        hub.pendingShare.value = sh.copy(to = s.id)
                        // the open one takes it where it is; another opens over Home
                        if (s.id != openId) openFromPanel(nav, if (s.isChat) Routes.chat(s.id) else Routes.session(s.id))
                    },
                    onCancel = { hub.pendingShare.value = null },
                )
            }
            // Search: the command palette over the screen, as the web's on a phone
            if (searching) {
                BackHandler { searching = false }
                SearchScreen(
                    currentId = openId,
                    onClose = { searching = false },
                    onOpen = { id ->
                        val chat = hub.sessions.value.firstOrNull { it.id == id }?.isChat == true
                        openFromPanel(nav, if (chat) Routes.chat(id) else Routes.session(id))
                    },
                    onGo = { key -> Routes.ofPage(key)?.let { navigateTop(nav, it) } },
                    // a message hit: the chat opens and scrolls back to it (ChatThread, ChatScreen)
                    onMessage = { id, message ->
                        hub.focusMessage.value = id to message
                        val chat = hub.sessions.value.firstOrNull { it.id == id }?.isChat == true
                        openFromPanel(nav, if (chat) Routes.chat(id) else Routes.session(id))
                    },
                    // a memory: found and opened on the Memory page, as the map's Open in Notes
                    onMemory = { id, text ->
                        navigateTop(nav, Routes.MEMORY)
                        nav.currentBackStackEntry?.savedStateHandle?.set("focus", "$id\u0000$text")
                    },
                    onWorkflow = { id -> navigateTop(nav, Routes.workflowLibrary(id)) },
                    onNew = { m ->
                        StartModes.set(m)
                        startNew(m)
                    },
                )
            }
            // another machine at the hub's address: nothing was sent; over everything until an address proves the key
            val p = problem
            if (p is HubProblem.NotYourHub && route != Routes.PAIR) {
                IdentityScreen(
                    address = p.address,
                    saved = settings?.hubAddresses.orEmpty(),
                    onUse = { url -> hub.useAddress(url) },
                    onPairAgain = { nav.navigate(Routes.PAIR) { launchSingleTop = true } },
                )
            }
        }
    }

    // after a password login, once: the hub's fingerprint to compare with its Settings
    newSignIn?.let { s -> FingerprintDialog(s, onDone = { hub.newSignIn.value = null }) }
}

/** A place from the side panel, the bar's Inbox or a link: on top of Home, so Back goes Home. */
private fun navigateTop(nav: NavHostController, route: String) {
    nav.navigate(route) {
        popUpTo(nav.graph.findStartDestination().id)
        launchSingleTop = true
    }
}

/** A chat or session from the panel's recents: on top of Home, a new screen even when one is open. */
private fun openFromPanel(nav: NavHostController, route: String) {
    nav.navigate(route) {
        popUpTo(nav.graph.findStartDestination().id)
    }
}

@Composable
private fun AppNavHost(nav: NavHostController, modifier: Modifier) {
    val hub = LocalAppContainer.current.hub
    // a session id from anywhere (tasks, routines, the Inbox) opens where it belongs: chats as chats
    val openChat: (String) -> Unit = { id ->
        val chat = hub.sessions.value.firstOrNull { it.id == id }?.isChat == true
        nav.navigate(if (chat) Routes.chat(id) else Routes.session(id))
    }
    val back: () -> Unit = { nav.popBackStack() }
    val home: () -> Unit = { if (!nav.popBackStack(Routes.HOME, inclusive = false)) navigateTop(nav, Routes.HOME) }
    val openRun: (String) -> Unit = { id -> nav.navigate(Routes.workflowRun(id)) { launchSingleTop = true } }
    // a page over the one you are on: Usage from the context ring's sheet in a composer, a page from Settings
    val push: (String) -> Unit = { r -> nav.navigate(r) { launchSingleTop = true } }
    val openUsage: () -> Unit = { push(Routes.USAGE) }
    val archived = listOf(
        navArgument("archived") {
            type = NavType.BoolType
            defaultValue = false
        },
    )
    // a Workflow row anywhere opens its run, a subagent's its session
    CompositionLocalProvider(LocalOpenWorkflowRun provides openRun, LocalOpenSession provides openChat, dev.conclave.app.ui.common.LocalAddModel provides { push(Routes.PROVIDERS) }) {
        // quiet and fast: screens fade in 180ms and out 120ms, no slides (no motion at all when animations are off)
        NavHost(
            navController = nav,
            startDestination = Routes.HOME,
            modifier = modifier,
            enterTransition = { fadeIn(tween(Motion.DUR_2, easing = Motion.Ease)) },
            exitTransition = { fadeOut(tween(Motion.DUR_1, easing = Motion.EaseIn)) },
            popEnterTransition = { fadeIn(tween(Motion.DUR_2, easing = Motion.Ease)) },
            popExitTransition = { fadeOut(tween(Motion.DUR_1, easing = Motion.EaseIn)) },
        ) {
            composable(Routes.HOME) {
                HomeScreen(
                    onOpenChat = { id -> nav.navigate(Routes.chat(id)) { launchSingleTop = true } },
                    onOpenSession = { id -> nav.navigate(Routes.session(id)) { launchSingleTop = true } },
                    onOpenInbox = { navigateTop(nav, Routes.INBOX) },
                    onScanCode = { nav.navigate(Routes.PAIR) },
                    onOpenToday = { nav.navigate(Routes.TODAY) { launchSingleTop = true } },
                    onOpenUsage = openUsage,
                )
            }
            composable(Routes.LOGS) { LogsScreen(onBack = back) }
            composable(Routes.ALL) { SessionsScreen(chats = null, archived = false, onOpen = openChat, onOpenArchive = {}, onBack = null) }
            composable(Routes.TODAY) { dev.conclave.app.ui.home.TodayScreen(onBack = back) }
            val openRow: (dev.conclave.client.model.ReviewRow, Boolean) -> Unit = { row, chat ->
                dev.conclave.app.ui.review.ReviewFocus.set(row.sessionId, row.id, chat)
                openChat(row.sessionId)
            }
            composable(Routes.REVIEW) {
                dev.conclave.app.ui.review.ReviewPage(onBack = back, onOpenRow = openRow, onOpenProject = { push(Routes.reviewProject(it)) }, onNewProject = { push(Routes.REVIEW_NEW) })
            }
            composable(Routes.BUGS) { dev.conclave.app.ui.review.BugDashboardPage(onBack = back) }
            composable(Routes.REVIEW_NEW) {
                // Back from the new project goes to the desk, not to an empty form
                dev.conclave.app.ui.review.NewProjectScreen(onBack = back, onOpen = { id -> nav.navigate(Routes.reviewProject(id)) { popUpTo(Routes.REVIEW_NEW) { inclusive = true } } })
            }
            composable(Routes.REVIEW_PROJECT, arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
                val id = entry.arguments?.getString("id").orEmpty()
                // another project starts with nothing picked
                key(id) {
                    dev.conclave.app.ui.review.SecurityProjectPage(id, onBack = back, onOpenRow = openRow, onOpenChat = openChat, onNewChat = { at ->
                        StartModes.at.value = at
                        StartModes.set(StartMode.SECURITY)
                        navigateTop(nav, Routes.HOME)
                    })
                }
            }
            composable(
                Routes.CHAT,
                arguments = listOf(navArgument("id") { type = NavType.StringType }),
                // a chat sent from Home takes over its start screen in place: nothing fades
                enterTransition = { if (isChatStart(initialState)) EnterTransition.None else fadeIn(tween(Motion.DUR_2, easing = Motion.Ease)) },
                exitTransition = { if (isChatStart(initialState) && targetState.destination.route == Routes.CHAT) ExitTransition.None else fadeOut(tween(Motion.DUR_1, easing = Motion.EaseIn)) },
            ) { entry ->
                val id = entry.arguments?.getString("id").orEmpty()
                if (ChatStarts.isStart(id)) {
                    ChatStartScreen(
                        startKey = id,
                        onBound = { chatId -> nav.navigate(Routes.chat(chatId)) { popUpTo(Routes.CHAT) { inclusive = true } } },
                        onBack = home,
                    )
                    return@composable
                }
                // a link to another chat can reuse this entry: start fresh (scroll, sheets, edits) for each chat
                key(id) {
                    ChatThreadScreen(
                        sessionId = id,
                        onOpenChat = { newId -> nav.navigate(Routes.chat(newId)) { popUpTo(Routes.CHAT) { inclusive = true } } },
                        onNewChat = home,
                        onOpenSession = { sid ->
                            nav.navigate(Routes.session(sid)) {
                                popUpTo(Routes.CHAT) { inclusive = true }
                                launchSingleTop = true
                            }
                        },
                        onOpenMemory = { nav.navigate(Routes.MEMORY) },
                        onOpenFriend = { fid -> nav.navigate(Routes.friend(fid)) },
                        onOpenShare = { sid -> nav.navigate(Routes.share(sid)) },
                        onOpenUsage = openUsage,
                    )
                }
            }
            composable(Routes.CHATS, arguments = archived) { entry ->
                val inArchive = entry.arguments?.getBoolean("archived") == true
                SessionsScreen(
                    chats = true,
                    archived = inArchive,
                    onOpen = openChat,
                    onOpenArchive = { nav.navigate(Routes.chats(archived = true)) },
                    onBack = if (inArchive) back else null,
                )
            }
            composable(Routes.CODE, arguments = archived) { entry ->
                val inArchive = entry.arguments?.getBoolean("archived") == true
                SessionsScreen(
                    chats = false,
                    archived = inArchive,
                    onOpen = openChat,
                    onOpenArchive = { nav.navigate(Routes.code(archived = true)) },
                    onBack = if (inArchive) back else null,
                )
            }
            composable(Routes.SESSION, arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
                val id = entry.arguments?.getString("id").orEmpty()
                ChatScreen(
                    sessionId = id,
                    onBack = back,
                    onOpenChat = { newId -> nav.navigate(Routes.session(newId)) { popUpTo(Routes.SESSION) { inclusive = true } } },
                    onIsChat = { nav.navigate(Routes.chat(id)) { popUpTo(Routes.SESSION) { inclusive = true } } },
                    onOpenWorkflowRuns = { sid -> nav.navigate(Routes.workflowRuns(sid)) },
                    onOpenFriend = { fid -> nav.navigate(Routes.friend(fid)) },
                    onOpenShare = { sid -> nav.navigate(Routes.share(sid)) },
                    onOpenUsage = openUsage,
                    onOpenSplit = { nav.navigate(Routes.SPLIT) },
                    onOpenAgents = { nav.navigate(Routes.AGENTS) },
                    onOpenMemory = { nav.navigate(Routes.MEMORY) },
                )
            }
            composable(Routes.INBOX) {
                InboxScreen(
                    onOpenChat = openChat,
                    onOpenFriend = { id -> nav.navigate(Routes.friend(id)) },
                    onOpenShare = { id -> nav.navigate(Routes.share(id)) },
                    onImport = { device -> nav.navigate(Routes.importChats(device)) },
                    onOpenProject = { id -> nav.navigate(Routes.sharedProject(id)) },
                )
            }
            composable(Routes.TASKS) { TasksScreen(onOpenChat = openChat, onBack = back) }
            composable(Routes.GOALS) { dev.conclave.app.ui.home.GoalsScreen(onBack = back) }
            composable(Routes.SPLIT) { dev.conclave.app.ui.chat.SplitScreen(onBack = back, onOpen = { id -> nav.navigate(Routes.session(id)) }) }
            composable(Routes.USAGE) { UsageScreen(onBack = back, onOpenSession = { id -> nav.navigate(Routes.session(id)) }, onOpenCachePolicy = { push(Routes.defaults()) }) }
            composable(Routes.REFLECT) { ReflectScreen(onBack = back) }
            composable(Routes.AGENTS) { AgentsScreen(onBack = back, onOpenAgent = { name -> nav.navigate(Routes.agent(name)) }) }
            composable(Routes.AGENT, arguments = listOf(navArgument("name") { type = NavType.StringType })) { entry ->
                AgentDetailScreen(name = entry.arguments?.getString("name").orEmpty(), onBack = back, onOpenChat = openChat, onOpenAgent = { name -> nav.navigate(Routes.agent(name)) })
            }
            composable(Routes.ROUTINES) { RoutinesScreen(onBack = back, onOpenChat = openChat) }
            composable(Routes.ROUTINES_SUGGEST, arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
                RoutinesScreen(onBack = back, onOpenChat = openChat, suggest = entry.arguments?.getString("id"))
            }
            val openRoutines: (String?) -> Unit = { id -> nav.navigate(if (id == null) Routes.ROUTINES else Routes.routinesSuggest(id)) }
            composable(Routes.EXTENSIONS) { dev.conclave.app.ui.extensions.ExtensionsScreen(onBack = back, onOpenRoutines = openRoutines) }
            composable(Routes.EXTENSIONS_TAB, arguments = listOf(navArgument("tab") { type = NavType.StringType })) { entry ->
                dev.conclave.app.ui.extensions.ExtensionsScreen(onBack = back, onOpenRoutines = openRoutines, initialTab = entry.arguments?.getString("tab"))
            }
            composable(Routes.MEMORY) { entry ->
                // Open in Notes on the map leaves the memory it names here
                val focus by entry.savedStateHandle.getStateFlow<String?>("focus", null).collectAsStateWithLifecycle()
                MemoryScreen(
                    onBack = back,
                    onImport = { nav.navigate(Routes.importChats()) },
                    onMap = { nav.navigate(Routes.memoryMap()) { launchSingleTop = true } },
                    onSettings = { push(Routes.defaults(memory = true)) },
                    onOpenSession = openChat,
                    focus = focus,
                    onFocused = { entry.savedStateHandle["focus"] = null },
                )
            }
            composable(
                Routes.MEMORY_MAP,
                arguments = listOf("view", "item").map { name ->
                    navArgument(name) {
                        type = NavType.StringType
                        nullable = true
                        defaultValue = null
                    }
                },
            ) { entry ->
                MemoryMapScreen(
                    startView = entry.arguments?.getString("view")?.ifBlank { null },
                    startItem = entry.arguments?.getString("item")?.ifBlank { null },
                    onBack = back,
                    onOpenNote = { id, title ->
                        val memory = nav.previousBackStackEntry?.takeIf { it.destination.route == Routes.MEMORY }
                        if (memory != null) {
                            memory.savedStateHandle["focus"] = "$id\u0000$title"
                            nav.popBackStack()
                        } else {
                            nav.navigate(Routes.MEMORY) { launchSingleTop = true }
                        }
                    },
                )
            }
            composable(Routes.IMPORT, arguments = listOf(navArgument("device") { type = NavType.StringType; nullable = true; defaultValue = null })) { entry ->
                ImportScreen(onBack = back, device = entry.arguments?.getString("device"))
            }
            composable(
                Routes.WORKFLOW_RUNS,
                arguments = listOf(
                    navArgument("session") {
                        type = NavType.StringType
                        nullable = true
                        defaultValue = null
                    },
                ),
            ) { entry ->
                WorkflowRunsScreen(sessionId = entry.arguments?.getString("session"), onBack = back, onOpenRun = openRun, onLaunch = { nav.navigate(Routes.workflowLibrary()) })
            }
            composable(Routes.WORKFLOW_RUN, arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
                WorkflowRunScreen(runId = entry.arguments?.getString("id").orEmpty(), onBack = back, onOpenSession = openChat, onOpenLimits = { push(Routes.WORKFLOW_SETTINGS) })
            }
            composable(Routes.WORKFLOW_LIBRARY, arguments = listOf(navArgument("run") { type = NavType.StringType; nullable = true; defaultValue = null })) { entry ->
                WorkflowLibraryScreen(onBack = back, onOpenRun = openRun, start = entry.arguments?.getString("run"))
            }
            composable(Routes.CANVAS) { CanvasListScreen(onOpen = { f -> nav.navigate(Routes.canvasFile(f)) }) }
            composable(
                Routes.CANVAS_PROGRAM,
                arguments = listOf("name", "device", "cwd", "session").map { k -> navArgument(k) { type = NavType.StringType; defaultValue = "" } },
            ) { entry ->
                val a = entry.arguments
                val f = CanvasFile.Program(a?.getString("name").orEmpty(), a?.getString("device").orEmpty(), a?.getString("cwd").orEmpty(), a?.getString("session").orEmpty())
                CanvasScreen(f, onBack = back, onOpenFile = { nf -> nav.popBackStack(); nav.navigate(Routes.canvasFile(nf)) }, onOpenSession = { id -> nav.navigate(Routes.session(id)) { launchSingleTop = true } })
            }
            composable(
                Routes.CANVAS_WORKFLOW,
                arguments = listOf(
                    navArgument("id") { type = NavType.StringType },
                    navArgument("run") { type = NavType.StringType; defaultValue = "" },
                    navArgument("library") { type = NavType.BoolType; defaultValue = false },
                ),
            ) { entry ->
                val a = entry.arguments
                val id = a?.getString("id").orEmpty()
                val run = a?.getString("run").orEmpty().ifBlank { null }
                val group = when {
                    run != null -> CanvasFile.Group.RUNS
                    a?.getBoolean("library") == true -> CanvasFile.Group.LIBRARY
                    else -> CanvasFile.Group.YOURS
                }
                CanvasScreen(CanvasFile.Workflow(id, id, group, runId = run), onBack = back, onOpenFile = { nf -> nav.popBackStack(); nav.navigate(Routes.canvasFile(nf)) }, onOpenSession = { sid -> nav.navigate(Routes.session(sid)) { launchSingleTop = true } })
            }
            composable(Routes.DEVICES) {
                DevicesScreen(onBack = back, onOpenSession = { id -> nav.navigate(Routes.session(id)) { launchSingleTop = true } }, onImport = { d -> push(Routes.importChats(d)) }, onFiles = { d -> push(Routes.deviceFiles(d)) })
            }
            composable(Routes.PEOPLE) { dev.conclave.app.ui.settings.PeopleScreen(onBack = back) }
            composable(Routes.ACCOUNT) { dev.conclave.app.ui.settings.AccountScreen(onBack = back, onOpenRemote = { push(Routes.REMOTE) }, onOpenDefaults = { push(Routes.defaults()) }) }
            composable(Routes.SETTINGS) {
                SettingsScreen(
                    onBack = back,
                    onOpenRemote = { nav.navigate(Routes.REMOTE) },
                    onScanCode = { nav.navigate(Routes.PAIR) },
                    onOpenFriends = { nav.navigate(Routes.friends()) },
                    onOpenPage = { page -> openPage(page, top = { r -> navigateTop(nav, r) }, push = push) },
                    onOpenDefaults = { push(Routes.defaults()) },
                    onOpenMeetings = { push(Routes.MEETING_SETTINGS) },
                    onOpenWorkflowSettings = { push(Routes.WORKFLOW_SETTINGS) },
                    onOpenPeople = { push(Routes.PEOPLE) },
                    onOpenAccount = { push(Routes.ACCOUNT) },
                    onOpen = { route -> push(route) },
                )
            }
            composable(Routes.DEFAULTS, arguments = listOf(navArgument("memory") { type = NavType.BoolType; defaultValue = false })) { entry ->
                dev.conclave.app.ui.settings.DefaultsScreen(onBack = back, memoryOnly = entry.arguments?.getBoolean("memory") == true)
            }
            composable(Routes.PROVIDERS) { dev.conclave.app.ui.settings.ProvidersScreen(onBack = back, onOpenSubscriptions = { push(Routes.SUBSCRIPTIONS) }) }
            composable(Routes.MEETING_SETTINGS) { dev.conclave.app.ui.settings.MeetingsSettingsScreen(onBack = back) }
            composable(Routes.WORKFLOW_SETTINGS) { dev.conclave.app.ui.settings.WorkflowSettingsScreen(onBack = back) }
            composable(Routes.SUBSCRIPTIONS) { dev.conclave.app.ui.settings.SubscriptionsScreen(onBack = back) }
            composable(Routes.ACCOUNTS) { dev.conclave.app.ui.settings.AccountsScreen(onBack = back, onOpenSignIn = { push(Routes.SUBSCRIPTIONS) }, onOpenKeys = { push(Routes.PROVIDERS) }) }
            composable(Routes.LIMIT_FALLBACK) { dev.conclave.app.ui.settings.FallbackScreen(limit = true, onBack = back) }
            composable(Routes.REFUSAL_FALLBACK) { dev.conclave.app.ui.settings.FallbackScreen(limit = false, onBack = back, onOpenAccounts = { push(Routes.ACCOUNTS) }) }
            composable(Routes.GATEWAY) { dev.conclave.app.ui.settings.GatewayScreen(onBack = back) }
            composable(Routes.SECRETS) { dev.conclave.app.ui.settings.SecretsScreen(onBack = back) }
            composable(Routes.CONNECTED_APPS) { dev.conclave.app.ui.settings.ConnectedAppsScreen(onBack = back) }
            composable(Routes.DEVICE_FILES, arguments = listOf(navArgument("device") { type = NavType.StringType })) { entry ->
                dev.conclave.app.ui.devices.FilesScreen(device = entry.arguments?.getString("device").orEmpty(), onBack = back)
            }
            composable(Routes.BACKUP) { dev.conclave.app.ui.settings.BackupScreen(onBack = back) }
            composable(Routes.AUDIT) { dev.conclave.app.ui.settings.AuditScreen(onBack = back) }
            composable(Routes.REMOTE) { RemoteScreen(onBack = back) }
            composable(Routes.PAIR) { PairingScreen(onDone = back) }
            composable(Routes.MAP) {
                MapScreen(
                    onBack = back,
                    onOpenChat = { id -> nav.navigate(Routes.chat(id)) { launchSingleTop = true } },
                    onOpenSession = { id -> nav.navigate(Routes.session(id)) { launchSingleTop = true } },
                    onOpenRun = openRun,
                )
            }
            composable(
                Routes.FRIENDS,
                arguments = listOf(
                    navArgument("link") {
                        type = NavType.StringType
                        nullable = true
                        defaultValue = null
                    },
                ),
            ) { entry ->
                FriendsScreen(
                    link = entry.arguments?.getString("link"),
                    onBack = back,
                    onOpenFriend = { id -> nav.navigate(Routes.friend(id)) },
                    onOpenShares = { nav.navigate(Routes.SHARES) },
                    onOpenRemote = { nav.navigate(Routes.REMOTE) },
                    onOpenProject = { id -> nav.navigate(Routes.sharedProject(id)) },
                    onOpenProjects = { nav.navigate(Routes.SHARED_PROJECTS) },
                )
            }
            composable(Routes.FRIEND, arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
                val id = entry.arguments?.getString("id").orEmpty()
                key(id) {
                    FriendScreen(id = id, onBack = back, onOpenShare = { sid -> nav.navigate(Routes.share(sid)) }, onOpenSession = openChat)
                }
            }
            composable(Routes.MEETINGS) {
                // Meetings turned off (web Settings, Appearance, Modes): a link here says so, not a page with no way in
                val me by hub.me.collectAsStateWithLifecycle()
                if (!Start.modeOn(me?.preferences, "meetings")) {
                    dev.conclave.app.ui.common.EmptyState(
                        icon = Icons.Outlined.Event,
                        title = "Meetings is off",
                        body = "Turn it on in Settings, under Modes.",
                        action = { TextButton(onClick = { navigateTop(nav, Routes.SETTINGS) }) { Text("Open Settings") } },
                    )
                    return@composable
                }
                MeetingsScreen(
                    onOpen = { id -> nav.navigate(Routes.meeting(id)) { launchSingleTop = true } },
                    onSchedule = { nav.navigate(Routes.meetingForm()) },
                    onStartNow = { nav.navigate(Routes.meetingForm(now = true)) },
                    onReschedule = { id -> nav.navigate(Routes.meetingForm(edit = id)) },
                )
            }
            composable(Routes.MEETING, arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
                val id = entry.arguments?.getString("id").orEmpty()
                MeetingDetailScreen(
                    id,
                    onBack = back,
                    onEdit = { mid -> nav.navigate(Routes.meetingForm(edit = mid)) },
                    onOpenChat = { cid -> nav.navigate(Routes.chat(cid)) { launchSingleTop = true } },
                    onOpenSession = { sid -> nav.navigate(Routes.session(sid)) { launchSingleTop = true } },
                    onOpenTasks = { push(Routes.TASKS) },
                    onOpenMemory = { push(Routes.MEMORY) },
                )
            }
            composable(
                Routes.MEETING_FORM,
                arguments = listOf(
                    navArgument("edit") { type = NavType.StringType; defaultValue = "" },
                    navArgument("now") { type = NavType.BoolType; defaultValue = false },
                ),
            ) { entry ->
                val edit = entry.arguments?.getString("edit")?.ifBlank { null }
                MeetingFormScreen(
                    editId = edit,
                    startNow = entry.arguments?.getBoolean("now") == true,
                    onBack = back,
                    // saved: the meeting's page in place of the form (an edit goes back to the page it came from)
                    onSaved = { id ->
                        if (edit != null) nav.popBackStack() else nav.navigate(Routes.meeting(id)) { popUpTo(Routes.MEETING_FORM) { inclusive = true } }
                    },
                )
            }
            composable(Routes.SHARES) {
                SharesScreen(onBack = back, onOpenShare = { sid -> nav.navigate(Routes.share(sid)) }, onOpenSession = openChat)
            }
            composable(Routes.SHARE, arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
                val id = entry.arguments?.getString("id").orEmpty()
                key(id) { ShareScreen(id = id, onBack = back, onOpenSession = openChat) }
            }
            composable(Routes.SHARED_PROJECTS) {
                SharedProjectsScreen(onBack = back, onOpenProject = { id -> nav.navigate(Routes.sharedProject(id)) })
            }
            composable(Routes.SHARED_PROJECT, arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
                val id = entry.arguments?.getString("id").orEmpty()
                key(id) {
                    SharedProjectScreen(
                        id = id,
                        onBack = back,
                        onOpenFriend = { fid -> nav.navigate(Routes.friend(fid)) },
                        onOpenShare = { sid -> nav.navigate(Routes.share(sid)) },
                        onOpenSession = openChat,
                    )
                }
            }
        }
    }
}

@Composable
fun LockScreen(blocked: dev.conclave.app.AppLock.Step? = null, onUnlock: () -> Unit, onSecuritySettings: () -> Unit = {}) {
    LaunchedEffect(Unit) { onUnlock() }
    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Mark(height = 28.dp)
        Spacer(Modifier.height(20.dp))
        Text("Conclave is locked", style = MaterialTheme.typography.titleLarge)
        val why = when (blocked) {
            dev.conclave.app.AppLock.Step.SET_SCREEN_LOCK -> "This phone has no screen lock. Set a PIN, pattern or password, then try again."
            dev.conclave.app.AppLock.Step.RETRY -> "The phone's lock check is not available right now. Try again in a moment."
            else -> null
        }
        why?.let {
            Spacer(Modifier.height(12.dp))
            Text(it, style = MaterialTheme.typography.bodyMedium, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        }
        Spacer(Modifier.height(24.dp))
        Button(onClick = onUnlock) { Text(if (blocked == null) "Unlock" else "Try again") }
        if (blocked == dev.conclave.app.AppLock.Step.SET_SCREEN_LOCK) TextButton(onClick = onSecuritySettings) { Text("Open security settings") }
    }
}

/** The start screen of a chat sent from Home (ChatStarts). */
private fun isChatStart(e: NavBackStackEntry): Boolean =
    e.destination.route == Routes.CHAT && ChatStarts.isStart(e.arguments?.getString("id").orEmpty())

/** The Canvas file open now, to mark its row in the panel: its route and arguments match [f]. */
private fun canvasOpen(route: String?, args: android.os.Bundle?, f: CanvasFile): Boolean = when (f) {
    is CanvasFile.Program -> route == Routes.CANVAS_PROGRAM && args?.getString("name") == f.name && args.getString("cwd") == f.cwd && args.getString("device") == f.device
    is CanvasFile.Workflow -> route == Routes.CANVAS_WORKFLOW && args?.getString("id") == f.id && args.getString("run").orEmpty() == f.runId.orEmpty()
}
