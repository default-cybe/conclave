package dev.conclave.app.ui.conversation

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.content.consume
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.draganddrop.dragAndDropTarget
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.outlined.Close
import androidx.compose.runtime.mutableStateSetOf
import androidx.compose.ui.draganddrop.DragAndDropEvent
import androidx.compose.ui.draganddrop.DragAndDropTarget
import androidx.compose.ui.draganddrop.toAndroidDragEvent
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldDecorator
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.MicOff
import androidx.compose.material.icons.outlined.PhotoCamera
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.TextRange
import kotlinx.coroutines.CancellationException
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.data.Attachments
import dev.conclave.app.ui.chat.rememberVoiceInput
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.ModelPickerSheet
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.rememberNow
import dev.conclave.app.ui.usage.LimitCard
import dev.conclave.app.ui.usage.TickGauge
import dev.conclave.app.ui.usage.limitColor
import dev.conclave.app.ui.usage.limitOf
import dev.conclave.app.ui.motion.SendStopButton
import dev.conclave.app.ui.motion.rim
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.Attach
import dev.conclave.client.logic.ComposerText
import dev.conclave.client.logic.ContextUse
import dev.conclave.client.logic.Locations
import dev.conclave.client.logic.Effort
import dev.conclave.client.logic.Limits
import dev.conclave.client.logic.EffortFollow
import dev.conclave.client.logic.ModelRefs
import dev.conclave.client.logic.NextLook
import dev.conclave.client.model.AccountsStatus
import dev.conclave.client.model.LimitState
import dev.conclave.client.logic.PendingQueue
import dev.conclave.client.logic.ThemePack
import dev.conclave.client.logic.QuietRowFit
import dev.conclave.client.logic.SessionModes
import dev.conclave.client.logic.Slash
import dev.conclave.client.logic.SlashItem
import dev.conclave.client.logic.Start
import dev.conclave.client.model.Attachment
import dev.conclave.client.model.CommandDef
import dev.conclave.client.model.Device
import dev.conclave.client.model.FileContent
import dev.conclave.client.model.FileEntry
import dev.conclave.client.model.ModelEffort
import dev.conclave.client.model.ModelGroup
import dev.conclave.client.model.ThinkingLevel
import dev.conclave.client.motion.RimState
import java.io.File
import kotlinx.coroutines.launch

/**
 * What the composer edits and what it calls. One composer for a new chat,
 * a new Assistant or Code session, an open chat and an open session.
 */
class ComposerModel(
    val draft: String,
    val onDraft: (String) -> Unit,
    val attachments: List<Attachment>,
    val onAttach: (Attachment) -> Unit,
    val onRemove: (Attachment) -> Unit,
    val model: String?,
    val onModel: (String) -> Unit,
    val running: Boolean,
    val busy: Boolean,
    val placeholder: String,
    val onSend: () -> Unit,
    val onStop: () -> Unit,
    /** The Effort levels the model has (ModelInfo.effort); null: the picker has no Effort row. */
    val effort: ModelEffort? = null,
    /** The Effort picked; null runs at [follow]'s level, else the model's default. */
    val effortValue: ThinkingLevel? = null,
    /** What runs with nothing picked: the agent's level (a session). Null for a chat. */
    val follow: EffortFollow? = null,
    /** Null goes back to [follow]'s level. */
    val onEffort: (ThinkingLevel?) -> Unit = {},
    /** Cyber access for a ChatGPT plan model: Default (null) then the model's programs; empty hides the row. */
    val cyberChoices: List<String?> = emptyList(),
    val cyberValue: String? = null,
    val onCyber: (String?) -> Unit = {},
    /** Same model for all work (chat.sameModel): hand-offs run on this model. The switch (model picker and Options) shows only with [onSameModel]; a new conversation holds it for its create call. */
    val sameModel: Boolean = false,
    val onSameModel: ((Boolean) -> Unit)? = null,
    /** Security mode (chat.security). The switch shows only with [onSecurity]. */
    val security: Boolean = false,
    val onSecurity: ((Boolean) -> Unit)? = null,
    /** The light on the composer's edge: live while a reply runs, amber while it waits on you (CHAT-AND-MOTION 1.3). */
    val rim: RimState = RimState.IDLE,
    /** The context ring's numbers; null leaves the ring out. */
    val context: ContextUse? = null,
    /** Usage, from the ring's sheet. */
    val onUsage: (() -> Unit)? = null,
    /** The quiet row's left side: the permission mode (Bypass always), Code's folder and device as one chip. */
    val left: (@Composable RowScope.() -> Unit)? = null,
    /** The Options chip between the model and the ring: style, agent, memory (design review #6), and the conversation's switches it is handed (design review #7). */
    val options: (@Composable RowScope.(turn: TurnOption) -> Unit)? = null,
    /** "+" after Photos, Camera and Files: add-ons only (web search, where Code works). */
    val plus: (@Composable (dismiss: () -> Unit) -> Unit)? = null,
    /** The hub's commands, offered while the message is "/" and part of a name. */
    val commands: List<CommandDef> = emptyList(),
    /** An open conversation's own "/" menu and "@" files; set, it takes the place of [commands]. */
    val slash: SlashModel? = null,
    /** A quiet line under the box ("Starting the session"). */
    val note: String? = null,
    /** Send works with an empty box (an issue picked is the task, web sendEmpty). */
    val sendEmpty: Boolean = false,
    /** Other models this conversation's work runs on: its subagents, Delegate jobs and workflow agents (child sessions). Their families join the limits chip. */
    val planModels: List<String> = emptyList(),
    /** Given in a Code session: Steer (shown while a turn runs and the box has words) adds them to the running turn now (web Composer). */
    val onSteer: (() -> Unit)? = null,
    /** A turn runs or waits on you and the side question is yours to ask: Ask aside shows next to Stop. */
    val askAside: Boolean = false,
    /** /btw answers over the box, each dismissible (web BtwCards). */
    val btws: List<PendingQueue.BtwCard> = emptyList(),
    val onDismissBtw: (String) -> Unit = {},
    /** Sends the hub refused while the box held newer typing, each whole over the box: Send again, Edit (into the box) or dismiss. */
    val unsent: List<PendingQueue.Unsent> = emptyList(),
    val onResend: (PendingQueue.Unsent) -> Unit = {},
    val onEditUnsent: (PendingQueue.Unsent) -> Unit = {},
    val onDropUnsent: (PendingQueue.Unsent) -> Unit = {},
    /** Given in a shared chat: the Just talk switch (send to everyone, no AI reply). */
    val justTalk: Boolean = false,
    val onJustTalk: ((Boolean) -> Unit)? = null,
    /** False while the session waits for a limit to reset: the limit notice says it, not the near-limit line. */
    val headsUp: Boolean = true,
)

