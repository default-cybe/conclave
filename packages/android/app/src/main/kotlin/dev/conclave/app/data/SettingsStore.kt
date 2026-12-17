package dev.conclave.app.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.MutablePreferences
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import dev.conclave.app.ui.theme.ThemeMode
import dev.conclave.client.logic.GroupBy
import dev.conclave.client.logic.Media
import dev.conclave.client.logic.SessionGrouping
import dev.conclave.client.logic.ShowFilter
import dev.conclave.client.logic.SortBy
import dev.conclave.client.logic.Start
import dev.conclave.client.logic.TextSize
import dev.conclave.client.model.PermissionMode
import dev.conclave.client.model.ThinkingLevel
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn

/** Non-secret settings. The hub token lives in [SecureTokenStore], never here. */
private val Context.settingsDataStore: DataStore<Preferences> by preferencesDataStore(name = "settings")

data class AppSettings(
    /** The address in use. */
    val hubUrl: String? = null,
    /** Every address of the hub, best first (RemoteStatus.addresses). Tried in order when [hubUrl] stops answering. */
    val hubAddresses: List<String> = emptyList(),
    val hubName: String? = null,
    val clientId: String? = null,
    /** Public hosts the user explicitly allowed for plain http. Private networks need no approval. */
    val cleartextHosts: Set<String> = emptySet(),
    val theme: ThemeMode = ThemeMode.SYSTEM,
    /** Appearance, Text size: the transcripts' text, Small to Larger, on this phone. */
    val textSize: TextSize = TextSize.DEFAULT,
    val biometricLock: Boolean = false,
    val secureScreen: Boolean = false,
    /** Notify this device: the background connection runs and turns the hub's notices into notifications. */
    val notifyDevice: Boolean = true,
    val grouping: SessionGrouping = SessionGrouping.DATE,
    val askedNotificationPermission: Boolean = false,
    /** The switches a new chat starts with: the ones the owner used last on this phone. */
    val chatDefaults: ChatDefaults = ChatDefaults(),
    /** What a new Code session starts with: the setup used last on this phone. */
    val codeDefaults: CodeDefaults = CodeDefaults(),
    /** Inbox, Clear done: finished work up to this time is no longer listed. */
    val inboxClearedAt: Long = 0,
    /** The Map's streams: full, quiet or lines (docs/DESIGN.md 29), remembered on this phone. */
    val mapStreams: String = "full",
    /** Search's commands used lately on this phone, newest first (client logic/Palette.kt). */
    val paletteRecent: List<String> = emptyList(),
    /** Chat, Assistant or Code: the switch at the top, remembered on this phone (StartMode.wire). */
    val startMode: String? = null,
    /** Group by in the side panel: project, device or time. */
    val drawerGroup: GroupBy = GroupBy.PROJECT,
    /** Chat mode keeps its own Group by, Time until changed (as on the iPad). */
    val drawerGroupChat: GroupBy = GroupBy.TIME,
    /** Sort by and Show in the side panel, kept the same way: Chat apart from the rest. */
    val drawerSort: SortBy = SortBy.ACTIVITY,
    val drawerSortChat: SortBy = SortBy.ACTIVITY,
    val drawerShow: ShowFilter = ShowFilter.ALL,
    val drawerShowChat: ShowFilter = ShowFilter.ALL,
    /** Skip this version: the app's update that no longer asks, until a newer one. */
    val updateSkipped: String? = null,
    /** The update dialog at app start. Off (Don't show at startup): a dot on the account row and Settings, About. */
    val updateAtStartup: Boolean = true,
    /** A model switch in a big chat starts on Short handover: the owner picked it on this phone (docs/DESIGN.md 44). */
    val switchBrief: Boolean = false,
    /** Appearance, "Show pictures from tools in the transcript": a tool's screenshots as thumbnails under its row, on this phone. */
    val toolPictures: Boolean = Media.TOOL_PICTURES_DEFAULT,
    /** Appearance, "Show generation speed": the live tok/s while a reply streams and the exact figure under it, on this phone. */
    val showSpeed: Boolean = true,
    /** Appearance, Logos: "brand" colors where the model or provider is the subject of a row, or "mono". */
    val logos: String = "brand",
    /** Appearance, Density: "comfortable" or "compact" (the whole app's text a step smaller). */
    val density: String = "comfortable",
    /** Appearance, Reduce motion: "system", "reduce" (On) or "full" (Off). */
    val motion: String = "system",
    /** The Next look as the hub last said, for the first frame (NextLook.cache); null: Classic. */
    val nextLook: String? = null,
    /** The Next look's theme pack as the hub last sent it (ThemePack.cache), for the first frame and offline. */
    val nextPack: String? = null,
    /** Wrap on prose and on code blocks, as the owner last set it on this phone; null: the default (Wrap.wraps). */
    val wrapProse: Boolean? = null,
    val wrapCode: Boolean? = null,
    /** Appearance, "Draw diagrams in chat": mermaid and svg blocks in replies as pictures, on this phone. */
    val drawDiagrams: Boolean = true,
    /** Security's picks (device, hunt folder, model) apart from Code's, so a hunt folder never becomes Code's next one (web SECURITY_PICKS_KEY). */
    val huntDefaults: CodeDefaults = CodeDefaults(),
    /** The side panel's folded groups, as "mode:key" ("delegated" for Delegated work). */
    val panelFolded: Set<String> = emptySet(),
    /** A tablet's side panel folded to its strip of icons. */
    val panelCollapsed: Boolean = false,
    /** All conversations' List options: Group by, Sort by, Pinned only and Archived (web useUi listGroup ...). */
    val allGroup: String? = null,
    val allSort: SortBy = SortBy.ACTIVITY,
    val allPinned: Boolean = false,
    val allArchived: Boolean = false,
)

