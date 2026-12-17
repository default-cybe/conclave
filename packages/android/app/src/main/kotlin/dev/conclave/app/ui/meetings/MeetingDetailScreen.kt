@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.meetings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import dev.conclave.client.ConclaveApiException
import dev.conclave.client.logic.ListenWords
import dev.conclave.client.logic.MeetingRecord
import dev.conclave.client.model.Session
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.HubViewModel
import dev.conclave.app.ui.common.KeyValue
import dev.conclave.app.ui.common.LoadingBox
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.MarkdownText
import dev.conclave.app.ui.common.MessagesEffect
import dev.conclave.app.ui.common.Segmented
import dev.conclave.app.ui.common.StateWordText
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.outlineButtonBorder
import dev.conclave.app.ui.common.outlineButtonColors
import dev.conclave.app.ui.common.rememberNow
import dev.conclave.app.ui.common.solidButtonColors
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.cancelPrep
import dev.conclave.client.deleteMeeting
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.Meetings
import dev.conclave.client.logic.PrepExtras
import dev.conclave.client.meeting
import dev.conclave.client.meetingDetail
import dev.conclave.client.meetingNotes
import dev.conclave.client.meetingPrep
import dev.conclave.client.meetingToChat
import dev.conclave.client.meetingTranscript
import dev.conclave.client.meetingCalendar
import dev.conclave.client.armMeeting
import dev.conclave.client.answerNow
import dev.conclave.client.cancelAnswer
import android.content.Context
import dev.conclave.client.endMeeting
import dev.conclave.client.prepExtra
import dev.conclave.client.model.MeetingNotes
import dev.conclave.client.model.MeetingTranscript
import dev.conclave.client.model.SessionKind
import dev.conclave.client.model.TextBlock
import dev.conclave.client.saveMeetingToMemory
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.Meeting
import dev.conclave.client.model.MeetingInput
import dev.conclave.client.model.PrepView
import dev.conclave.client.model.SteeringPreset
import dev.conclave.client.revertPrep
import dev.conclave.client.savePrep
import dev.conclave.client.startPrep
import dev.conclave.client.steeringPresets
import dev.conclave.client.updateMeeting
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.longOrNull

class MeetingDetailViewModel(hub: HubRepository, private val id: String) : HubViewModel(hub) {
    val meeting = MutableStateFlow<Meeting?>(null)
    val prep = MutableStateFlow<PrepView?>(null)
    val notes = MutableStateFlow<MeetingNotes?>(null)
    val transcript = MutableStateFlow(MeetingTranscript())
    /** The answers' text, by message id, from the meeting's session. */
    val answerText = MutableStateFlow<Map<String, String>>(emptyMap())
    /** 11.3.2: the linked calendar event's new start, when it moved from the meeting's. */
    val moved = MutableStateFlow<Long?>(null)
    val presets = MutableStateFlow<List<SteeringPreset>>(emptyList())
    val error = MutableStateFlow<String?>(null)
    /** "Also include chats": its writes in order, before Prepare. */
    private val extras = PrepExtras { ids -> hub.api { it.prepExtra(id, ids) } }

    init {
        load()
        viewModelScope.launch { presets.value = runCatching { hub.api { it.steeringPresets() } }.getOrElse { emptyList() } }
        viewModelScope.launch {
            hub.events.collect { e ->
                when (e) {
                    // shortcut: the phone has no segment or answer events, so the record reloads on each update; add them if a live view is wanted
                    is EngineEvent.MeetingUpdated -> if (e.meeting.id == id) {
                        val was = meeting.value?.status
                        show(e.meeting)
                        loadRecord(e.meeting)
                        if (was != e.meeting.status && e.meeting.status == "ended") loadNotes()
                    }
                    is EngineEvent.MeetingPrep -> if (e.meetingId == id) {
                        val was = prep.value?.state
                        prep.value = (prep.value ?: PrepView()).copy(state = e.state, progress = e.progress)
                        // finished, failed or paused for an OK: the draft, the error or the estimate come with GET
                        if (was != e.state && !Meetings.prepRunning(e.state)) loadPrep()
                    }
                    is EngineEvent.ConfigUpdated -> load()
                    else -> Unit
                }
            }
        }
    }