/**
 * An open conversation's "/" menu (web chat/Composer.tsx, conversation/ChatComposer.tsx).
 * [sectioned]: a session's, with headings, the top commands and a "Show N
 * more commands" row; else a chat's, every match. [onPick] gets every row
 * but the more row. [browse] lists a folder on a device for "@" files,
 * [device] (the session's) first; [devices] make the device row and
 * [readFile] reads a file picked on another device to attach it.
 */
class SlashModel(
    val items: List<SlashItem>,
    val sectioned: Boolean,
    val onPick: (SlashItem) -> Unit,
    val cwd: String? = null,
    val device: String? = null,
    val browse: (suspend (device: String?, dir: String) -> List<FileEntry>)? = null,
    val devices: List<Device> = emptyList(),
    val readFile: (suspend (device: String, path: String) -> FileContent)? = null,
)

/**
 * The composer (docs/DESIGN.md 40, MOBILE-V2 4), shaped like Claude Code's:
 * one rounded box in the second surface, a hairline round it in light, the
 * text on top (up to six lines), then "+" at the left and the mic and Send
 * at the right; Send folds into Stop while a reply runs. Under the box one
 * quiet row: the permission mode (and Code's folder and device, one chip)
 * at the left, the model with its effort as one picker ("Opus 5.5
 * Medium"), the Options chip (style, agent, memory; design review #6) and
 * the context ring at the right. "+" holds the
 * files and add-ons; "/" lists the hub's commands. The Rim on
 * the box's edge says what the reply is doing.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ChatComposer(
    m: ComposerModel,
    groups: List<ModelGroup>,
    onError: (String) -> Unit,
    modifier: Modifier = Modifier,
    /** Lines the box shows before it grows. */
    minLines: Int = 1,
    /** False while a new chat opens: the box shows but takes no input. */
    enabled: Boolean = true,
) {
    val c = Conclave.colors
    // Next look: the model sits inside the box and usage is one line under it (r7 DESIGN 7.2, 7.3); Classic as before
    val next = dev.conclave.app.ui.theme.LocalNext.current != null
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var plusOpen by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    var contextOpen by remember { mutableStateOf(false) }
    var voiceBase by remember { mutableStateOf("") }
    var cameraUri by remember { mutableStateOf<Uri?>(null) }

    // what is attached now, for files read after the pick (the list grows as each one lands)
    val attached = rememberUpdatedState(m.attachments)
    /** Any number: each that fits under what the hub reads in one message (Attach.refusal) is read. */
    fun add(uris: List<Uri>, typeHint: String? = null) {
        if (uris.isEmpty()) return
        scope.launch {
            var have = attached.value
            for (i in uris.indices) {
                try {
                    val a = Attachments.fromUri(context, uris[i], typeHint)
                    val why = Attach.refusal(have, a)
                    if (why != null) {
                        onError(why)
                        continue
                    }
                    have = have + a
                    m.onAttach(a)
                } catch (e: Exception) {
                    onError(errorText(e))
                }
            }
        }
    }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris -> add(uris) }
    val files = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris -> add(uris) }
    val takePicture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val uri = cameraUri
        if (ok && uri != null) add(listOf(uri))
        cameraUri = null
    }
    fun launchCamera() {
        val dir = File(context.cacheDir, "camera").apply { mkdirs() }
        val file = File(dir, "capture-${System.currentTimeMillis()}.jpg")
        val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
        cameraUri = uri
        takePicture.launch(uri)
    }
    val cameraPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) launchCamera() else onError("Camera permission denied")
    }
    // the field holds its own text so it can take pasted pictures (contentReceiver needs a TextFieldState)
    // not saved UI state: it starts from this chat's draft only, so a sent prompt cannot come back in a new chat (ComposerText)
    val field = remember { TextFieldState(m.draft) }
    val draftNow = rememberUpdatedState(m.draft)
    val onDraftNow = rememberUpdatedState(m.onDraft)
    val sync = remember { ComposerText() }
    LaunchedEffect(field) {
        snapshotFlow { field.text.toString() }.collect { text ->
            if (sync.fieldChanged(text, draftNow.value)) onDraftNow.value(text)
        }
    }
    LaunchedEffect(m.draft) {
        // set from outside: voice, a slash command, cleared after Send, another chat's draft
        sync.draftChanged(m.draft, field.text.toString())?.let { field.setTextAndPlaceCursorAtEnd(it) }
    }
    val voice = rememberVoiceInput(
        onText = { partial -> m.onDraft(listOf(voiceBase, partial).filter { it.isNotBlank() }.joinToString(" ")) },
        onFinal = { final -> m.onDraft(listOf(voiceBase, final).filter { it.isNotBlank() }.joinToString(" ")) },
        onError = onError,
    )
    val listening by voice.listening
    fun startVoice() {
        if (!voice.available) {
            onError("No speech recognizer on this device")
            return
        }
        voiceBase = m.draft
        voice.start()
    }
    val micPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) startVoice() else onError("Microphone permission denied")
    }

    // "/" and part of a name: the commands that match, over the box
    val sl = m.slash
    val query = Start.slashQuery(m.draft)
    // a bare "/" lists the top commands and a row for the rest, so skills show without scrolling
    var allCommands by remember { mutableStateOf(false) }
    LaunchedEffect(query == null) { if (query == null) allCommands = false }
    val phone = LocalConfiguration.current.screenWidthDp < 600
    val slash: List<SlashItem> = when {
        sl == null -> remember(m.draft, m.commands) { Start.slashMatches(m.draft, m.commands).map { SlashItem(it.name, it.description.orEmpty(), it.argumentHint) } }
        query == null -> emptyList()
        sl.sectioned -> Slash.menuList(sl.items, query, allCommands, if (phone) Slash.PHONE_TOP_COMMANDS else Slash.TOP_COMMANDS)
        else -> Slash.chatMatches(sl.items, m.draft)
    }
    // "@" files: the word before the caret, listed from the device picked in the row, the session's at first (each folder read once)
    val browse = sl?.browse
    val atQuery = if (slash.isEmpty() && browse != null) Slash.atQuery(field.text.toString(), field.selection.end) else null
    var atDevice by remember(sl?.device) { mutableStateOf(sl?.device) }
    // another device has no session folder: its home
    val atOther = atDevice != sl?.device
    val atCwd = if (atOther) "~" else sl?.cwd
    val listed = remember { mutableStateMapOf<String, List<FileEntry>>() }
    // why a folder did not list (Slash.browseReason), by the same key
    val failed = remember { mutableStateMapOf<String, String>() }
    var atKey: String? = null
    val fileItems = if (atQuery == null || browse == null) {
        emptyList()
    } else {
        val (dir, needle) = Slash.browseFor(atCwd.orEmpty(), atQuery)
        // keyed by device too: the same folder on another device is read again
        val key = Slash.listKey(atDevice, dir)
        atKey = key
        LaunchedEffect(key) {
            if (key in listed) return@LaunchedEffect
            failed.remove(key)
            listed[key] = try {
                browse(atDevice, dir)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failed[key] = Slash.browseReason(e)
                emptyList()
            }
        }
        Slash.fileMatches(listed[key].orEmpty(), needle)
    }
    val atDevices = sl?.devices.orEmpty()
    // the menu stays open on an empty folder while there is a device to switch to, so the row stays reachable
    val manyDevices = atDevices.count { !Locations.isPhone(it) } > 1
    val atEmpty = when {
        fileItems.isNotEmpty() -> null
        atDevices.firstOrNull { it.id == atDevice }?.online == false -> "Offline"
        else -> atKey?.let { failed[it] } ?: if (atKey?.let { it in listed } == true) "Nothing here matches" else "Reading…"
    }
    /** A file on another device is read and attached, its @word dropped (web Composer.tsx insertFile). */
    fun attachFrom(f: FileEntry) {
        val id = atDevice ?: return
        val read = sl?.readFile ?: return
        Slash.deviceFileRefusal(f.name)?.let { return onError(it) }
        val text = field.text.toString()
        val caret = field.selection.end
        val before = text.substring(0, caret).replace(Regex("@([^\\s@]*)$"), "")
        field.edit {
            replace(0, length, before + text.substring(caret))
            selection = TextRange(before.length)
        }
        val name = atDevices.firstOrNull { it.id == id }?.name?.ifBlank { null } ?: id
        scope.launch {
            try {
                val r = read(id, f.path)
                Slash.deviceFileRefusal(f.name, r.content)?.let { return@launch onError(it) }
                val a = Slash.deviceAttachment(name, f.path, r.content)
                val why = Attach.refusal(attached.value, a)
                if (why != null) return@launch onError(why)
                m.onAttach(a)
                if (r.truncated) onError("${f.name} was cut to its first 200 KB.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                onError(errorText(e))
            }
        }
    }
    // Next: the pack's composer radius (r8 DESIGN 3: 14) and its slot order for the box and the row under it
    val radius = dev.conclave.app.ui.theme.packRadius("composer", 24.dp)
    val shape = RoundedCornerShape(radius)
    val pack = dev.conclave.app.ui.theme.LocalNextPack.current
    val slots = remember(pack) { ThemePack.composer(pack) }

    /** One composer id (ThemePack.KNOWN) as its control; each shows only when it has something to do, as in Classic. */
    @Composable
    fun RowScope.Slot(id: String, card: Boolean = true) {
        when (id) {
            "plus" -> ComposerIcon(Icons.Outlined.Add, "Add files and more", enabled) { plusOpen = true }
            "model" -> {
                val name = ModelRefs.displayName(m.model).ifBlank { "Choose a model" }
                val effort = Effort.words(m.model, m.effortValue, m.effort, m.follow).removePrefix(name).trim()
                // a weight only in the box: the row under it scrolls, where a weight would measure to nothing
                Box(if (card) Modifier.weight(1f) else Modifier) {
                    NextModelChip(
                        m.model, name, effort,
                        onClickLabel = if (m.sameModel) "Choose the model and effort. Same model for all work is on" else "Choose the model and effort",
                        onClick = { picking = true },
                        enabled = enabled,
                        marked = m.sameModel,
                    )
                }
            }
            "steer" -> {
                val steer = m.onSteer
                if (steer != null && m.running && (m.draft.isNotBlank() || m.attachments.isNotEmpty())) {
                    RowWord("Steer", "Add this to the running turn now", enabled && !m.busy, onClick = steer)
                }
            }
            "mic" -> ComposerIcon(if (listening) Icons.Outlined.MicOff else Icons.Outlined.Mic, if (listening) "Stop voice input" else "Voice input", enabled, tint = if (listening) c.signal else c.fg2) {
                if (listening) {
                    voice.stop()
                } else if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    startVoice()
                } else {
                    micPermission.launch(Manifest.permission.RECORD_AUDIO)
                }
            }
            "send" -> SendButton(m)
            "edits" -> m.left?.invoke(this)
            "usage" -> PlanChips(listOfNotNull(m.model) + m.planModels, onUsage = m.onUsage, enabled = enabled, line = true)
            "context" -> m.context?.let { ContextRing(it, onClick = { contextOpen = true }, enabled = enabled) }
            // a side question while the turn runs (/btw)
            "aside" -> if (m.askAside && PendingQueue.showsAskAside(m.draft, m.attachments.size)) {
                RowWord("Ask aside", "Ask a side question. The running turn never sees it", enabled) { m.onDraft(PendingQueue.asideDraft(m.draft)) }
            }
            // "Just talk": your words go to the others and start no AI turn (SHARED-WITH-MEMBERS.md 10.1)
            "talk" -> m.onJustTalk?.let { set ->
                RowWord("Just talk", if (m.justTalk) "On: sends to everyone, no AI reply" else "Send to everyone without an AI reply", enabled, on = m.justTalk) { set(!m.justTalk) }
            }
            "options" -> m.options?.invoke(this, TurnOption(m.cyberChoices, m.cyberValue, m.onCyber, m.sameModel, m.onSameModel, m.security, m.onSecurity))
        }
    }
    // any file dropped on the composer joins like one from Files (tablets, multi-window; web Composer onDrop)
    val activity = LocalActivity.current
    var dropping by remember { mutableStateOf(false) }
    val addNow = rememberUpdatedState(::add)
    val drop = remember {
        object : DragAndDropTarget {
            override fun onEntered(event: DragAndDropEvent) { dropping = true }
            override fun onExited(event: DragAndDropEvent) { dropping = false }
            override fun onEnded(event: DragAndDropEvent) { dropping = false }
            override fun onDrop(event: DragAndDropEvent): Boolean {
                dropping = false
                val e = event.toAndroidDragEvent()
                // another app's files: read access lasts while this drop is handled
                activity?.requestDragAndDropPermissions(e)
                val clip = e.clipData ?: return false
                // a .txt file and dragged words both say text/plain: only file-backed items join
                val uris = (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri?.takeIf { u -> Attach.isFileUri(u.scheme) } }
                addNow.value(uris, null)
                return uris.isNotEmpty()
            }
        }
    }
    Column(
        modifier.fillMaxWidth().navigationBarsPadding().padding(start = 12.dp, end = 12.dp, bottom = 4.dp)
            .dragAndDropTarget(shouldStartDragAndDrop = { ev -> enabled && Attach.isFileDrag(ev.toAndroidDragEvent().clipDescription?.let { d -> (0 until d.mimeTypeCount).map { d.getMimeType(it) } }.orEmpty()) }, target = drop),
    ) {
        if (enabled && slash.isNotEmpty()) {
            SlashMenu(slash, headings = sl?.sectioned == true, onPick = { item ->
                when {
                    item.more != null -> allCommands = true
                    sl == null -> m.onDraft("/" + item.name + " ")
                    else -> sl.onPick(item)
                }
            })
        } else if (enabled && atQuery != null && sl != null && (fileItems.isNotEmpty() || manyDevices)) {
            FileMenu(
                fileItems, atCwd,
                onPick = { f ->
                    if (atOther && f.type == "file") {
                        attachFrom(f)
                    } else {
                        val (next, pos) = Slash.insertFile(field.text.toString(), field.selection.end, f, atCwd)
                        field.edit {
                            replace(0, length, next)
                            selection = TextRange(pos)
                        }
                    }
                },
                top = { DeviceRow(atDevices, sl.device, atDevice, onPick = { atDevice = it }) },
                empty = atEmpty,
                attach = atOther,
            )
        }
        if (m.headsUp) LimitHeadsUp(listOfNotNull(m.model) + m.planModels, onSwitch = { picking = true })
        BtwCards(m.btws, m.onDismissBtw)
        UnsentCards(m)
        Column(
            Modifier
                .fillMaxWidth()
                // the Rim runs on the hairline's middle in light, on the box's edge in dark
                .rim(m.rim, radius = radius, border = if (c.dark) 0.dp else 1.dp)
                .clip(shape)
                .background(c.surface2)
                // no border in dark, a hairline in light; the accent while a file is dragged over
                .then(if (dropping) Modifier.border(1.dp, c.signal, shape) else if (c.dark) Modifier else Modifier.border(1.dp, c.rule, shape))
                .padding(start = 16.dp, end = 6.dp, top = 12.dp, bottom = 6.dp),
        ) {
            // one row that scrolls sideways at a fixed height: the field below stays on screen with 15 files
            AttachmentStrip(m.attachments, onRemove = m.onRemove, modifier = Modifier.padding(end = 10.dp, bottom = 6.dp))
            BasicTextField(
                state = field,
                textStyle = ConclaveType.chat.copy(color = c.fg),
                cursorBrush = SolidColor(c.signal),
                lineLimits = TextFieldLineLimits.MultiLine(minHeightInLines = minLines, maxHeightInLines = maxOf(6, minLines)),
                enabled = enabled,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(end = 10.dp)
                    .heightIn(min = 26.dp)
                    .semantics { contentDescription = m.placeholder }
                    // a hardware keyboard: Ctrl or Cmd+Enter sends, into the running turn when Steer shows (web Composer)
                    .onPreviewKeyEvent { e ->
                        val ready = e.type == KeyEventType.KeyDown && (m.draft.isNotBlank() || m.attachments.isNotEmpty()) && !m.busy
                        val how = if (ready) PendingQueue.keySend(e.key == Key.Enter || e.key == Key.NumPadEnter, e.isCtrlPressed || e.isMetaPressed, m.running, m.onSteer != null) else null
                        when (how) {
                            "steer" -> m.onSteer?.invoke()
                            "send" -> m.onSend()
                        }
                        how != null
                    }
                    // a picture pasted or sent by the keyboard joins like one from Photos; text pastes as text
                    .contentReceiver { content ->
                        val pictures = mutableListOf<Uri>()
                        val desc = content.clipMetadata.clipDescription
                        val clipTypes = (0 until desc.mimeTypeCount).map { desc.getMimeType(it) }
                        val rest = content.consume { item ->
                            val uri: Uri? = item.uri
                            if (uri != null && Attach.isPastedImage(context.contentResolver.getType(uri), clipTypes)) {
                                pictures += uri
                                true
                            } else {
                                false
                            }
                        }
                        // a provider with no type for its picture: the clip's picture type reads it as one
                        add(pictures, clipTypes.firstOrNull { Attach.isPastedImage(it) })
                        rest
                    },
                decorator = TextFieldDecorator { inner ->
                    Box {
                        if (field.text.isEmpty()) Text(m.placeholder, style = ConclaveType.chat, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        inner()
                    }
                },
            )
            // Next: the box holds only its slots (r8 DESIGN 3): "+", the model chip, then Steer, the mic and Send, in the pack's order
            if (next) {
                Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    slots.getValue(ThemePack.CARD_LEFT).forEach { Slot(it) }
                    if ("model" !in slots.getValue(ThemePack.CARD_LEFT) && "model" !in slots.getValue(ThemePack.CARD_RIGHT)) Spacer(Modifier.weight(1f))
                    slots.getValue(ThemePack.CARD_RIGHT).forEach { Slot(it) }
                }
            } else {
                // the box's own row: "+" at the left, the mic and Send at the right (the Tune sheet and the model went under the box)
                Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    ComposerIcon(Icons.Outlined.Add, "Add files and more", enabled) { plusOpen = true }
                    // "Just talk": your words go to the others and start no AI turn (SHARED-WITH-MEMBERS.md 10.1)
                    m.onJustTalk?.let { set ->
                        RowWord("Just talk", if (m.justTalk) "On: sends to everyone, no AI reply" else "Send to everyone without an AI reply", enabled, on = m.justTalk) { set(!m.justTalk) }
                    }
                    if (next) {
                        val name = ModelRefs.displayName(m.model).ifBlank { "Choose a model" }
                        val effort = Effort.words(m.model, m.effortValue, m.effort, m.follow).removePrefix(name).trim()
                        Box(Modifier.weight(1f)) {
                            NextModelChip(
                                m.model, name, effort,
                                onClickLabel = if (m.sameModel) "Choose the model and effort. Same model for all work is on" else "Choose the model and effort",
                                onClick = { picking = true },
                                enabled = enabled,
                                marked = m.sameModel,
                            )
                        }
                    } else {
                        Spacer(Modifier.weight(1f))
                    }
                    // a side question while the turn runs (/btw), next to Stop
                    if (m.askAside && PendingQueue.showsAskAside(m.draft, m.attachments.size)) {
                        RowWord("Ask aside", "Ask a side question. The running turn never sees it", enabled) { m.onDraft(PendingQueue.asideDraft(m.draft)) }
                    }
                    val steer = m.onSteer
                    if (steer != null && m.running && (m.draft.isNotBlank() || m.attachments.isNotEmpty())) {
                        RowWord("Steer", "Add this to the running turn now", enabled && !m.busy, onClick = steer)
                    }
                    ComposerIcon(if (listening) Icons.Outlined.MicOff else Icons.Outlined.Mic, if (listening) "Stop voice input" else "Voice input", enabled, tint = if (listening) c.signal else c.fg2) {
                        if (listening) {
                            voice.stop()
                        } else if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                            startVoice()
                        } else {
                            micPermission.launch(Manifest.permission.RECORD_AUDIO)
                        }
                    }
                    SendButton(m)
                }
            }
        }
        // Next: one slim row under the box (r8 DESIGN 3): Edits and usage at the left, Ask aside, Just talk, Options and the ring (last) at the right
        if (next) {
            Row(Modifier.fillMaxWidth().heightIn(min = 40.dp).padding(start = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically) { slots.getValue(ThemePack.BOTTOM_LEFT).forEach { Slot(it, card = false) } }
                slots.getValue(ThemePack.BOTTOM_RIGHT).forEach { Slot(it, card = false) }
            }
        } else {
            // the quiet row: the permission mode (and Code's folder) at the left, the model with its effort, Options and the ring at the right
            QuietRow(
                left = m.left,
                right = {
                    if (!next) PlanChips(listOfNotNull(m.model) + m.planModels, onUsage = m.onUsage, enabled = enabled)
                    // the last step to one line: the model takes what is left, never under 96dp
                    val short = LocalQuietLevel.current >= QuietRowFit.MODEL_SHORT
                    if (!next) QuietChip(
                        Effort.words(m.model, m.effortValue, m.effort, m.follow),
                        onClickLabel = if (m.sameModel) "Choose the model and effort. Same model for all work is on" else "Choose the model and effort",
                        onClick = { picking = true },
                        enabled = enabled,
                        strong = true,
                        // room for Options beside it on a narrow phone
                        maxWidth = if (m.options != null) 160.dp else 200.dp,
                        marked = m.sameModel,
                        modifier = if (short) Modifier.weight(1f, fill = false).widthIn(min = 96.dp) else Modifier,
                    )
                    m.options?.invoke(this, TurnOption(m.cyberChoices, m.cyberValue, m.onCyber, m.sameModel, m.onSameModel, m.security, m.onSecurity))
                    val use = m.context
                    if (use != null) ContextRing(use, onClick = { contextOpen = true }, enabled = enabled)
                },
                modifier = Modifier.padding(start = 4.dp),
            )
        }
        val note = m.note
        if (note != null) Text(note, style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(bottom = 4.dp, start = 12.dp))
    }

    if (plusOpen) {
        OptionsSheet("Add", onDismiss = { plusOpen = false }) {
            AddRow(Icons.Outlined.Image, "Photos") {
                plusOpen = false
                photos.launch(PickVisualMediaRequest(mediaType = ActivityResultContracts.PickVisualMedia.ImageOnly))
            }
            AddRow(Icons.Outlined.PhotoCamera, "Camera") {
                plusOpen = false
                if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    launchCamera()
                } else {
                    cameraPermission.launch(Manifest.permission.CAMERA)
                }
            }
            AddRow(Icons.Outlined.AttachFile, "Files") {
                plusOpen = false
                // pictures, PDFs, text and zips: the hub unpacks a zip (core attachments/zip.ts)
                files.launch(Attach.PICKER_TYPES)
            }
            val more = m.plus
            if (more != null) {
                HorizontalDivider(thickness = 1.dp, color = c.rule, modifier = Modifier.padding(vertical = 6.dp))
                more { plusOpen = false }
            }
        }
    }
    val me by LocalAppContainer.current.hub.me.collectAsStateWithLifecycle()
    if (picking) {
        // the Effort row on top, one line: the levels this model has; a model without Effort shows none.
        // under it "Use this model for all subagents" (web ComposerParts.tsx SameModelRow); Cyber access and Security are in Options (design review #7)
        val e = m.effort?.takeIf { Effort.choices(it).isNotEmpty() }
        val same = m.onSameModel
        val header: (@Composable () -> Unit)? = if (e != null || same != null) ({
            Column {
                if (e != null) EffortPicker(e, m.effortValue, m.follow, m.onEffort)
                if (same != null) {
                    val refused = groups.firstNotNullOfOrNull { g -> g.models.firstOrNull { it.ref == m.model } }?.unavailable
                    val why = SessionModes.sameModelRefusal(me?.role == "member", refused, m.sameModel, ModelRefs.displayName(m.model))
                    SwitchRow("Use this model for all subagents", why ?: "Same model for all work", m.sameModel, why == null, same)
                }
            }
        }) else null
        ModelPickerSheet(
            title = if (e != null) "Model and effort" else "Model",
            groups = groups,
            current = m.model,
            onPick = {
                picking = false
                m.onModel(it)
            },
            onDismiss = { picking = false },
            header = header,
        )
    }
    val use = m.context
    if (contextOpen && use != null) ContextSheet(use, onUsage = m.onUsage, onDismiss = { contextOpen = false })
}