/** A new chat's model and switches (CHAT-AND-MOTION 2.5). Null model: the hub's default. */
data class ChatDefaults(
    val model: String? = null,
    val webSearch: Boolean = true,
    val memory: Boolean = true,
    val thinking: ThinkingLevel? = null,
)

/**
 * What was picked for a new Code (and Assistant) session on this phone
 * (docs/DESIGN.md 40). Null fields follow the last Code session and the hub
 * (Start.code): the agent is the coding agent, the device the last computer
 * used. With no folder known, Code asks for one on the first send.
 */
data class CodeDefaults(
    val agent: String? = null,
    val model: String? = null,
    /** A device picked by hand on this phone. Null: Code starts where Start.startDevice says (the hub unless Settings names one). */
    val device: String? = null,
    val cwd: String? = null,
    /** The device [cwd] is on: picking a folder is not picking a device. */
    val cwdDevice: String? = null,
    val permissionMode: PermissionMode = PermissionMode.DEFAULT,
    val ultra: Boolean = false,
    /** From GitHub (docs/DESIGN.md 30): owner/name. Set, the session gets its own worktree and needs no folder. */
    val repo: String? = null,
    /** The branch a repo session starts from. Null: the repository's default branch. */
    val base: String? = null,
    /** "Run in a worktree": a folder in a git repository gets its own worktree on a new branch. */
    val worktree: Boolean = false,
    /** Effort for the next Assistant or Code session. Null runs at the agent's level. */
    val thinking: ThinkingLevel? = null,
    /** The model the Assistant switch starts with. Null: the assistant agent's own. */
    val assistantModel: String? = null,
)

class SettingsStore(context: Context, scope: CoroutineScope) {
    private val store = context.applicationContext.settingsDataStore

