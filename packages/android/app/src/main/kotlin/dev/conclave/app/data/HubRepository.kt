package dev.conclave.app.data

import android.os.Build
import dev.conclave.client.ConclaveApiException
import dev.conclave.client.ConclaveClient
import dev.conclave.client.ConnectionState
import dev.conclave.client.HubCalls
import dev.conclave.client.HubIdentityException
import dev.conclave.client.HubIdentityGuard
import dev.conclave.client.logic.Imported
import dev.conclave.client.logic.SharedSessions
import dev.conclave.client.logic.SplitSaves
import dev.conclave.client.HubKeys
import dev.conclave.client.LiveEvent
import dev.conclave.client.alertAction
import dev.conclave.client.alerts
import dev.conclave.client.friendInbox
import dev.conclave.client.friends
import dev.conclave.client.projects
import dev.conclave.client.sharedProjects
import dev.conclave.client.receivedShares
import dev.conclave.client.sentShares
import dev.conclave.client.chatInvites
import dev.conclave.client.importOffers
import dev.conclave.client.sharedChats
import dev.conclave.client.chatFolders
import dev.conclave.client.nextTheme
import dev.conclave.client.nextThemeFile
import dev.conclave.client.logic.NextLook
import dev.conclave.client.model.ChatFolder
import dev.conclave.client.model.ChatInviteCard
import dev.conclave.client.model.ImportOffer
import dev.conclave.client.logic.AddressRecovery
import dev.conclave.client.logic.DeepLink
import dev.conclave.client.logic.SignIns
import dev.conclave.client.logic.HubAddress
import dev.conclave.client.logic.HubAddresses
import dev.conclave.client.logic.RemoteWords
import dev.conclave.client.logic.PickerTabs
import dev.conclave.client.me
import dev.conclave.client.updateMe
import dev.conclave.client.model.MePatch
import dev.conclave.client.model.Me
import dev.conclave.client.model.AccountsStatus
import dev.conclave.client.model.AgentDef
import dev.conclave.client.model.AlertAction
import dev.conclave.client.model.AlertItem
import dev.conclave.client.model.ApprovalRequest
import dev.conclave.client.model.ApprovalResponse
import dev.conclave.client.model.Attachment
import dev.conclave.client.model.Device
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.FriendDto
import dev.conclave.client.model.InboxItemDto
import dev.conclave.client.model.ReceivedShareDto
import dev.conclave.client.model.SentShareDto
import dev.conclave.client.model.HubInfo
import dev.conclave.client.model.LimitState
import dev.conclave.client.model.ModelGroup
import dev.conclave.client.model.ModelInfo
import dev.conclave.client.model.PairResponse
import dev.conclave.client.model.Project
import dev.conclave.client.model.QuestionRequest
import dev.conclave.client.model.RemoteStatus
import dev.conclave.client.model.Session
import dev.conclave.client.model.Task
import dev.conclave.client.model.obj
import dev.conclave.client.model.string
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.launch
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean

sealed class AuthState {
    data object Loading : AuthState()
    data object Unpaired : AuthState()
    /** [account] goes up at every sign in and account switch (never a secret): the app's screens start over when it changes. */
    data class Paired(val url: String, val hubName: String?, val account: Int) : AuthState()
}

/** Why the app cannot reach the hub right now, in words that say what to do next. */
sealed class HubProblem {
    abstract val text: String

    /** One line for the banner under a header; [text] has the whole story (Home, Settings). */
    open val short: String get() = text

    /** The hub no longer accepts this phone's token (401): pair again. */
    data class Rejected(override val text: String) : HubProblem()

    /** The hub refused this network (403) or wants a pause (429). */
    data class Refused(override val text: String) : HubProblem()

    /** No saved address answers. [newCode]: the address was a quick tunnel, which never comes back, so scan a new code. */
    data class Lost(override val text: String, val newCode: Boolean) : HubProblem() {
        override val short get() = if (newCode) "Can't reach your hub. Scan a new code from Home." else "Can't reach your hub. Retrying."
    }

    data object NoNetwork : HubProblem() {
        override val text = "No network. Conclave connects again when the phone is back online."
    }

    /**
     * The machine at [address] did not prove the hub's key, so nothing with
     * the token went there. Pick another saved address, or pair again.
     */
    data class NotYourHub(val address: String, override val text: String = HubIdentityException.NOT_YOUR_HUB) : HubProblem() {
        override val short get() = "This address is not your hub."
    }
}

/** After a password login: the hub's fingerprint, shown once to compare with the hub's Settings. */
data class NewSignIn(val hubName: String?, val fingerprint: String)

/**
 * Text and files handed to the app with ACTION_SEND or ACTION_SEND_MULTIPLE.
 * [notes] say which files were left out and why. [to] is where it goes: null
 * while the "Share to" picker asks, [HOME] for a new conversation on Home,
 * else the id of the chat or session whose composer takes it.
 */
data class SharePayload(
    val text: String,
    val attachments: List<Attachment>,
    val notes: List<String> = emptyList(),
    val to: String? = null,
) {
    companion object {
        const val HOME = "home"
    }
}

/**
 * Single source of truth for the hub connection: the paired client, the live
 * WebSocket and small caches every screen shares. Lives as long as the process.
 *
 * The hub can have several addresses (a tunnel, an own URL, the same
 * network). The app saves all of them, follows the hub to a new tunnel
 * address, and when the one in use stops answering moves to the first saved
 * one that does (client logic/Remote.kt).
 */