/**
 * The chat's limits (#418 owner addendum), left of the model: a 6-tick meter
 * and "5h 42%" for each model family the conversation uses (its model, child
 * sessions, the fallback). On a phone only the tightest shows, with "+N".
 * Warn from config ui.limitWarn, fault from 90%, or warn when the forecast
 * says it fills before it resets. Hidden when no window is known. A tap opens
 * every family with its accounts' limit cards.
 */
@Composable
private fun PlanChips(models: List<String>, onUsage: (() -> Unit)?, enabled: Boolean, line: Boolean = false) {
    val c = Conclave.colors
    val hub = LocalAppContainer.current.hub
    val status by hub.accounts.collectAsStateWithLifecycle()
    val limits by hub.limits.collectAsStateWithLifecycle()
    val warn by hub.limitWarn.collectAsStateWithLifecycle()
    val now by rememberNow(30_000)
    var open by remember { mutableStateOf(false) }
    val s = status ?: return
    val families = remember(models, s) { Limits.chatFamilies(models, s) }
    if (line) {
        // Next look: one line under the box, the tightest account and +N; the same sheet lists every account and who uses it
        val u = NextLook.usage(families, limits) ?: return
        // a phone says "62% left" next to Edits; the sheet has the rest (r8 DESIGN 3)
        val words = if (LocalConfiguration.current.screenWidthDp < 600) NextLook.usageShort(u) else NextLook.usageWords(u, now)
        Row(
            Modifier
                .heightIn(min = 40.dp)
                .padding(start = 4.dp)
                .clip(RoundedCornerShape(10.dp))
                .clickable(enabled = enabled, onClickLabel = "Show limits", role = Role.Button) { open = true }
                .semantics { contentDescription = "Usage: $words" + if (u.more > 0) ", ${u.more} more" else "" }
                .padding(horizontal = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val low = (u.left ?: 100) < 20
            // in the row under the box (r8): a cap, not a weight, since the row's left side scrolls
            Text(words, style = ConclaveType.meta, color = if (low) c.warn else c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 240.dp))
            if (u.more > 0) Text("  +${u.more}", style = ConclaveType.meta, color = c.fg3, maxLines = 1)
        }
    }
    val shown = families.mapNotNull { f -> Limits.familyTightest(f, limits)?.let { f to it } }
    if (!line && shown.isEmpty()) return
    if (!line) PlanChipRow(shown, warn, now, enabled) { open = true }
    if (open) LimitsSheet(families, s, limits, onUsage) { open = false }
}