    private object Keys {
        val hubUrl = stringPreferencesKey("hub_url")
        val hubAddresses = stringPreferencesKey("hub_addresses")
        val hubName = stringPreferencesKey("hub_name")
        val clientId = stringPreferencesKey("client_id")
        val cleartextHosts = stringSetPreferencesKey("cleartext_hosts")
        val theme = stringPreferencesKey("theme")
        val textSize = stringPreferencesKey("text_size")
        val biometricLock = booleanPreferencesKey("biometric_lock")
        val secureScreen = booleanPreferencesKey("secure_screen")
        val notifyDevice = booleanPreferencesKey("notify_device")
        val grouping = stringPreferencesKey("grouping")
        val notifiedApprovals = stringSetPreferencesKey("notified_approvals")
        val askedNotifications = booleanPreferencesKey("asked_notifications")
        val chatModel = stringPreferencesKey("chat_model")
        val chatWeb = booleanPreferencesKey("chat_web")
        val chatMemory = booleanPreferencesKey("chat_memory")
        val chatThinking = stringPreferencesKey("chat_thinking")
        val codeAgent = stringPreferencesKey("code_agent")
        val codeModel = stringPreferencesKey("code_model")
        val codeDevice = stringPreferencesKey("code_device")
        val codeCwd = stringPreferencesKey("code_cwd")
        val codeCwdDevice = stringPreferencesKey("code_cwd_device")
        val codePicks = stringPreferencesKey("code_picks")
        val codePermission = stringPreferencesKey("code_permission")
        val codeUltra = booleanPreferencesKey("code_ultra")
        val inboxClearedAt = longPreferencesKey("inbox_cleared_at")
        val mapStreams = stringPreferencesKey("map_streams")
        val paletteRecent = stringPreferencesKey("palette_recent")
        val codeRepo = stringPreferencesKey("code_repo")
        val codeBase = stringPreferencesKey("code_base")
        val codeWorktree = booleanPreferencesKey("code_worktree")
        val codeThinking = stringPreferencesKey("code_thinking")
        val assistantModel = stringPreferencesKey("assistant_model")
        val startMode = stringPreferencesKey("start_mode")
        val drawerGroup = stringPreferencesKey("drawer_group")
        val drawerGroupChat = stringPreferencesKey("drawer_group_chat")
        val drawerSort = stringPreferencesKey("drawer_sort")
        val drawerSortChat = stringPreferencesKey("drawer_sort_chat")
        val drawerShow = stringPreferencesKey("drawer_show")
        val drawerShowChat = stringPreferencesKey("drawer_show_chat")
        val updateSkipped = stringPreferencesKey("update_skipped")
        val updateAtStartup = booleanPreferencesKey("update_at_startup")
        val switchBrief = booleanPreferencesKey("switch_brief")
        val toolPictures = booleanPreferencesKey("tool_pictures")
        val showSpeed = booleanPreferencesKey("show_speed")
        val logos = stringPreferencesKey("logos")
        val nextLook = stringPreferencesKey("next_look")
        val nextPack = stringPreferencesKey("next_pack")
        val density = stringPreferencesKey("density")
        val motion = stringPreferencesKey("motion")
        val wrapProse = booleanPreferencesKey("wrap_prose")
        val wrapCode = booleanPreferencesKey("wrap_code")
        val drawDiagrams = booleanPreferencesKey("draw_diagrams")
        val huntModel = stringPreferencesKey("hunt_model")
        val huntDevice = stringPreferencesKey("hunt_device")
        val huntCwd = stringPreferencesKey("hunt_cwd")
        val huntCwdDevice = stringPreferencesKey("hunt_cwd_device")
        val panelFolded = stringSetPreferencesKey("panel_folded")
        val panelCollapsed = booleanPreferencesKey("panel_collapsed")
        val allGroup = stringPreferencesKey("all_group")
        val allSort = stringPreferencesKey("all_sort")
        val allPinned = booleanPreferencesKey("all_pinned")
        val allArchived = booleanPreferencesKey("all_archived")
    }

    /** Code's device pick and its folder's device, from picks of any version (Start.savedPlace). */
    private fun place(p: Preferences) = Start.savedPlace(p[Keys.codeDevice], p[Keys.codeCwd], p[Keys.codeCwdDevice], p[Keys.codePicks]?.toIntOrNull())