    fun load() {
        viewModelScope.launch {
            try {
                val (m, t) = hub.api { it.meetingDetail(id) }
                meeting.value = m
                error.value = null
                if (m.status == "ended" && notes.value == null) loadNotes()
                checkMoved(m)
                showRecord(m, t)
            } catch (e: Exception) {
                error.value = errorText(e)
            }
        }
        loadPrep()
    }

    private fun loadNotes() {
        viewModelScope.launch { notes.value = runCatching { hub.api { it.meetingNotes(id) } }.getOrNull() }
    }

    /** The transcript and the answers with their text (web useMeeting). */
    private fun loadRecord(m: Meeting) {
        viewModelScope.launch {
            val t = runCatching { hub.api { it.meetingTranscript(id) } }.getOrNull() ?: return@launch
            showRecord(m, t)
        }
    }

    private suspend fun showRecord(m: Meeting, t: MeetingTranscript) {
        val before = transcript.value.answers
        transcript.value = t
        // the session is read again only when an answer's text can have changed
        if (m.sessionId.isBlank() || !Meetings.answersChanged(before, t.answers, answerText.value.keys)) return
        // a failed read keeps the text shown
        val msgs = try {
            hub.api { it.messages(m.sessionId) }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return
        }
        answerText.value = msgs.associate { msg -> msg.id to msg.content.filterIsInstance<TextBlock>().joinToString("") { it.text } }
    }

    private fun checkMoved(m: Meeting) {
        val event = m.calendarEventId
        val start = m.scheduledAt.takeIf { m.status == "scheduled" }
        if (event == null || start == null) return
        viewModelScope.launch {
            val day = 24 * 60 * 60_000L
            val e = runCatching { hub.api { it.meetingCalendar(start - 7 * day, start + 7 * day) } }.getOrNull()?.firstOrNull { it.id == event }
            moved.value = e?.start?.takeIf { it != start && it > System.currentTimeMillis() }
        }
    }

    /** "Move": the meeting to the event's new start. */
    fun moveTo(at: Long) = action {
        meeting.value = hub.api { it.updateMeeting(id, MeetingInput(scheduledAt = at)) }
        moved.value = null
    }

    fun keepTime() {
        moved.value = null
    }

    /** "Start now": ready for the desktop app to listen. */
    fun arm() = action { meeting.value = hub.api { it.armMeeting(id) } }

    /** Listen on this device; made at the first tap, so nothing touches the mic before. */
    var listener: MeetingListener? = null
        private set

    fun listen(context: Context) {
        val m = meeting.value ?: return
        val l = listener ?: MeetingListener(hub, id, context.applicationContext, viewModelScope).also { listener = it }
        viewModelScope.launch {
            l.start(m)
            runCatching { hub.api { it.meeting(id) } }.onSuccess { meeting.value = it }
        }
    }

    /** The meeting as the hub has it; ended or failed elsewhere, the panel goes and so does the mic. */
    private fun show(m: Meeting) {
        meeting.value = m
        if (ListenWords.over(m.status)) listener?.closeAll()
    }

    fun pauseListening() {
        viewModelScope.launch { listener?.pause() }
    }

    /** Answer now on what was said last, or the typed [question]; [onDone] once the hub took it. */
    fun ask(question: String, onDone: () -> Unit) = action {
        hub.api { it.answerNow(id, question) }
        onDone()
    }

    fun cancelAnswer(answerId: String) = action { hub.api { it.cancelAnswer(id, answerId) } }

    /** The answers stream in while the meeting runs: the record reloads every 2 s, every 10 s paused (iPad MeetingLivePanel poll). One read at a time. */
    suspend fun pollLive() {
        while (true) {
            val m = meeting.value ?: return
            if (m.status != "live" && m.status != "paused" && listener?.phase?.value != MeetingListener.Phase.LISTENING) return
            delay(Meetings.pollMs(m.status))
            // out of sight nothing reads: the poll waits for the app to come back
            hub.visible.first { it }
            // the meeting and its record come in one GET, and the next poll waits for this one
            runCatching { hub.api { it.meetingDetail(id) } }.onSuccess { (meet, t) ->
                show(meet)
                showRecord(meet, t)
            }.onFailure {
                // deleted elsewhere
                if ((it as? ConclaveApiException)?.status == 404) listener?.closeAll()
            }
        }
    }

    fun end() = action {
        val l = listener
        meeting.value = if (l != null) l.end() ?: hub.api { it.meeting(id) } else hub.api { it.endMeeting(id) }
    }

    override fun onCleared() {
        listener?.closeAll()
        super.onCleared()
    }