/** Classic's chips: a 6-tick meter and "5h 42%" per family, the tightest only on a phone. */
@Composable
private fun PlanChipRow(shown: List<Pair<Limits.Family, Limits.Tightest>>, warn: Int, now: Long, enabled: Boolean, onOpen: () -> Unit) {
    val c = Conclave.colors
    val wide = LocalConfiguration.current.screenWidthDp >= 600
    // compact on a narrow row: the bars and "97%" only, the rest is in the sheet
    val short = LocalQuietLevel.current >= QuietRowFit.LIMITS_SHORT
    val chips = if (wide && !short) shown else listOf(shown.maxBy { it.second.used })
    val more = if (short) 0 else shown.size - chips.size
    val about = shown.joinToString(", ") { (f, t) -> "${f.name} ${Limits.chipWords(t)} used" }
    Row(
        Modifier
            .heightIn(min = 40.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, onClickLabel = "Show limits", role = Role.Button, onClick = onOpen)
            .semantics { contentDescription = "Limits: $about" }
            .padding(horizontal = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        chips.forEachIndexed { i, (_, t) ->
            if (i > 0) Spacer(Modifier.width(8.dp))
            val soon = Limits.windowPace(t.window, now).fullAt != null
            val ink = when {
                t.used >= 90 -> c.fault
                t.used >= warn || soon -> c.warn
                else -> c.fg3
            }
            TickGauge(t.used, null, 6, limitColor(t.used, warn = warn), Modifier.width(18.dp).height(8.dp))
            Spacer(Modifier.width(4.dp))
            Text(if (short) "${t.used}%" else Limits.chipWords(t), style = ConclaveType.meta, color = ink, maxLines = 1)
        }
        if (more > 0) Text(" +$more", style = ConclaveType.meta, color = c.fg3, maxLines = 1)
    }
}

/** Every family with its accounts' limit cards and who uses each (this conversation, its subagents, the fallback). */
@Composable
private fun LimitsSheet(families: List<Limits.Family>, s: AccountsStatus, limits: List<LimitState>, onUsage: (() -> Unit)?, onClose: () -> Unit) {
    val c = Conclave.colors
    OptionsSheet("Limits", onDismiss = onClose) {
        families.forEach { f ->
            Text(f.name, style = ConclaveType.rowTitle, color = c.fg, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 2.dp))
            f.accounts.forEach { fa ->
                val role = when (fa.role) {
                    Limits.Role.MAIN -> "This conversation's model"
                    Limits.Role.AGENT -> "Subagents and jobs"
                    Limits.Role.NEXT -> "If this runs out"
                }
                Text(role, style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 6.dp))
                val route = s.now.firstOrNull { it.vendor == fa.account.vendor }
                LimitCard(limitOf(fa.account, limits), fa.account, next = route?.account == fa.account.id, skipped = route?.skipped?.firstOrNull { it.account == fa.account.id }?.reason)
            }
        }
        if (onUsage != null) {
            HorizontalDivider(thickness = 1.dp, color = c.rule, modifier = Modifier.padding(top = 8.dp))
            OptionRow("All limits", null, onClick = {
                onClose()
                onUsage()
            })
        }
    }
}