    private fun read(p: Preferences) = AppSettings(
        hubUrl = p[Keys.hubUrl],
        hubAddresses = p[Keys.hubAddresses]?.split('\n')?.filter { it.isNotBlank() }.orEmpty(),
        hubName = p[Keys.hubName],
        clientId = p[Keys.clientId],
        cleartextHosts = p[Keys.cleartextHosts] ?: emptySet(),
        theme = ThemeMode.from(p[Keys.theme]),
        textSize = TextSize.from(p[Keys.textSize]),
        biometricLock = p[Keys.biometricLock] ?: false,
        secureScreen = p[Keys.secureScreen] ?: false,
        notifyDevice = p[Keys.notifyDevice] ?: true,
        grouping = SessionGrouping.entries.firstOrNull { it.name == p[Keys.grouping] } ?: SessionGrouping.DATE,
        askedNotificationPermission = p[Keys.askedNotifications] ?: false,
        chatDefaults = ChatDefaults(
            model = p[Keys.chatModel],
            webSearch = p[Keys.chatWeb] ?: true,
            memory = p[Keys.chatMemory] ?: true,
            thinking = ThinkingLevel.from(p[Keys.chatThinking]),
        ),
        codeDefaults = CodeDefaults(
            agent = p[Keys.codeAgent],
            model = p[Keys.codeModel],
            device = place(p).first,
            cwd = p[Keys.codeCwd],
            cwdDevice = place(p).second,
            permissionMode = PermissionMode.entries.firstOrNull { it.wire == p[Keys.codePermission] } ?: PermissionMode.DEFAULT,
            ultra = p[Keys.codeUltra] ?: false,
            repo = p[Keys.codeRepo],
            base = p[Keys.codeBase],
            worktree = p[Keys.codeWorktree] ?: false,
            thinking = ThinkingLevel.from(p[Keys.codeThinking]),
            assistantModel = p[Keys.assistantModel],
        ),
        inboxClearedAt = p[Keys.inboxClearedAt] ?: 0L,
        mapStreams = p[Keys.mapStreams] ?: "full",
        paletteRecent = p[Keys.paletteRecent]?.split('\n')?.filter { it.isNotEmpty() }.orEmpty(),
        startMode = p[Keys.startMode],
        drawerGroup = GroupBy.from(p[Keys.drawerGroup]),
        drawerGroupChat = p[Keys.drawerGroupChat]?.let { GroupBy.from(it) } ?: GroupBy.TIME,
        drawerSort = SortBy.from(p[Keys.drawerSort]),
        drawerSortChat = SortBy.from(p[Keys.drawerSortChat]),
        drawerShow = ShowFilter.from(p[Keys.drawerShow]),
        drawerShowChat = ShowFilter.from(p[Keys.drawerShowChat]),
        updateSkipped = p[Keys.updateSkipped],
        updateAtStartup = p[Keys.updateAtStartup] ?: true,
        switchBrief = p[Keys.switchBrief] ?: false,
        toolPictures = p[Keys.toolPictures] ?: Media.TOOL_PICTURES_DEFAULT,
        showSpeed = p[Keys.showSpeed] ?: true,
        logos = p[Keys.logos] ?: "brand",
        nextLook = p[Keys.nextLook],
        nextPack = p[Keys.nextPack],
        density = p[Keys.density] ?: "comfortable",
        motion = p[Keys.motion] ?: "system",
        wrapProse = p[Keys.wrapProse],
        wrapCode = p[Keys.wrapCode],
        drawDiagrams = p[Keys.drawDiagrams] ?: true,
        // the permission mode, Effort and Ultra are shared with Code (web picks); the place and model are the hunt's own
        huntDefaults = CodeDefaults(
            model = p[Keys.huntModel],
            device = p[Keys.huntDevice],
            cwd = p[Keys.huntCwd],
            cwdDevice = p[Keys.huntCwdDevice],
            permissionMode = PermissionMode.entries.firstOrNull { it.wire == p[Keys.codePermission] } ?: PermissionMode.DEFAULT,
            ultra = p[Keys.codeUltra] ?: false,
            thinking = ThinkingLevel.from(p[Keys.codeThinking]),
        ),
        panelFolded = p[Keys.panelFolded] ?: emptySet(),
        panelCollapsed = p[Keys.panelCollapsed] ?: false,
        allGroup = p[Keys.allGroup],
        allSort = SortBy.from(p[Keys.allSort]),
        allPinned = p[Keys.allPinned] ?: false,
        allArchived = p[Keys.allArchived] ?: false,
    )

    /** Null until the first read finishes. */
    val state: StateFlow<AppSettings?> = store.data.map { read(it) }.stateIn(scope, SharingStarted.Eagerly, null)

    suspend fun current(): AppSettings = read(store.data.first())

    private suspend fun edit(block: (MutablePreferences) -> Unit) {
        store.edit { block(it) }
    }