    /** "Also include chats": the ticked list goes to the hub at once (web ExtraChats). */
    fun setExtra(ids: List<String>) {
        prep.value = prep.value?.copy(extra = ids)
        action {
            try {
                extras.set(ids)
            } catch (e: Exception) {
                // the ticks go back to what the hub has
                prep.value = prep.value?.copy(extra = extras.confirmed)
                throw e
            }
        }
    }

    suspend fun findChats(q: String) = runCatching { hub.api { it.listSessions(kind = SessionKind.CHAT, search = q, limit = 8) } }.getOrElse { emptyList() }

    // a 0.4.51 hub has no prep route: the tab says it cannot prepare there
    private fun loadPrep() {
        viewModelScope.launch {
            prep.value = runCatching { hub.api { it.meetingPrep(id) } }.onSuccess { extras.confirmed = it.extra }.getOrElse { PrepView(state = "none", error = errorText(it)) }
        }
    }

    fun prepare(approve: Boolean = false) = action {
        // after every tick in "Also include chats" reached the hub
        extras.after { hub.api { it.startPrep(id, approve) } }
        prep.value = (prep.value ?: PrepView()).copy(state = "queued", error = null)
    }

    fun cancelPrep() = action {
        hub.api { it.cancelPrep(id) }
        loadPrep()
    }

    fun savePrep(markdown: String, onDone: () -> Unit = {}) = action("Saved") {
        prep.value = hub.api { it.savePrep(id, markdown) }
        onDone()
    }

    fun revertPrep() = action("Back to the draft") {
        hub.api { it.revertPrep(id) }
        loadPrep()
    }

    fun saveSteering(text: String, preset: String?, length: String) = action("Saved") {
        meeting.value = hub.api { it.updateMeeting(id, MeetingInput(steering = text.trim(), steeringPreset = preset, answerLength = length)) }
    }

    /** The notes as one memory; a second tap finds the same one (core meeting saveToMemory). */
    fun saveToMemory() = action("Saved to memory") { meeting.value = hub.api { it.saveMeetingToMemory(id) } }

    /** A new chat or code session ([to]), or a message in chat [sessionId], with the meeting's prep, notes and transcript; no turn runs until you ask. */
    fun openInChat(to: String = "chat", sessionId: String? = null, onOpen: (Session) -> Unit) = action { onOpen(hub.api { it.meetingToChat(id, to, sessionId) }) }

    fun delete(onDone: () -> Unit) = action {
        hub.api { it.deleteMeeting(id) }
        onDone()
    }
}

private enum class Tab(val label: String) { PREP("Prep"), STEERING("Steering"), DETAILS("Details") }

/**
 * One meeting (docs/design/MEETING-MODE.md 11.7): the status line, then Prep,
 * Steering and Details. Listen on this device (MeetingLivePanel) runs while
 * the page is open.
 */
@Composable
fun MeetingDetailScreen(
    id: String,
    onBack: () -> Unit,
    onEdit: (String) -> Unit,
    onOpenChat: (String) -> Unit = {},
    onOpenSession: (String) -> Unit = onOpenChat,
    onOpenTasks: () -> Unit = {},
    onOpenMemory: () -> Unit = {},
) {
    val hub = LocalAppContainer.current.hub
    val vm: MeetingDetailViewModel = viewModel(key = "meeting:$id") { MeetingDetailViewModel(hub, id) }
    val meeting by vm.meeting.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val snackbar = rememberToasts()
    MessagesEffect(vm.messages, snackbar)
    var deleting by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf(false) }
    val prep by vm.prep.collectAsStateWithLifecycle()
    val m = meeting
    val c = Conclave.colors

    Scaffold(
        topBar = {
            TopBar(
                m?.title?.ifBlank { null } ?: "Meeting",
                onBack = onBack,
                newChat = false,
                actions = {
                    if (m != null) {
                        Box {
                            IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreVert, contentDescription = "More") }
                            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                                DropdownMenuItem(text = { Text("Edit meeting") }, onClick = { menu = false; onEdit(m.id) })
                                if (prep?.edited != null) DropdownMenuItem(text = { Text("Revert to draft") }, onClick = { menu = false; vm.revertPrep() })
                                DropdownMenuItem(text = { Text("Delete", color = c.fault) }, onClick = { menu = false; deleting = true })
                            }
                        }
                    }
                },
            )
        },
        snackbarHost = { ToastHost(snackbar) },
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize().imePadding()) {
            when {
                m == null && error != null -> Column(Modifier.padding(16.dp)) {
                    Text("Could not load the meeting: $error", style = ConclaveType.body, color = c.fault)
                    TextButton(onClick = { vm.load() }) { Text("Retry") }
                }
                m == null -> LoadingBox()
                else -> Body(vm, m, prep, onEdit, { s: Session -> if (s.isChat) onOpenChat(s.id) else onOpenSession(s.id) }, onOpenTasks, onOpenMemory)
            }
        }
    }
    if (deleting) {
        ConfirmDialog(
            title = "Delete this meeting?",
            text = "The transcript, answers, session and its memory entry go. The notes file in the project and its tasks stay.",
            confirmLabel = "Delete",
            destructive = true,
            onConfirm = {
                deleting = false
                vm.delete(onBack)
            },
            onDismiss = { deleting = false },
        )
    }
}