/** Dismissed near-limit lines, per plan, window and reset, for as long as the app runs (web keeps them in sessionStorage). */
private val headsUpGone = mutableStateSetOf<String>()

/**
 * The near-limit line above the composer (web Notices LimitHeadsUp, spec B
 * #418): a plan the chat uses is at the fault threshold or fills within 30
 * minutes at its pace. Notice style, not boxed. Dismissed until that window
 * resets; at 100% the limit notice takes over.
 */
@Composable
private fun LimitHeadsUp(models: List<String>, onSwitch: () -> Unit) {
    val c = Conclave.colors
    val hub = LocalAppContainer.current.hub
    val status by hub.accounts.collectAsStateWithLifecycle()
    val limits by hub.limits.collectAsStateWithLifecycle()
    val fault by hub.limitFault.collectAsStateWithLifecycle()
    val now by rememberNow(30_000)
    val s = status ?: return
    val families = remember(models, s) { Limits.chatFamilies(models, s) }
    val h = Limits.headsUp(families, limits, fault, now) ?: return
    if (h.key in headsUpGone) return
    Row(Modifier.fillMaxWidth().padding(start = 4.dp, bottom = 6.dp).semantics { liveRegion = LiveRegionMode.Polite }, verticalAlignment = Alignment.CenterVertically) {
        Text(h.text, style = ConclaveType.meta, color = c.warn, modifier = Modifier.weight(1f))
        Text("Switch model", style = ConclaveType.meta, color = c.fg2, modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = onSwitch).heightIn(min = 40.dp).padding(horizontal = 8.dp, vertical = 10.dp))
        IconButton(onClick = { headsUpGone += h.key }, modifier = Modifier.size(40.dp)) {
            Icon(Icons.Outlined.Close, contentDescription = "Dismiss", tint = c.fg3, modifier = Modifier.size(16.dp))
        }
    }
}