    suspend fun setPairing(url: String, addresses: List<String>, hubName: String?, clientId: String?, allowCleartextHost: String?) = edit { p ->
        p[Keys.hubUrl] = url
        p[Keys.hubAddresses] = addresses.joinToString("\n")
        if (hubName != null) p[Keys.hubName] = hubName else p.remove(Keys.hubName)
        if (clientId != null) p[Keys.clientId] = clientId else p.remove(Keys.clientId)
        if (allowCleartextHost != null) {
            p[Keys.cleartextHosts] = (p[Keys.cleartextHosts] ?: emptySet()) + allowCleartextHost
        }
    }

    suspend fun clearPairing() = edit { p ->
        p.remove(Keys.hubUrl)
        p.remove(Keys.hubAddresses)
        p.remove(Keys.hubName)
        p.remove(Keys.clientId)
        p.remove(Keys.cleartextHosts)
        p.remove(Keys.notifiedApprovals)
    }

    /** The address in use moved (a new tunnel, a fallback). */
    suspend fun setHubUrl(url: String) = edit { it[Keys.hubUrl] = url }

    /** The hub's latest list of addresses, best first. */
    suspend fun setHubAddresses(urls: List<String>) = edit { it[Keys.hubAddresses] = urls.joinToString("\n") }

    /** Forget what UnifiedPush and the old live connection switch left behind. */
    suspend fun dropRetired() = edit { p ->
        for (k in listOf("push_endpoint", "push_status")) p.remove(stringPreferencesKey(k))
        p.remove(booleanPreferencesKey("live_connection"))
    }

    suspend fun setTheme(mode: ThemeMode) = edit { it[Keys.theme] = mode.wire }
    suspend fun setTextSize(size: TextSize) = edit { it[Keys.textSize] = size.wire }
    suspend fun setBiometricLock(on: Boolean) = edit { it[Keys.biometricLock] = on }
    suspend fun setSecureScreen(on: Boolean) = edit { it[Keys.secureScreen] = on }
    suspend fun setNotifyDevice(on: Boolean) = edit { it[Keys.notifyDevice] = on }
    suspend fun setGrouping(g: SessionGrouping) = edit { it[Keys.grouping] = g.name }
    suspend fun setAskedNotificationPermission() = edit { it[Keys.askedNotifications] = true }
    suspend fun setInboxClearedAt(ts: Long) = edit { it[Keys.inboxClearedAt] = ts }
    suspend fun setMapStreams(mode: String) = edit { it[Keys.mapStreams] = mode }
    suspend fun setPaletteRecent(list: List<String>) = edit { it[Keys.paletteRecent] = list.joinToString("\n") }
    suspend fun setStartMode(wire: String) = edit { it[Keys.startMode] = wire }
    suspend fun setDrawerGroup(by: GroupBy, chat: Boolean) = edit { it[if (chat) Keys.drawerGroupChat else Keys.drawerGroup] = by.wire }
    suspend fun setDrawerSort(sort: SortBy, chat: Boolean) = edit { it[if (chat) Keys.drawerSortChat else Keys.drawerSort] = sort.wire }
    suspend fun setDrawerShow(show: ShowFilter, chat: Boolean) = edit { it[if (chat) Keys.drawerShowChat else Keys.drawerShow] = show.wire }
    suspend fun setUpdateSkipped(version: String) = edit { it[Keys.updateSkipped] = version }
    suspend fun setUpdateAtStartup(on: Boolean) = edit { it[Keys.updateAtStartup] = on }
    suspend fun setSwitchBrief(on: Boolean) = edit { it[Keys.switchBrief] = on }
    suspend fun setToolPictures(on: Boolean) = edit { it[Keys.toolPictures] = on }
    suspend fun setShowSpeed(on: Boolean) = edit { it[Keys.showSpeed] = on }

    suspend fun setLogos(v: String) = edit { it[Keys.logos] = v }

    suspend fun setNextLook(v: String?) = edit { p ->
        p.remove(Keys.nextLook)
        if (v != null) p[Keys.nextLook] = v
    }

    suspend fun setNextPack(v: String?) = edit { p ->
        p.remove(Keys.nextPack)
        if (v != null) p[Keys.nextPack] = v
    }

    suspend fun setDensity(v: String) = edit { it[Keys.density] = v }