class HubRepository(
    private val scope: CoroutineScope,
    private val settings: SettingsStore,
    private val tokens: SecureTokenStore,
    /** False while the phone has no network: the live connection waits instead of retrying into nothing. */
    private val online: StateFlow<Boolean> = MutableStateFlow(true),
    /** Ticks when the phone moves to another network: reconnect at once, the old path may be gone. */
    private val networkChanges: StateFlow<Int> = MutableStateFlow(0),
    /** Where a theme pack's own font files go (the app's cache); null: packs use the faces the app ships. */
    private val packDir: java.io.File? = null,
    /** The composer drafts: each sign in uses its own folder from the moment it is in use. */
    private val drafts: dev.conclave.client.logic.DraftStore? = null,
) : HubCalls {
    val cleartext = CleartextPolicy()
    val http = HttpClients.create(cleartext)
    private val probeHttp = HttpClients.probe(http)

    private val _auth = MutableStateFlow<AuthState>(AuthState.Loading)
    val auth: StateFlow<AuthState> = _auth.asStateFlow()

    private val _client = MutableStateFlow<ConclaveClient?>(null)
    val client: StateFlow<ConclaveClient?> = _client.asStateFlow()

    private val _connection = MutableStateFlow(ConnectionState.CLOSED)
    val connection: StateFlow<ConnectionState> = _connection.asStateFlow()

    // a screen 512 events behind holds the stream up rather than miss a durable one; only streamed text and progress are skipped (runLive)
    private val _events = MutableSharedFlow<EngineEvent>(extraBufferCapacity = 512)

    /** Every live engine event. Resync means "read your chat's newest page again", ConfigUpdated "refetch what you show". */
    val events: SharedFlow<EngineEvent> = _events.asSharedFlow()

    val sessions = MutableStateFlow<List<Session>>(emptyList())
    val approvals = MutableStateFlow<List<ApprovalRequest>>(emptyList())
    val questions = MutableStateFlow<List<QuestionRequest>>(emptyList())
    /** File conflicts and stuck turns (docs/DESIGN.md 28), for the Inbox. */
    val alerts = MutableStateFlow<List<AlertItem>>(emptyList())

    /** When each session last streamed text or ran a tool (this phone's clock): [Session.updatedAt] moves on neither, so a busy task would look quiet. */
    private val lastActive = java.util.concurrent.ConcurrentHashMap<String, Long>()
    fun lastActiveAt(sessionId: String): Long = lastActive[sessionId] ?: 0L

    /** Friends: other owners' hubs (docs/design/FRIENDS.md). A removed friend leaves the list. Empty on a hub without friends. */
    val friends = MutableStateFlow<List<FriendDto>>(emptyList())

    /** Notes from friends, the newest few hundred; a friend's page reads further back. */
    val friendNotes = MutableStateFlow<List<InboxItemDto>>(emptyList())

    /** Shares friends sent this hub, and the ones it sent (phases 2 and 3). */
    val receivedShares = MutableStateFlow<List<ReceivedShareDto>>(emptyList())
    val sentShares = MutableStateFlow<List<SentShareDto>>(emptyList())

    /** Projects shared with friends (the owner's), from GET /api/shared-projects and friend.project; without their items. */
    val sharedProjects = MutableStateFlow<List<dev.conclave.client.model.SharedProjectDto>>(emptyList())

    /** Open offers to import a newly paired computer's chats, for the Inbox (core import/offers.ts). */
    val importOffers = MutableStateFlow<List<ImportOffer>>(emptyList())

    /** Shared chats (docs/design/SHARED-WITH-MEMBERS.md 6): invites waiting, and chats someone else owns that you are in. */
    val chatInvites = MutableStateFlow<List<ChatInviteCard>>(emptyList())
    val sharedChats = MutableStateFlow<List<ChatInviteCard>>(emptyList())
    /** A message search hit to scroll to: (session, message). The chat that shows it clears it. */
    val focusMessage = MutableStateFlow<Pair<String, String>?>(null)
    val limits = MutableStateFlow<List<LimitState>>(emptyList())
    /** GET /api/accounts: route order, state and next call per vendor (Usage, the chat's limits). Null: not read, or a hub or role without it. */
    val accounts = MutableStateFlow<AccountsStatus?>(null)
    /** Counts usage_recorded events, so the Usage page reloads after new calls. */
    val usageRecorded = MutableStateFlow(0)
    val devices = MutableStateFlow<List<Device>>(emptyList())

    /** Projects (folders across devices): the side panel groups sessions by them. Empty on a hub without them. */
    val projects = MutableStateFlow<List<Project>>(emptyList())
    val agents = MutableStateFlow<List<AgentDef>>(emptyList())
    val models = MutableStateFlow<List<ModelGroup>>(emptyList())
    /** The account's pinned models (GET /api/me preferences.pinnedModels), shared by its devices: on top of the model picker. */
    val pinnedModels = MutableStateFlow<List<String>>(emptyList())
    /** GET /api/me: who this token is and their preferences (Start.modeOn reads preferences.modes). Null: not loaded, or a hub from before accounts. */
    val me = MutableStateFlow<Me?>(null)

    /** The owner's chat folders (Next look, NextLook); always empty for anyone the hub does not open Next to. */
    val chatFolders = MutableStateFlow<List<ChatFolder>>(emptyList())

    /** The Next look's theme pack (r8 DESIGN 4.11): GET /api/next/themes/<pack>; null until loaded, or on a hub without packs (the built-in table paints). */
    val nextPack = MutableStateFlow<dev.conclave.client.logic.NativePack?>(null)
    /** The pack's own UI face as files by weight (400, 600), when it ships a ttf or otf; empty otherwise. */
    val nextPackFonts = MutableStateFlow<Map<Int, java.io.File>>(emptyMap())

    init {
        // the look for the first frame of the next start, kept for this hub only; a member or Classic clears it
        scope.launch {
            me.filterNotNull().collect { m ->
                settings.setNextLook(NextLook.cache(settings.state.value?.hubUrl, NextLook.shown(m)))
                if (!NextLook.allowed(m)) chatFolders.value = emptyList()
                val want = NextLook.shown(m)?.let { dev.conclave.client.logic.ThemePack.idOf(NextLook.prefs(m)) }
                if (want == null) {
                    nextPack.value = null
                    nextPackFonts.value = emptyMap()
                } else if (want != nextPack.value?.id) {
                    loadPack(want)
                }
            }
        }
    }

    /**
     * Fetch the pack and keep it for the next start. Any failure (a hub without
     * packs, an invalid pack, offline) keeps what paints now: the kept pack or
     * the built-in palette table. Never an error line: the look is not work.
     */
    private fun loadPack(id: String) = scope.launch {
        val c = _client.value ?: return@launch
        val g = accountOf(c) ?: return@launch
        val pack = runCatching { c.nextTheme(id) }.getOrNull() ?: return@launch
        if (!gate.publish(g) { nextPack.value = pack }) return@launch
        settings.setNextPack(dev.conclave.client.logic.ThemePack.cache(settings.state.value?.hubUrl, pack))
        put(g, runCatching { packFonts(c, pack) }.getOrDefault(emptyMap())) { nextPackFonts.value = it }
    }

    /** The ui role's face files at 400 and 600, downloaded once per pack rev. */
    private suspend fun packFonts(c: ConclaveClient, pack: dev.conclave.client.logic.NativePack): Map<Int, java.io.File> {
        val dir = packDir ?: return emptyMap()
        val family = pack.fonts.roles["ui"]?.family ?: return emptyMap()
        return listOf(400, 600).mapNotNull { w ->
            val path = dev.conclave.client.logic.ThemePack.fontFile(pack, family, w) ?: return@mapNotNull null
            val f = java.io.File(dir, "${pack.id}-${pack.rev}-" + path.substringAfterLast('/'))
            if (!f.exists()) {
                dir.mkdirs()
                val tmp = java.io.File(dir, f.name + ".part")
                tmp.writeBytes(c.nextThemeFile(pack.id, path, pack.rev))
                tmp.renameTo(f)
            }
            w to f
        }.toMap()
    }
    val tasks = MutableStateFlow<List<Task>>(emptyList())
    val hubInfo = MutableStateFlow<HubInfo?>(null)
    val lastError = MutableStateFlow<String?>(null)

    /**
     * When the lists above were last known good: the last full load, or the
     * moment the live connection dropped. Null until the hub first answered,
     * so an offline Home can say it cannot tell rather than "nothing".
     */
    val syncedAt = MutableStateFlow<Long?>(null)

    /** Remote access on the hub (GET /api/remote, remote.updated). Null until read, or from a hub without it. */
    val remote = MutableStateFlow<RemoteStatus?>(null)

    /** Why the hub cannot be reached, when it cannot. */
    val problem = MutableStateFlow<HubProblem?>(null)

    /** A password login just worked: the hub's fingerprint to show once. */
    val newSignIn = MutableStateFlow<NewSignIn?>(null)

    /** Bumped by [retry]: the live connection starts over at once. */
    private val retries = MutableStateFlow(0)

    /** The address in use changed by itself (a new tunnel, a fallback): a line for the screen to show once. */
    private val _moved = MutableSharedFlow<String>(extraBufferCapacity = 4)
    val moved: SharedFlow<String> = _moved.asSharedFlow()

    /** The owner's first name from hub config ui.name; Home greets them with it. */
    val ownerName = MutableStateFlow<String?>(null)

    /** Limit percent from config ui.limitWarn: at or over it a limit shows on Home (amber). */
    val limitWarn = MutableStateFlow(70)

    /** Limit percent from config ui.limitFault: at or over it the near-limit line shows over the composer. */
    val limitFault = MutableStateFlow(90)

    /** Deep link or shortcut waiting to be handled by the UI. */
    val pendingLink = MutableStateFlow<DeepLink?>(null)
    val pendingShare = MutableStateFlow<SharePayload?>(null)

    /** The app is on screen. The socket reports it to the hub (presence), and notifications stay quiet. */
    val visible = MutableStateFlow(false)

    private val holders = MutableStateFlow(0)

    /** Screens that show the Map: while any does, the socket asks for map.delta events. */
    private val mapWatchers = MutableStateFlow(0)
    private val mapWanted = MutableStateFlow(false)

    @Volatile
    private var lastSeq = 0L

    /** The sign in in use ([AuthState.Paired.account]): a reply for an older one is dropped. */
    private val gate = dev.conclave.client.logic.SignInGate()
    private val account: Int get() = gate.current

    /** The sign in [c] works for, while it is still the client in use; null once another took over. */
    private fun accountOf(c: ConclaveClient): Int? {
        val g = gate.current
        // reset() lets go of the client before it moves the gate: read in this order, a stale client never gets the new one
        return g.takeIf { _client.value === c }
    }

    /** Shows [v] through [write] only while the sign in [g] is in use; a switch never lands between the check and the write. */
    private fun <T> put(g: Int, v: T, write: (T) -> Unit) {
        gate.publish(g) { write(v) }
    }

    private val recovery = AddressRecovery(::answers)

    val deviceName: String
        get() = listOf(Build.MANUFACTURER, Build.MODEL)
            .filter { !it.isNullOrBlank() }
            .joinToString(" ")
            .ifBlank { "Android" }

    fun start() {
        // what the app reports about itself goes to the hub's log files (client ClientLogs.kt, docs/DESIGN.md 33)
        dev.conclave.client.ClientLogs.startFor(scope, dev.conclave.app.BuildConfig.VERSION_NAME, "Android ${Build.VERSION.RELEASE}") { _client.value }
        scope.launch {
            settings.state.filterNotNull().collect { cleartext.allowedHosts = it.cleartextHosts.map { h -> h.lowercase() }.toSet() }
        }
        scope.launch {
            settings.dropRetired()
            loadPairing()
        }
        scope.launch {
            combine(_client, holders.map { it > 0 }.distinctUntilChanged(), online, networkChanges, retries) { c, wanted, up, _, _ -> Triple(c, wanted, up) }
                .collectLatest { (c, wanted, up) ->
                    when {
                        c == null || !wanted -> setConnection(ConnectionState.CLOSED)
                        !up -> {
                            setConnection(ConnectionState.CLOSED)
                            problem.value = HubProblem.NoNetwork
                        }
                        else -> {
                            if (problem.value == HubProblem.NoNetwork) problem.value = null
                            // a new network: the addresses that failed on the old one get a fresh try
                            recovery.reset()
                            runLive(c)
                        }
                    }
                }
        }
    }

    private suspend fun loadPairing() {
        val s = settings.current()
        cleartext.allowedHosts = s.cleartextHosts.map { it.lowercase() }.toSet()
        val url = s.hubUrl
        val token = if (url != null) tokens.load() else null
        if (url != null && token != null) {
            drafts?.use(token)
            _client.value = newClient(url, token, guard(tokens.loadHubKey()))
            _auth.value = AuthState.Paired(url, s.hubName, account)
        } else {
            drafts?.use(null)
            _auth.value = AuthState.Unpaired
        }
    }

    /**
     * The identity checks for one pairing, shared by its clients as the
     * address changes. A hub paired before identity keeps the first key it
     * proves (trust on first use).
     */
    private fun guard(key: String?): HubIdentityGuard = HubIdentityGuard(
        pinnedKey = key,
        onPinned = { id -> tokens.saveHubKey(id.publicKey) },
        onMismatch = { e -> problem.value = HubProblem.NotYourHub(e.address, e.message ?: HubIdentityException.NOT_YOUR_HUB) },
    )

    /** Every client checks signatures with Tink (Android has no Ed25519 in java.security before 14). */
    private fun newClient(url: String, token: String?, guard: HubIdentityGuard?): ConclaveClient =
        ConclaveClient(url, token, http, identity = guard, verifier = TinkEd25519)

    /** For background entry points (receivers, workers, the service) that may run in a cold process. */
    suspend fun awaitClient(): ConclaveClient? {
        auth.first { it !is AuthState.Loading }
        return _client.value
    }

    /**
     * The Map is open: the socket asks the hub for map.delta events (again
     * after every reconnect) until the returned function is called.
     */
    fun watchMap(): () -> Unit {
        mapWatchers.update { it + 1 }
        mapWanted.value = true
        val released = AtomicBoolean(false)
        return {
            if (released.compareAndSet(false, true)) {
                val left = mapWatchers.updateAndGet { it - 1 }
                if (left <= 0) mapWanted.value = false
            }
        }
    }

    /** Keep the WebSocket open while the returned function has not been called. */
    fun acquireLive(): () -> Unit {
        holders.update { it + 1 }
        val released = AtomicBoolean(false)
        return { if (released.compareAndSet(false, true)) holders.update { it - 1 } }
    }

    /**
     * Pair with a code. [address] is the code's best address; when it cannot
     * be reached (a tunnel still starting, a phone on the hub's Wi-Fi without
     * internet), the QR code's other addresses are tried in order. A wrong or
     * expired code stops at once: each code works one time. With the QR
     * code's [fingerprint], each address proves it is that hub before the code
     * goes there; another machine stops pairing.
     */
    suspend fun pair(address: HubAddress, code: String, alts: List<String> = emptyList(), fingerprint: String? = null): PairResponse {
        // public plain http needs the owner's yes (the pairing screen asks); private networks do not
        val allowHost = if (address.needsWarning) address.host.lowercase() else null
        if (allowHost != null) cleartext.allowedHosts = cleartext.allowedHosts + allowHost
        val candidates = listOf(address.url) + alts.mapNotNull { HubAddress.parse(it) }.filterNot { it.needsWarning }.map { it.url }
        val (url, res) = HubAddresses.firstAnswer(HubAddresses.dedupe(candidates)) { u ->
            newClient(u, null, null).pair(code.trim(), deviceName, "android", fingerprint)
        }
        signedIn(url, res, allowHost, proven = fingerprint != null)
        return res
    }

    /**
     * Log in with the hub's password, the backup to a pairing code. The client
     * refuses plain http to a public address before sending. There is no
     * fingerprint to check against, so the reply's key is kept and its
     * fingerprint shown once ([newSignIn]) to compare with the hub's Settings.
     * [account] is the person's name on a hub with several people
     * (docs/design/ACCOUNTS.md); left out, the owner's password.
     */
    suspend fun login(address: HubAddress, password: String, account: String? = null): PairResponse {
        val res = newClient(address.url, null, null).login(password, deviceName, "android", account)
        signedIn(address.url, res, allowHost = null, proven = false)
        HubKeys.fingerprint(res.identity?.publicKey)?.let { newSignIn.value = NewSignIn(res.hub.name.ifBlank { null }, it) }
        return res
    }

    /** A pairing or a login worked: keep the token, the hub's key and its addresses, and use them. */
    private suspend fun signedIn(url: String, res: PairResponse, allowHost: String?, proven: Boolean) {
        val saved = HubAddresses.atPairing(url, res.addresses)
        val key = res.identity?.publicKey?.takeIf { HubKeys.rawKey(it) != null }
        tokens.save(res.token, key)
        settings.setPairing(url, saved, res.hub.name.ifBlank { null }, res.clientId.ifBlank { null }, allowHost)
        val guard = guard(key)
        // the code's fingerprint just proved this address: no second check before the first request
        if (proven && key != null) guard.trust(url)
        // a pairing over another one (Settings, Scan code) lets go of all the last one showed, as a switch does
        reset()
        recovery.reset()
        drafts?.use(res.token)
        hubInfo.value = res.hub
        _client.value = newClient(url, res.token, guard)
        _auth.value = AuthState.Paired(url, res.hub.name.ifBlank { null }, account)
    }

    /** The other sign ins this phone keeps (Your account, Accounts on this phone), newest first. */
    val saved = MutableStateFlow<List<SignIns.Saved>>(emptyList())

    suspend fun loadSaved() {
        saved.value = tokens.loadSaved()
    }

    /** The sign in in use, as a kept one; null when there is none. */
    private suspend fun current(): SignIns.Saved? {
        val s = settings.current()
        val url = s.hubUrl ?: return null
        val token = tokens.load() ?: return null
        val m = me.value
        return SignIns.Saved(url, s.hubAddresses, s.hubName, s.clientId, token, tokens.loadHubKey(), m?.id, m?.let { it.displayName?.ifBlank { null } ?: it.name })
    }

    private suspend fun putSaved(list: List<SignIns.Saved>) {
        tokens.saveSaved(list)
        saved.value = list
    }

    /** Add account: the sign in in use is kept, and the pairing screen comes for the next one (web addAccount). */
    suspend fun addAccount() {
        current()?.let { putSaved(SignIns.keep(tokens.loadSaved(), it)) }
        unpair()
    }

    /** Use a kept sign in; the one in use is kept in its place (web switchAccount). */
    suspend fun switchTo(s: SignIns.Saved) {
        val rest = tokens.loadSaved().filterNot { SignIns.same(it, s) }
        putSaved(current()?.let { SignIns.keep(rest, it) } ?: rest)
        tokens.save(s.token, s.hubKey)
        settings.clearPairing()
        // shortcut: a kept sign in to plain http on a public address needs the pairing screen's yes again; switching does not carry it
        settings.setPairing(s.url, s.addresses, s.hubName, s.clientId, null)
        reset()
        drafts?.use(s.token)
        _client.value = newClient(s.url, s.token, guard(s.hubKey))
        _auth.value = AuthState.Paired(s.url, s.hubName, account)
    }

    /**
     * Sign out here (web signOut): the hub ends this app's token, the phone
     * forgets it, and the next kept sign in opens, else the pairing screen.
     */
    suspend fun signOutHere() {
        val id = settings.current().clientId
        if (id != null) runCatching { _client.value?.revokeApp(id) }
        val next = tokens.loadSaved().firstOrNull()
        unpair()
        if (next != null) switchTo(next)
    }

    suspend fun unpair() {
        tokens.clear()
        settings.clearPairing()
        reset()
        _auth.value = AuthState.Unpaired
    }

    /** Everything read from the hub in use is let go. */
    private fun reset() {
        _client.value = null
        newSignIn.value = null
        lastSeq = 0
        // waits for a reply's write in progress; every later one for the last sign in is dropped
        gate.next()
        drafts?.use(null)
        sessions.value = emptyList()
        approvals.value = emptyList()
        questions.value = emptyList()
        alerts.value = emptyList()
        friends.value = emptyList()
        friendNotes.value = emptyList()
        receivedShares.value = emptyList()
        sentShares.value = emptyList()
        sharedProjects.value = emptyList()
        importOffers.value = emptyList()
        chatInvites.value = emptyList()
        sharedChats.value = emptyList()
        limits.value = emptyList()
        accounts.value = null
        devices.value = emptyList()
        projects.value = emptyList()
        agents.value = emptyList()
        models.value = emptyList()
        pinnedModels.value = emptyList()
        me.value = null
        chatFolders.value = emptyList()
        nextPack.value = null
        nextPackFonts.value = emptyMap()
        // another hub or account starts in Classic until its /api/me says otherwise
        scope.launch {
            settings.setNextLook(null)
            settings.setNextPack(null)
        }
        tasks.value = emptyList()
        hubInfo.value = null
        syncedAt.value = null
        remote.value = null
        problem.value = null
        ownerName.value = null
    }

    /** Runs [block] with the paired client. Throws when not paired. */
    override suspend fun <T> api(block: suspend (ConclaveClient) -> T): T {
        val c = _client.value ?: throw IOException("Not paired with a hub")
        return block(c)
    }

    // ------------------------------------------------------------ addresses

    /** GET /api/health at [url], without the token. */
    private suspend fun answers(url: String): Boolean = try {
        ConclaveClient(url, null, probeHttp).health().ok
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        false
    }

    /** Use [url] from now on, with the same token. Missed events replay from the last seq. */
    private suspend fun switchTo(url: String) {
        val c = _client.value ?: return
        if (HubAddresses.same(c.baseUrl, url)) return
        val token = c.token ?: return
        settings.setHubUrl(url)
        problem.value = null
        recovery.reset()
        // the same pairing: the same pinned key, and the new address proves it before the first request
        _client.value = newClient(url, token, c.identity)
        // the same sign in at a new address: the screens stay
        _auth.value = (auth.value as? AuthState.Paired)?.copy(url = url) ?: AuthState.Paired(url, null, account)
        _moved.tryEmit(url)
    }

    /** Try the hub again now (Home's retry): the live connection starts over without waiting. */
    fun retry() {
        recovery.reset()
        retries.update { it + 1 }
    }

    /**
     * The owner picked another saved address (the identity screen). It proves
     * the hub's key before anything with the token goes there.
     */
    fun useAddress(url: String) {
        scope.launch {
            problem.value = null
            switchTo(url)
            retry()
        }
    }

    /** The hub's remote access status: keep its address list, and follow it to a new tunnel address. */
    private fun onRemote(s: RemoteStatus, from: ConclaveClient) {
        // another sign in's addresses never land in this one's settings
        val g = accountOf(from) ?: return
        put(g, s) { remote.value = it }
        val list = HubAddresses.fromStatus(s)
        scope.launch {
            if (list.isNotEmpty() && account == g) settings.setHubAddresses(list)
            val next = HubAddresses.moveTo(from.baseUrl, s) ?: return@launch
            // the new tunnel can take a few seconds to answer everywhere; the old one serves for 20 more
            val until = System.currentTimeMillis() + 15_000
            while (System.currentTimeMillis() < until && !answers(next)) delay(2_000)
            if (_client.value === from) switchTo(next)
        }
    }

    /** A screen changed remote access (PUT /api/remote and friends): keep the reply like a remote.updated. */
    fun remoteChanged(s: RemoteStatus) {
        val c = _client.value ?: return
        onRemote(s, c)
    }

    /** The address this phone uses now. */
    val currentUrl: String? get() = _client.value?.baseUrl

    /** Quiet: an older hub (404) or a member (403) has no accounts list, and limits still show without it. */
    suspend fun loadAccounts(c: ConclaveClient? = _client.value) {
        if (c == null) return
        val g = accountOf(c) ?: return
        try {
            put(g, c.accounts()) { accounts.value = it }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
        }
    }

    private suspend fun loadRemote(c: ConclaveClient) {
        try {
            onRemote(c.remote(), c)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // an older hub has no /api/remote: keep the addresses from pairing
        }
    }

    /** The socket closed: is the hub still at this address, at another saved one, or gone? */
    private fun recover(c: ConclaveClient) {
        scope.launch {
            if (!online.value || _client.value !== c) return@launch
            val saved = settings.current().hubAddresses
            when (val o = recovery.recover(c.baseUrl, saved)) {
                AddressRecovery.Outcome.Fine -> if (problem.value is HubProblem.Lost) problem.value = null
                AddressRecovery.Outcome.Later -> Unit
                is AddressRecovery.Outcome.Move -> if (_client.value === c) switchTo(o.url)
                is AddressRecovery.Outcome.Lost -> if (_client.value === c && problem.value !is HubProblem.Rejected && problem.value !is HubProblem.NotYourHub) {
                    problem.value = HubProblem.Lost(lostText(c.baseUrl, saved, o.newCode), o.newCode)
                }
            }
        }
    }

    private fun lostText(current: String, saved: List<String>, newCode: Boolean): String {
        if (newCode) return "Can't reach your hub. Its quick tunnel address changes when the hub restarts. Once the hub is on, open Settings, Remote access there and scan the new code."
        val all = (saved + current).mapNotNull { HubAddress.parse(it) }
        if (all.isNotEmpty() && all.all { it.isPrivate }) {
            return "Can't reach your hub. This phone reaches it only on the hub's network. Turn on remote access on the hub to connect from anywhere."
        }
        return "Can't reach your hub at ${HubAddresses.host(current)}. Check that it is running. Conclave keeps trying."
    }

    // ------------------------------------------------------------ live events

    private fun setConnection(state: ConnectionState) {
        // the data was live up to now; from here it is the last known state
        if (_connection.value == ConnectionState.OPEN && state != ConnectionState.OPEN) syncedAt.value = System.currentTimeMillis()
        _connection.value = state
    }

    private suspend fun runLive(c: ConclaveClient): Unit = coroutineScope {
        // what the socket brings lands only while c's sign in is in use
        val g = accountOf(c) ?: return@coroutineScope
        c.live(
            startSeq = lastSeq,
            active = visible,
            backoffMs = { a -> if (visible.value) ConclaveClient.defaultBackoff(a) else ConclaveClient.backgroundBackoff(a) },
            // the Map kept in the background shows nothing: no map.delta until it is on screen again (it loads then, MapViewModel)
            map = combine(mapWanted, visible) { m, v -> m && v }.stateIn(this, SharingStarted.Eagerly, mapWanted.value && visible.value),
            // in the background no chat shows: no streamed text or progress, notices and replies still come
            sessions = visible.map { if (it) null else emptySet<String>() }.stateIn(this, SharingStarted.Eagerly, if (visible.value) null else emptySet()),
        ).collect { ev ->
            when (ev) {
                is LiveEvent.Status -> {
                    setConnection(ev.state)
                    when (ev.state) {
                        ConnectionState.OPEN -> {
                            if (problem.value !is HubProblem.NoNetwork) problem.value = null
                            if (lastSeq == 0L) launch { refreshAll(c) } else launch { loadRemote(c) }
                        }
                        ConnectionState.CLOSED -> recover(c)
                        ConnectionState.CONNECTING -> Unit
                    }
                }
                is LiveEvent.Event -> {
                    val e = ev.envelope.event
                    if (gate.publish(g) { apply(e, c, this@coroutineScope) }) {
                        // streamed text and progress may be skipped for a slow screen (the message's update carries it); everything else waits
                        if (e is EngineEvent.MessageDelta || e is EngineEvent.ToolProgress) _events.tryEmit(e) else _events.emit(e)
                        // the next connect replays from here: only past what every screen was handed
                        put(g, ev.envelope.seq) { if (it > lastSeq) lastSeq = it }
                    }
                }
                // no event seen yet: the next connect still replays what it missed
                is LiveEvent.Hello -> put(g, ev.seq) { if (lastSeq == 0L) lastSeq = it }
                is LiveEvent.Resync -> {
                    launch { refreshAll(c) }
                    // open chats replace their history (a rewind or delete may be among what was missed); other screens read again
                    _events.emit(EngineEvent.Resync())
                    _events.emit(EngineEvent.ConfigUpdated())
                    // only once both were handed over: cancelled before, the next connect hears resync again
                    put(g, ev.seq) { lastSeq = it }
                }
                is LiveEvent.Rejected -> {
                    val text = RemoteWords.refusal(ev.status, ev.message, ev.retryAfterSeconds)
                    problem.value = if (ev.status == 401) HubProblem.Rejected(text) else HubProblem.Refused(text)
                }
                // nothing with the token went there: say so, with another address or pairing again as the way out
                is LiveEvent.NotYourHub -> problem.value = HubProblem.NotYourHub(ev.address, ev.message)
            }
        }
    }

    /** [live] is the socket's scope: what an event starts ends with it, so nothing lands after a switch. */
    private fun apply(e: EngineEvent, c: ConclaveClient, live: CoroutineScope) {
        when (e) {
            is EngineEvent.SessionCreated -> putSession(e.session)
            is EngineEvent.SessionUpdated -> putSession(e.session)
            is EngineEvent.SessionDeleted -> {
                lastActive.remove(e.sessionId)
                sessions.update { list -> list.filterNot { it.id == e.sessionId } }
            }
            is EngineEvent.MessageDelta, is EngineEvent.ToolStarted, is EngineEvent.ToolProgress, is EngineEvent.ToolCompleted -> e.sessionKey?.let { lastActive[it] = System.currentTimeMillis() }
            is EngineEvent.ApprovalRequested -> approvals.update { list -> list.filterNot { it.id == e.approval.id } + e.approval }
            is EngineEvent.ApprovalResolved -> approvals.update { list -> list.filterNot { it.id == e.id } }
            is EngineEvent.QuestionAsked -> questions.update { list -> list.filterNot { it.id == e.question.id } + e.question }
            is EngineEvent.QuestionAnswered -> questions.update { list -> list.filterNot { it.id == e.id } }
            is EngineEvent.AlertRaised -> alerts.update { list -> list.filterNot { it.id == e.alert.id } + e.alert }
            is EngineEvent.AlertCleared -> alerts.update { list -> list.filterNot { it.id == e.id } }
            is EngineEvent.LimitUpdated -> limits.update { list -> list.filterNot { it.key == e.limit.key } + e.limit }
            is EngineEvent.UsageRecorded -> usageRecorded.update { it + 1 }
            is EngineEvent.DeviceUpdated -> {
                devices.update { list -> list.filterNot { it.id == e.device.id } + e.device }
                // the hub device's name is the hub's name everywhere ("homelab · online")
                if (e.device.id == "local" && e.device.name.isNotBlank()) hubInfo.update { it?.copy(name = e.device.name) }
            }
            is EngineEvent.DeviceDeleted -> devices.update { list -> list.filterNot { it.id == e.deviceId } }
            is EngineEvent.ProjectUpdated -> projects.update { list -> list.filterNot { it.id == e.project.id } + e.project }
            is EngineEvent.ChatFoldersUpdated -> if (NextLook.allowed(me.value)) chatFolders.value = e.folders
            is EngineEvent.ThemesUpdated -> NextLook.shown(me.value)?.let { NextLook.prefs(me.value) }?.let { dev.conclave.client.logic.ThemePack.idOf(it) }?.takeIf { it in e.ids }?.let { loadPack(it) }
            is EngineEvent.TaskUpdated -> tasks.update { list -> list.filterNot { it.id == e.task.id } + e.task }
            is EngineEvent.TaskDeleted -> tasks.update { list -> list.filterNot { it.id == e.taskId } }
            is EngineEvent.RemoteUpdated -> onRemote(e.remote, c)
            is EngineEvent.FriendUpdated -> {
                val was = friends.value.firstOrNull { it.id == e.friend.id }
                putFriend(e.friend)
                // a friend's read mark moved, here or on another device: the share cards' read flags follow it
                if (was != null && (was.readAt != e.friend.readAt || was.unreadShares != e.friend.unreadShares)) live.launch { accountOf(c)?.let { g -> load { put(g, c.receivedShares()) { receivedShares.value = it } } } }
                // they accepted our request, or we accepted theirs on another device: the knot ties by their name
                if (was?.isPending == true && e.friend.isActive) FriendMoments.friendAdded(e.friend.id)
            }
            is EngineEvent.FriendMessage -> putFriendNote(e.message)
            is EngineEvent.FriendShare -> {
                putReceivedShare(e.share)
                // a share came in, or a new revision of one: its card ties the rope in
                if (e.change == "received" || e.change == "updated") FriendMoments.shareArrived(e.share.id)
            }
            is EngineEvent.FriendShareSent -> putSentShare(e.share)
            is EngineEvent.FriendProject -> putSharedProject(e.project, gone = e.change == "forgotten")
            is EngineEvent.ImportOffered -> importOffers.update { list -> list.filterNot { it.device == e.device } + listOfNotNull(e.offer) }
            is EngineEvent.ConfigUpdated -> live.launch { refreshCatalog(c) }
            else -> Unit
        }
    }

    // ------------------------------------------------------------ refresh

    suspend fun refreshAll() {
        _client.value?.let { refreshAll(it) }
    }

    /** After a key or plan change (Settings, Providers and Subscriptions): the models, agents and who I am again. */
    suspend fun refreshCatalog() {
        _client.value?.let { refreshCatalog(it) }
    }

    private suspend fun refreshAll(c: ConclaveClient): Unit = coroutineScope {
        // every reply lands only while c's sign in is in use: one for the account before a switch is dropped
        val g = accountOf(c) ?: return@coroutineScope
        launch {
            load {
                // the main list first; the imported and delegated groups keep what they showed until theirs land
                val top = c.topLevelSessions(archived = false)
                put(g, top) { t ->
                    sessions.update { prev -> SharedSessions.mainFirst(t, prev, sharedChats.value.map { it.chatId }.toSet()) }
                    syncedAt.value = System.currentTimeMillis()
                }
                // imported chats not continued yet sit archived in a group of their own (client logic/Imported.kt)
                val imported = async { runCatching { c.listSessions(archived = true, tag = "imported", limit = 1000) }.getOrDefault(emptyList()).filter { Imported.inImported(it) } }
                // delegated work has a group of its own; other children load with their parent (ChatViewModel)
                val delegated = async { runCatching { c.listSessions(archived = false, tag = "delegated", limit = 200) }.getOrDefault(emptyList()) }
                // only the groups: a chat made or deleted live since the main list landed stays as it is
                put(g, delegated.await() + imported.await()) { groups -> sessions.update { prev -> SharedSessions.groupsLanded(groups, prev) } }
            }
        }
        launch { load { put(g, c.approvals()) { approvals.value = it } } }
        launch { load { put(g, c.questions()) { questions.value = it } } }
        launch { load { put(g, c.alerts()) { alerts.value = it } } }
        // friends and shares: a hub without them answers 404, which is not an error here
        launch { optional { put(g, c.friends().filterNot { it.isRemoved }) { friends.value = it } } }
        launch { optional { put(g, c.friendInbox()) { friendNotes.value = it } } }
        launch { optional { put(g, c.receivedShares()) { receivedShares.value = it } } }
        launch { optional { put(g, c.sentShares()) { sentShares.value = it } } }
        // the owner's only, as the web's ownerOnly: a member's hub answers 403, never an error line
        launch { runCatching { c.sharedProjects() }.onSuccess { put(g, it) { v -> sharedProjects.value = v } } }
        // as the web's settle(): a hub or role without offers has none, never an error line
        launch { runCatching { c.importOffers() }.onSuccess { put(g, it) { v -> importOffers.value = v } } }
        launch { reloadSharedChats(c) }
        launch { load { put(g, c.limits()) { limits.value = it } } }
        launch { loadAccounts(c) }
        launch { load { put(g, c.devices()) { devices.value = it } } }
        launch { optional { put(g, c.projects()) { projects.value = it } } }
        launch { load { put(g, c.tasks()) { tasks.value = it } } }
        launch { load { put(g, c.info()) { hubInfo.value = it } } }
        launch { loadRemote(c) }
        launch { refreshCatalog(c) }
    }

    /** The shared-chat lists again (after an accept here or elsewhere); each shared chat's session is fetched so it can open. */
    suspend fun reloadSharedChats() {
        _client.value?.let { reloadSharedChats(it) }
    }

    private suspend fun reloadSharedChats(c: ConclaveClient) {
        val g = accountOf(c) ?: return
        // as the web's settle(): a hub without shared chats has no group, never an error line
        runCatching { c.chatInvites() }.onSuccess { put(g, it) { v -> chatInvites.value = v } }
        val shared = runCatching { c.sharedChats() }.getOrNull() ?: return
        put(g, shared) { sharedChats.value = it }
        for (x in shared) if (sessions.value.none { it.id == x.chatId }) runCatching { c.getSession(x.chatId) }.getOrNull()?.let { put(g, it) { s -> putSession(s) } }
    }

    private suspend fun refreshCatalog(c: ConclaveClient): Unit = coroutineScope {
        val g = accountOf(c) ?: return@coroutineScope
        launch { load { put(g, c.agents()) { agents.value = it } } }
        launch { load { put(g, c.models()) { models.value = it } } }
        // a hub from before pins (or before accounts) has none: the picker shows no Pinned
        launch {
            optional {
                val m = c.me()
                put(g, m) {
                    me.value = it
                    pinnedModels.value = it.preferences.pinnedModels
                }
                if (NextLook.allowed(m)) put(g, c.chatFolders()) { chatFolders.value = it }
            }
        }
        // config changes (config.updated) can rename the owner too
        launch {
            load {
                val ui = c.config().config.obj("ui")
                put(g, ui) {
                    ownerName.value = it?.string("name")?.trim()?.ifBlank { null }
                    limitWarn.value = (it?.get("limitWarn") as? kotlinx.serialization.json.JsonPrimitive)?.content?.toDoubleOrNull()?.toInt() ?: 70
                    limitFault.value = (it?.get("limitFault") as? kotlinx.serialization.json.JsonPrimitive)?.content?.toDoubleOrNull()?.toInt() ?: 90
                }
            }
        }
    }

    /** Like [load], for a feature an older hub does not have: a 404 or 501 leaves the list as it is. */
    private suspend fun optional(block: suspend () -> Unit) {
        try {
            block()
        } catch (e: ConclaveApiException) {
            if (e.status != 404 && e.status != 501) lastError.value = if (e.status == 401) "The hub rejected this device. Pair again." else e.message
        } catch (e: IOException) {
            lastError.value = e.message ?: "Network error"
        } catch (_: kotlinx.serialization.SerializationException) {
            // a newer hub's shape: keep what the app shows
        }
    }

    private suspend fun load(block: suspend () -> Unit) {
        try {
            block()
        } catch (e: ConclaveApiException) {
            lastError.value = if (e.status == 401) "The hub rejected this device. Pair again." else e.message
        } catch (e: IOException) {
            lastError.value = e.message ?: "Network error"
        } catch (e: kotlinx.serialization.SerializationException) {
            lastError.value = "Unexpected reply from the hub"
        }
    }

    // ------------------------------------------------------------ helpers used by several screens

    /** Pin or unpin a model: at once on screen, then on the hub (PATCH /api/me pinnedModels); a refusal puts the old list back. */
    fun togglePin(ref: String) {
        val c = _client.value ?: return
        val g = accountOf(c) ?: return
        val before = pinnedModels.value
        val next = PickerTabs.togglePin(before, ref)
        pinnedModels.value = next
        scope.launch {
            try {
                c.updateMe(MePatch(pinnedModels = next))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // a refusal after a switch leaves the next account's pins alone
                put(g, before) {
                    pinnedModels.value = it
                    lastError.value = e.message ?: "Could not save the pin"
                }
            }
        }
    }

    private val splitSaves = SplitSaves()

    /**
     * Side by side: at once on screen, then on the hub (PATCH /api/me splitView), one at a time
     * with the client of the pairing that made the pick (web saveSplit). A refusal puts back what
     * the hub took, only for that pairing's newest pick (SplitSaves).
     */
    fun saveSplit(ids: List<String>) {
        val m = me.value ?: return
        val c = _client.value ?: return
        // the token names the pairing: a new address keeps it, another account changes it
        val pairing = c.token ?: return
        val n = splitSaves.begin(pairing, m.preferences.splitView)
        me.value = m.copy(preferences = m.preferences.copy(splitView = ids))
        scope.launch {
            val ok = try {
                splitSaves.inTurn { c.updateMe(MePatch(splitView = ids)) }
                true
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                lastError.value = e.message ?: "Could not save Side by side"
                false
            }
            splitSaves.end(n, pairing, ids, ok, _client.value?.token)?.let { back ->
                me.value?.let { now -> me.value = now.copy(preferences = now.preferences.copy(splitView = back)) }
            }
        }
    }

    /** What the hub knows about a model ref, or null. */
    fun modelInfo(ref: String?): ModelInfo? =
        if (ref.isNullOrBlank()) null else models.value.flatMap { it.models }.firstOrNull { it.fullRef == ref }

    /** Puts a session into the shared list (an event, or one the app just changed or created); an archived one leaves it. */
    fun putSession(s: Session) {
        sessions.update { list ->
            val rest = list.filterNot { it.id == s.id }
            if (s.archived && !Imported.inImported(s)) rest else rest + s
        }
    }

    /**
     * Answers an approval. False when the hub no longer holds it (it expired, or its
     * turn ended or was stopped): the card goes all the same and the open ones are refetched.
     */
    suspend fun resolveApproval(id: String, response: ApprovalResponse): Boolean {
        val taken = try {
            api { it.resolveApproval(id, response) }
            true
        } catch (e: ConclaveApiException) {
            if (e.status != 404 && e.status != 409) throw e
            false
        }
        approvals.update { list -> list.filterNot { it.id == id } }
        if (!taken) try {
            val before = approvals.value.map { it.id }.toSet()
            val fresh = api { it.approvals() }
            // one asked while the list was on its way stays; one answered meanwhile stays gone
            approvals.update { cur -> fresh.filter { f -> f.id !in before || cur.any { it.id == f.id } } + cur.filter { c -> c.id !in before && fresh.none { it.id == c.id } } }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // the list refreshes on the next sync
        }
        return taken
    }

    /**
     * Answers a question. False when the hub no longer holds it (its turn was stopped or
     * interrupted, or the hub restarted): the card goes all the same and the open ones are refetched.
     */
    suspend fun answerQuestion(id: String, answers: Map<String, String>): Boolean {
        val taken = try {
            api { it.answerQuestion(id, answers) }
            true
        } catch (e: ConclaveApiException) {
            if (e.status != 404 && e.status != 409) throw e
            false
        }
        questions.update { list -> list.filterNot { it.id == id } }
        if (!taken) try {
            val before = questions.value.map { it.id }.toSet()
            val fresh = api { it.questions() }
            // one asked while the list was on its way stays; one answered meanwhile stays gone
            questions.update { cur -> fresh.filter { f -> f.id !in before || cur.any { it.id == f.id } } + cur.filter { c -> c.id !in before && fresh.none { it.id == c.id } } }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // the list refreshes on the next sync
        }
        return taken
    }

    /** A friend changed (an event, or a call's answer). A removed one leaves the list. */
    fun putFriend(f: FriendDto) {
        friends.update { list -> list.filterNot { it.id == f.id } + listOfNotNull(f.takeUnless { it.isRemoved }) }
    }

    /** A friend left: their notes stay on the hub, but nothing of them is listed here. */
    fun dropFriend(id: String) {
        friends.update { list -> list.filterNot { it.id == id } }
    }

    fun putFriendNote(n: InboxItemDto) {
        friendNotes.update { list -> (list.filterNot { it.id == n.id } + n).sortedBy { it.receivedAt }.takeLast(500) }
    }

    fun putReceivedShare(s: ReceivedShareDto) {
        receivedShares.update { list -> list.filterNot { it.id == s.id } + s }
    }

    /** Keep the list's entry current (without items); [gone] drops it. */
    fun putSharedProject(p: dev.conclave.client.model.SharedProjectDto, gone: Boolean = false) {
        sharedProjects.update { list -> list.filterNot { it.id == p.id } + listOfNotNull(if (gone) null else p.copy(items = emptyList())) }
    }

    fun putSentShare(s: SentShareDto) {
        sentShares.update { list -> list.filterNot { it.id == s.id } + s }
    }

    /** Fetch the share cards again: their read flags follow the friend's read mark. */
    suspend fun reloadReceivedShares() {
        val c = _client.value ?: return
        optional { receivedShares.value = c.receivedShares() }
    }

    /** Stop or Keep waiting on a stuck turn, Dismiss a file conflict; the row leaves at once. */
    suspend fun actOnAlert(id: String, action: AlertAction) {
        api { it.alertAction(id, action) }
        alerts.update { list -> list.filterNot { it.id == id } }
    }
}