/** /btw answers over the composer: each dismissible, never part of the transcript the agent reads (web BtwCards). */
@Composable
private fun BtwCards(cards: List<PendingQueue.BtwCard>, onDismiss: (String) -> Unit) {
    if (cards.isEmpty()) return
    val c = Conclave.colors
    Column(Modifier.fillMaxWidth().heightIn(max = 280.dp).verticalScroll(rememberScrollState()).padding(bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        cards.forEach { card ->
            Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(c.bgRaise).border(1.dp, c.rule, RoundedCornerShape(14.dp)).padding(start = 12.dp, top = 8.dp, bottom = 8.dp, end = 40.dp)) {
                Column {
                    Text("btw: " + card.question, style = ConclaveType.meta, color = c.fg3)
                    val a = card.answer
                    if (a == null) Text("Thinking", style = ConclaveType.chat, color = c.fg3) else ChatProse(a, streaming = false)
                }
                IconButton(onClick = { onDismiss(card.id) }, modifier = Modifier.align(Alignment.TopEnd).offset(x = 36.dp, y = (-6).dp).size(40.dp)) {
                    Icon(Icons.Outlined.Close, contentDescription = "Dismiss", tint = c.fg3, modifier = Modifier.size(16.dp))
                }
            }
        }
    }
}

/** Sends the hub refused while you typed the next one: each whole, over the box, never mixed into it until you choose Edit. */
@Composable
private fun UnsentCards(m: ComposerModel) {
    if (m.unsent.isEmpty()) return
    val c = Conclave.colors
    Column(Modifier.fillMaxWidth().heightIn(max = 280.dp).verticalScroll(rememberScrollState()).padding(bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        m.unsent.forEach { u ->
            Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(c.bgRaise).border(1.dp, c.rule, RoundedCornerShape(14.dp)).padding(start = 12.dp, top = 8.dp, bottom = 4.dp, end = 40.dp)) {
                Column {
                    val n = u.files.size
                    Text(if (n == 0) "Not sent" else "Not sent, $n file${if (n == 1) "" else "s"}", style = ConclaveType.meta, color = c.warn)
                    if (u.text.isNotEmpty()) Text(u.text, style = ConclaveType.chat, color = c.fg, maxLines = 3, overflow = TextOverflow.Ellipsis)
                    Row {
                        RowWord("Send again", "Send this message again", true) { m.onResend(u) }
                        RowWord("Edit", "Put this message in the box", true) { m.onEditUnsent(u) }
                    }
                }
                IconButton(onClick = { m.onDropUnsent(u) }, modifier = Modifier.align(Alignment.TopEnd).offset(x = 36.dp, y = (-6).dp).size(40.dp)) {
                    Icon(Icons.Outlined.Close, contentDescription = "Discard this message", tint = c.fg3, modifier = Modifier.size(16.dp))
                }
            }
        }
    }
}