    suspend fun setMotion(v: String) = edit { it[Keys.motion] = v }
    suspend fun setWrap(prose: Boolean, on: Boolean) = edit { it[if (prose) Keys.wrapProse else Keys.wrapCode] = on }
    suspend fun setDrawDiagrams(on: Boolean) = edit { it[Keys.drawDiagrams] = on }
    suspend fun setPanelFolded(keys: Set<String>) = edit { it[Keys.panelFolded] = keys }
    suspend fun setPanelCollapsed(on: Boolean) = edit { it[Keys.panelCollapsed] = on }

    /** All conversations' List options; Reset puts every one back. */
    suspend fun setAllView(group: String, sort: SortBy, pinned: Boolean, archived: Boolean) = edit { p ->
        p[Keys.allGroup] = group
        p[Keys.allSort] = sort.wire
        p[Keys.allPinned] = pinned
        p[Keys.allArchived] = archived
    }

    /** A hunt's own place and model; the shared picks go with Code's. Never a repository (a hunt starts in a folder). */
    suspend fun setHuntDefaults(d: CodeDefaults) = edit { p ->
        if (d.model != null) p[Keys.huntModel] = d.model else p.remove(Keys.huntModel)
        if (d.device != null) p[Keys.huntDevice] = d.device else p.remove(Keys.huntDevice)
        if (d.cwd != null) p[Keys.huntCwd] = d.cwd else p.remove(Keys.huntCwd)
        if (d.cwdDevice != null) p[Keys.huntCwdDevice] = d.cwdDevice else p.remove(Keys.huntCwdDevice)
        p[Keys.codePermission] = d.permissionMode.wire
        p[Keys.codeUltra] = d.ultra
        if (d.thinking != null) p[Keys.codeThinking] = d.thinking.wire else p.remove(Keys.codeThinking)
    }

    suspend fun setChatDefaults(d: ChatDefaults) = edit { p ->
        if (d.model != null) p[Keys.chatModel] = d.model else p.remove(Keys.chatModel)
        p[Keys.chatWeb] = d.webSearch
        p[Keys.chatMemory] = d.memory
        if (d.thinking != null) p[Keys.chatThinking] = d.thinking.wire else p.remove(Keys.chatThinking)
    }

    suspend fun setCodeDefaults(d: CodeDefaults) = edit { p ->
        if (d.agent != null) p[Keys.codeAgent] = d.agent else p.remove(Keys.codeAgent)
        if (d.model != null) p[Keys.codeModel] = d.model else p.remove(Keys.codeModel)
        if (d.device != null) p[Keys.codeDevice] = d.device else p.remove(Keys.codeDevice)
        if (d.cwd != null) p[Keys.codeCwd] = d.cwd else p.remove(Keys.codeCwd)
        if (d.cwdDevice != null) p[Keys.codeCwdDevice] = d.cwdDevice else p.remove(Keys.codeCwdDevice)
        p[Keys.codePicks] = Start.PICKS_VERSION.toString()
        p[Keys.codePermission] = d.permissionMode.wire
        p[Keys.codeUltra] = d.ultra
        if (d.repo != null) p[Keys.codeRepo] = d.repo else p.remove(Keys.codeRepo)
        if (d.base != null) p[Keys.codeBase] = d.base else p.remove(Keys.codeBase)
        p[Keys.codeWorktree] = d.worktree
        if (d.thinking != null) p[Keys.codeThinking] = d.thinking.wire else p.remove(Keys.codeThinking)
        if (d.assistantModel != null) p[Keys.assistantModel] = d.assistantModel else p.remove(Keys.assistantModel)
    }

    suspend fun notifiedApprovals(): Set<String> = store.data.first()[Keys.notifiedApprovals] ?: emptySet()

    /** The periodic check's result, in one write with what the live connection added meanwhile. */
    suspend fun updateNotifiedApprovals(next: (Set<String>) -> Set<String>) = edit { p -> p[Keys.notifiedApprovals] = next(p[Keys.notifiedApprovals] ?: emptySet()) }

    /** One approval got a notification: the periodic check does not show it again. */
    suspend fun addNotifiedApproval(id: String) = edit { p ->
        // keep the set small: the hub forgets resolved approvals, so old ids never come back
        p[Keys.notifiedApprovals] = ((p[Keys.notifiedApprovals] ?: emptySet()) + id).toList().takeLast(200).toSet()
    }
}