@Composable
private fun Body(
    vm: MeetingDetailViewModel,
    m: Meeting,
    prep: PrepView?,
    onEdit: (String) -> Unit,
    onOpenChat: (Session) -> Unit,
    onOpenTasks: () -> Unit,
    onOpenMemory: () -> Unit,
) {
    val c = Conclave.colors
    val devices by LocalAppContainer.current.hub.devices.collectAsStateWithLifecycle()
    val notes by vm.notes.collectAsStateWithLifecycle()
    val presets by vm.presets.collectAsStateWithLifecycle()
    val at = m.scheduledAt
    val now by rememberNow(at?.let { Meetings.tickMs(it - System.currentTimeMillis()) } ?: 60_000)
    val zone = Meetings.zoneOf(m, null)
    val deviceName: (String) -> String? = { id -> devices.firstOrNull { it.id == id }?.name?.ifBlank { null } }
    var tab by rememberSaveable { mutableStateOf(Tab.PREP) }
    val notHeld = Meetings.notHeld(m, now)

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // "Scheduled · Mon 2 Nov, 10:00 to 11:00 · capstone · MacBook · in 2 days"
        val (word, tone) = Meetings.statusWord(m, now)
        val sub = listOfNotNull(
            at?.let { (if (notHeld) "was " else "") + Meetings.whenWords(it, m.durationMin, zone) },
            Meetings.place(m, deviceName).ifBlank { null },
            at?.takeIf { !notHeld && m.startedAt == null }?.let { Meetings.countdown(it - now, it, zone) },
        ).joinToString(" · ")
        Row {
            StateWordText(word, tone)
            if (sub.isNotBlank()) Text(" · $sub", style = ConclaveType.metaNum, color = c.fg3)
        }
        val moved by vm.moved.collectAsStateWithLifecycle()
        val ahead = m.startedAt == null && m.status in setOf("scheduled", "ready", "preparing") && !notHeld
        val running = m.status == "live" || m.status == "paused"
        var ending by remember { mutableStateOf(false) }
        // 11.3.2: the linked calendar event moved
        moved?.takeIf { m.status == "scheduled" }?.let { to ->
            Column(Modifier.fillMaxWidth().background(c.bgSunk, RoundedCornerShape(8.dp)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("The calendar event moved to ${Meetings.whenWords(to, null, zone)}. Move this meeting too?", style = ConclaveType.body, color = c.fg)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { vm.moveTo(to) }, colors = solidButtonColors(), modifier = Modifier.heightIn(min = 48.dp)) { Text("Move") }
                    TextButton(onClick = { vm.keepTime() }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Keep") }
                }
            }
        }
        when {
            notHeld -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { onEdit(m.id) }, colors = solidButtonColors(), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("Reschedule") }
            }
            // web PrepPanel "Start now" arms it; the live panel listens here or shows the desktop's answers
            m.status == "scheduled" && ahead -> {
                OutlinedButton(onClick = { vm.arm() }, colors = outlineButtonColors(), border = outlineButtonBorder(), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Start now") }
                at?.let {
                    Text("Starts ${Meetings.countdown(it - now, it, zone)}. Ten minutes before, Conclave gets it ready; listen here or in the desktop app's overlay.", style = ConclaveType.meta, color = c.fg3)
                }
                MeetingLivePanel(vm, m, onEnd = { ending = true })
            }
            ahead || running -> MeetingLivePanel(vm, m, onEnd = { ending = true })
            m.status == "failed" && m.error != null -> Text(m.error.orEmpty(), style = ConclaveType.body, color = c.fault)
            m.status == "ending" -> Text("Writing the notes. This page fills in when they are done.", style = ConclaveType.body, color = c.fg2)
        }
        if (!running && m.status != "ending") AfterActions(vm, m, wrapped = notes != null, onOpenChat = onOpenChat, onOpenMemory = onOpenMemory)
        notes?.let { NotesView(m, it, onOpenTasks) }
        if (!ahead) Record(vm)
        Segmented(value = tab, options = Tab.entries.map { it to it.label }, onChange = { tab = it }, modifier = Modifier.fillMaxWidth())
        if (ending) {
            ConfirmDialog(
                title = "End this meeting?",
                text = "Listening stops and Conclave writes the notes.",
                confirmLabel = "End meeting",
                onConfirm = {
                    ending = false
                    vm.end()
                },
                onDismiss = { ending = false },
            )
        }
        when (tab) {
            Tab.PREP -> PrepTab(vm, prep, now, ahead)
            Tab.STEERING -> SteeringTab(vm, m, presets)
            Tab.DETAILS -> DetailsTab(m, zone, deviceName)
        }
    }
}