/** A word button in the box's row (Just talk, Ask aside, Steer): a pill, 40dp to touch; [on] fills it. */
@Composable
private fun RowWord(text: String, hint: String, enabled: Boolean, on: Boolean = false, onClick: () -> Unit) {
    val c = Conclave.colors
    Box(
        Modifier
            .heightIn(min = 40.dp)
            .clip(RoundedCornerShape(20.dp))
            .clickable(enabled = enabled, onClickLabel = hint, role = Role.Button, onClick = onClick)
            .semantics { if (on) selected = true },
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text,
            style = ConclaveType.meta,
            color = if (on) c.fg else c.fg3,
            maxLines = 1,
            modifier = Modifier.clip(RoundedCornerShape(14.dp)).background(if (on) c.bgHover else Color.Transparent).padding(horizontal = 10.dp, vertical = 6.dp),
        )
    }
}

/** A row of the "+" sheet: an icon and a word. */
@Composable
private fun AddRow(icon: ImageVector, label: String, onClick: () -> Unit) {
    val c = Conclave.colors
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).heightIn(min = 52.dp).padding(horizontal = 20.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, modifier = Modifier.size(20.dp), tint = c.fg2)
        Spacer(Modifier.width(16.dp))
        Text(label, style = ConclaveType.rowTitle, color = c.fg)
    }
}