@Composable
private fun PrepTab(vm: MeetingDetailViewModel, prep: PrepView?, now: Long, ahead: Boolean) {
    val c = Conclave.colors
    var editing by rememberSaveable { mutableStateOf<String?>(null) }
    var compare by rememberSaveable { mutableStateOf("mine") }
    var confirmNew by remember { mutableStateOf(false) }
    if (prep == null) {
        LoadingBox()
        return
    }
    val shown = prep.edited ?: prep.draft
    val text = editing
    when {
        text != null -> {
            OutlinedTextField(
                value = text,
                onValueChange = { editing = it.take(Meetings.PREP_MAX) },
                textStyle = CodeStyle,
                minLines = 12,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { vm.savePrep(text) { editing = null } }, colors = solidButtonColors(), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("Save") }
                OutlinedButton(onClick = { editing = null }, colors = outlineButtonColors(), border = outlineButtonBorder(), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("Cancel") }
            }
            return
        }
        Meetings.prepRunning(prep.state) -> {
            Text(Meetings.progressLine(prep.progress, now), style = ConclaveType.metaNum, color = c.fg2)
            PrepMeter(prep.progress)
            TextButton(onClick = { vm.cancelPrep() }) { Text("Cancel") }
        }
        prep.state == "waiting" -> {
            Text(estimateLine(prep), style = ConclaveType.body, color = c.fg)
            Button(onClick = { vm.prepare(approve = true) }, colors = solidButtonColors(), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Continue") }
            TextButton(onClick = { vm.cancelPrep() }) { Text("Cancel") }
        }
        prep.state == "failed" -> {
            val read = prep.progress?.done?.takeIf { it > 0 }?.let { " ($it chats already read)" }.orEmpty()
            Text("Prep failed: ${prep.error ?: "unknown error"}$read", style = ConclaveType.body, color = c.fault)
            Button(onClick = { vm.prepare() }, colors = solidButtonColors(), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Try again") }
        }
    }
    if (shown == null) {
        if (ahead) ExtraChats(vm, prep.extra)
        if (Meetings.prepRunning(prep.state) || prep.state == "waiting" || prep.state == "failed") return
        Text(
            "Read every chat, the code and your notes on this folder, and write a summary, timeline, evidence, likely questions and a presenting order.",
            style = ConclaveType.body,
            color = c.fg2,
        )
        prep.error?.let { Text(it, style = ConclaveType.meta, color = c.fault) }
        Button(onClick = { vm.prepare() }, colors = solidButtonColors(), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Prepare") }
        return
    }
    // a re-run made a new draft over the owner's edits: his stays in use until he says
    val newOverMine = prep.edited != null && prep.draft != null && (prep.at ?: 0) > (prep.editedAt ?: 0)
    if (newOverMine) {
        Text("A new draft is ready. Your edited version is still the one in use.", style = ConclaveType.body, color = c.warn)
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            TextButton(onClick = { compare = if (compare == "mine") "new" else "mine" }) { Text("Compare") }
            TextButton(onClick = { confirmNew = true }) { Text("Use new draft") }
            // saving his text again stamps it newer than the draft, so the banner goes for good
            TextButton(onClick = { vm.savePrep(prep.edited.orEmpty()) }) { Text("Keep mine") }
        }
        Segmented(value = compare, options = listOf("mine" to "Mine", "new" to "New"), onChange = { compare = it }, modifier = Modifier.fillMaxWidth())
    }
    val sources = prep.sources
    val meta = listOfNotNull(
        (if (prep.edited != null) "Edited" else "Prepared") + ((if (prep.edited != null) prep.editedAt else prep.at)?.let { " ${Format.relative(it, now)}" } ?: ""),
        sources?.let { if (it.sessions == 1) "1 chat" else "${it.sessions} chats" },
        sources?.leftOut?.size?.takeIf { it > 0 }?.let { "$it left out" },
    ).joinToString(" · ")
    Row {
        Text(meta, style = ConclaveType.metaNum, color = c.fg3, modifier = Modifier.weight(1f))
        TextButton(onClick = { editing = shown }) { Text("Edit") }
    }
    MarkdownText(if (newOverMine && compare == "new") prep.draft.orEmpty() else shown)
    if (ahead) ExtraChats(vm, prep.extra)
    if (!Meetings.prepRunning(prep.state)) {
        OutlinedButton(onClick = { vm.prepare() }, colors = outlineButtonColors(), border = outlineButtonBorder(), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Prepare again") }
    }
    if (confirmNew) {
        ConfirmDialog(
            title = "Use the new draft?",
            text = "Your edits are replaced by the new draft.",
            confirmLabel = "Use new draft",
            destructive = true,
            onConfirm = {
                confirmNew = false
                vm.revertPrep()
            },
            onDismiss = { confirmNew = false },
        )
    }
}

/** Save to memory once the notes are written, and Open in chat with its three ways (web AfterActions). */
@Composable
private fun AfterActions(vm: MeetingDetailViewModel, m: Meeting, wrapped: Boolean, onOpenChat: (Session) -> Unit, onOpenMemory: () -> Unit) {
    val c = Conclave.colors
    var menu by remember { mutableStateOf(false) }
    var pick by remember { mutableStateOf(false) }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        if (wrapped) {
            if (m.memoryId != null) {
                TextButton(onClick = onOpenMemory, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("Saved to memory") }
            } else {
                OutlinedButton(onClick = { vm.saveToMemory() }, colors = outlineButtonColors(), border = outlineButtonBorder(), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("Save to memory") }
            }
        }
        Box(Modifier.weight(1f)) {
            OutlinedButton(onClick = { menu = true }, colors = outlineButtonColors(), border = outlineButtonBorder(), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Open in chat") }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                DropdownMenuItem(text = { MenuLine("New chat", "Chat mode") }, onClick = { menu = false; vm.openInChat("chat", onOpen = onOpenChat) })
                DropdownMenuItem(text = { MenuLine("New code session", m.cwd) }, onClick = { menu = false; vm.openInChat("code", onOpen = onOpenChat) })
                HorizontalDivider(color = c.rule)
                DropdownMenuItem(text = { Text("Add to chat...") }, onClick = { menu = false; pick = true })
            }
        }
    }
    if (pick) {
        val sessions by LocalAppContainer.current.hub.sessions.collectAsStateWithLifecycle()
        val list = remember(sessions) { MeetingRecord.recentChats(sessions) }
        AlertDialog(
            onDismissRequest = { pick = false },
            title = { Text("Add to chat") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    Text("The meeting's prep, notes and transcript go into the chat as a message. Nothing runs until you ask.", style = ConclaveType.meta, color = c.fg3)
                    if (list.isEmpty()) Text("No chats yet. Use Open in chat to start one.", style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(top = 8.dp))
                    list.forEach { s ->
                        Row(
                            Modifier.fillMaxWidth().clickable { pick = false; vm.openInChat(sessionId = s.id, onOpen = onOpenChat) }.heightIn(min = 44.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(s.title.ifBlank { "Untitled" }, style = ConclaveType.body, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                            Text(Format.relative(s.updatedAt), style = ConclaveType.metaNum, color = c.fg3, modifier = Modifier.padding(start = 12.dp))
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton(onClick = { pick = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun MenuLine(label: String, detail: String) {
    Column {
        Text(label)
        Text(detail, style = ConclaveType.meta, color = Conclave.colors.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** The notes as sections (web NotesPage): summary, my and others' action items, decisions, open questions, the notes file. */
@Composable
private fun NotesView(m: Meeting, notes: MeetingNotes, onOpenTasks: () -> Unit) {
    val c = Conclave.colors
    // long-press selects and copies, as in a chat reply
    SelectionContainer { Text(notes.summary, style = ConclaveType.body, color = c.fg) }
    val mine = notes.actionItems.filter { it.who == "me" }
    val theirs = notes.actionItems.filter { it.who != "me" }
    if (mine.isNotEmpty()) {
        RecordHeader("My action items", mine.size)
        mine.forEach { a ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(a.what, style = ConclaveType.body, color = c.fg, modifier = Modifier.weight(1f))
                a.due?.let { Text(it, style = ConclaveType.metaNum, color = c.fg3, modifier = Modifier.padding(start = 8.dp)) }
                if (a.taskId != null) TextButton(onClick = onOpenTasks) { Text("Task") }
            }
        }
    }
    if (theirs.isNotEmpty()) {
        RecordHeader("Others' action items", theirs.size)
        theirs.forEach { a -> Text("${a.who}: ${a.what}" + (a.due?.let { ", by $it" } ?: ""), style = ConclaveType.body, color = c.fg2) }
    }
    if (notes.decisions.isNotEmpty()) {
        RecordHeader("Decisions", notes.decisions.size)
        notes.decisions.forEach { Text(it, style = ConclaveType.body, color = c.fg) }
    }
    if (notes.openQuestions.isNotEmpty()) {
        RecordHeader("Open questions", notes.openQuestions.size)
        notes.openQuestions.forEach { Text(it, style = ConclaveType.body, color = c.fg) }
    }
    m.notesPath?.let {
        Text("Notes file: $it", style = ConclaveType.meta, color = c.fg3)
        Text("Add .conclave/ to .gitignore to keep meeting notes out of git.", style = ConclaveType.meta, color = c.fg3)
    }
}

@Composable
private fun RecordHeader(title: String, count: Int?) {
    val c = Conclave.colors
    Column(Modifier.fillMaxWidth().padding(top = 8.dp)) {
        Row {
            Text(title, style = ConclaveType.section, color = c.fg)
            count?.let { Text(" $it", style = ConclaveType.metaNum, color = c.fg3) }
        }
        HorizontalDivider(thickness = 1.dp, color = c.rule2, modifier = Modifier.padding(top = 6.dp))
    }
}

/** The answers given, newest first, with their timings, then the transcript (web MeetingDetail). */
@Composable
private fun Record(vm: MeetingDetailViewModel) {
    val c = Conclave.colors
    val t by vm.transcript.collectAsStateWithLifecycle()
    val text by vm.answerText.collectAsStateWithLifecycle()
    val answers = t.answers.sortedBy { it.createdAt }
    if (answers.isNotEmpty()) {
        RecordHeader("Answers", answers.size)
        MeetingRecord.latencyLine(answers)?.let { Text(it, style = ConclaveType.metaNum, color = c.fg2) }
        answers.asReversed().forEach { a ->
            val p = MeetingRecord.parseAnswer(text[a.messageId].orEmpty())
            Column(Modifier.padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                val state = if (a.state == "done") "" else ", " + (if (a.state == "streaming") "writing" else a.state)
                Text(a.question.ifBlank { "Answer now" } + state, style = ConclaveType.meta, color = if (a.state == "failed") c.fault else c.fg3)
                p.bullets.forEach { Text("\u2022 $it", style = ConclaveType.body, color = c.fg) }
                if (p.rest.isNotBlank()) Text(p.rest, style = ConclaveType.body, color = c.fg)
                p.source?.let { Text("Source: $it", style = ConclaveType.meta, color = c.fg3) }
                MeetingRecord.answerTimings(a)?.let { Text(it, style = ConclaveType.metaNum, color = c.fg3) }
                MeetingRecord.answerSteps(a)?.let { Text(it, style = ConclaveType.metaNum, color = c.fg3) }
            }
        }
    }
    val finals = t.segments.filter { it.final }
    RecordHeader("Transcript", finals.size.takeIf { it > 0 })
    if (finals.isEmpty()) Text("Nothing said yet.", style = ConclaveType.body, color = c.fg3)
    finals.forEach { l ->
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(color = c.fg3)) { append(if (l.channel == "them") "Them:" else "Me:") }
                append(" ${l.text}")
            },
            style = ConclaveType.body,
            color = if (l.channel == "me") c.fg2 else c.fg,
        )
    }
}

/** 11.4.1 "Also include chats": imported claude.ai and ChatGPT chats match only by a tick (web ExtraChats). */
@Composable
private fun ExtraChats(vm: MeetingDetailViewModel, extra: List<String>) {
    val c = Conclave.colors
    val m = vm.meeting.collectAsStateWithLifecycle().value ?: return
    var q by rememberSaveable { mutableStateOf("") }
    var found by remember { mutableStateOf<List<Session>?>(null) }
    val titles = remember { mutableStateMapOf<String, String>() }
    val name = m.title.split(' ', ',').firstOrNull { it.isNotBlank() } ?: Meetings.folderName(m.cwd)
    LaunchedEffect(q, name) {
        if (q.isNotEmpty()) delay(250)
        val l = vm.findChats(q.trim().ifBlank { name })
        found = l
        l.forEach { titles[it.id] = it.title }
    }
    val rows = extra.map { it to (titles[it] ?: "A ticked chat") } + found.orEmpty().filter { it.id !in extra }.map { it.id to it.title }
    RecordHeader("Also include chats", extra.size.takeIf { it > 0 })
    Text("Chats imported from claude.ai or ChatGPT are not on this folder. Tick the ones the prep should read too.", style = ConclaveType.meta, color = c.fg3)
    OutlinedTextField(value = q, onValueChange = { q = it }, placeholder = { Text("Search chats, e.g. $name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
    if (found != null && rows.isEmpty()) Text("No chats match.", style = ConclaveType.meta, color = c.fg3)
    rows.forEach { (id, title) ->
        val on = id in extra
        Row(Modifier.fillMaxWidth().clickable { vm.setExtra(if (on) extra - id else extra + id) }.heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked = on, onCheckedChange = { vm.setExtra(if (it) extra + id else extra - id) })
            Text(title.ifBlank { "Untitled chat" }, style = ConclaveType.body, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** "About 1.4M tokens" from the hub's estimate; the hub's own words when it has no count. */
private fun estimateLine(prep: PrepView): String {
    val tokens = (prep.estimate?.get("tokens") as? JsonPrimitive)?.longOrNull
    return if (tokens != null) "This prep reads about ${Format.tokens(tokens)} tokens. Continue?" else "This prep reads a lot of chats and needs your OK."
}

@Composable
private fun SteeringTab(vm: MeetingDetailViewModel, m: Meeting, presets: List<SteeringPreset>) {
    val c = Conclave.colors
    var text by rememberSaveable(m.id) { mutableStateOf(m.steering.orEmpty()) }
    var preset by rememberSaveable(m.id) { mutableStateOf(m.steeringPreset) }
    var length by rememberSaveable(m.id) { mutableStateOf(m.answerLength) }
    val changed = text.trim() != m.steering.orEmpty().trim() || length != m.answerLength
    SteeringFields(presets, text, preset, length, minLines = 8, onText = { t, p -> text = t; preset = p }, onLength = { length = it })
    if (m.status == "live" || m.status == "paused") Text("Changes apply from the next answer.", style = ConclaveType.meta, color = c.fg3)
    Button(onClick = { vm.saveSteering(text, preset, length) }, enabled = changed, colors = solidButtonColors(), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Save") }
}

@Composable
private fun DetailsTab(m: Meeting, zone: java.time.ZoneId, deviceName: (String) -> String?) {
    val c = Conclave.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        m.scheduledAt?.let { KeyValue("When", Meetings.whenWords(it, m.durationMin, zone) + " (${zone.id})") }
        KeyValue("Device", deviceName(m.device) ?: m.device)
        Text("Folder", style = ConclaveType.meta, color = c.fg3)
        Text(m.cwd, style = CodeStyle, color = c.fg)
        if (!m.agenda.isNullOrBlank()) {
            Text("What it's for", style = ConclaveType.meta, color = c.fg3)
            Text(m.agenda.orEmpty(), style = ConclaveType.body, color = c.fg)
        }
        if (m.scheduledAt != null) {
            val r = Meetings.REMINDERS.filter { it.first in m.reminders }.joinToString(", ") { it.second }
            KeyValue("Reminders", r.ifBlank { "None" })
            KeyValue("Prepare the evening before", if (m.autoPrep) "On" else "Off")
        }
    }
}