/** An icon button of the composer's row: 48dp to touch, the glyph 20dp. */
@Composable
private fun ComposerIcon(icon: ImageVector, label: String, enabled: Boolean, tint: Color = Conclave.colors.fg2, onClick: () -> Unit) {
    IconButton(onClick = onClick, enabled = enabled, modifier = Modifier.size(48.dp)) {
        Icon(icon, contentDescription = label, modifier = Modifier.size(20.dp), tint = tint)
    }
}

/**
 * Send, a 36dp circle: filled with the accent when there is text, an fg-4
 * outline when empty, the stop square while a reply runs and the box is
 * empty (Send to stop).
 */
@Composable
private fun SendButton(m: ComposerModel) {
    val c = Conclave.colors
    val hasInput = m.draft.isNotBlank() || m.attachments.isNotEmpty() || m.sendEmpty
    val stop = m.running && !hasInput
    val enabled = stop || (hasInput && !m.busy)
    SendStopButton(
        running = stop,
        ready = hasInput && !m.busy,
        enabled = enabled,
        onClick = { if (stop) m.onStop() else m.onSend() },
        size = 48.dp,
        face = 36.dp,
        radius = 18.dp,
        glyph = 18.dp,
        fill = c.signal,
        fillInk = c.bg,
        outline = true,
    )
}
