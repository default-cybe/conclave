@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package dev.conclave.app.ui.settings

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.HubViewModel
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.MessagesEffect
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.outlineButtonBorder
import dev.conclave.app.ui.common.outlineButtonColors
import dev.conclave.app.ui.friends.copySecret
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.addPerson
import dev.conclave.client.avatar
import dev.conclave.client.grantsJson
import dev.conclave.client.logic.FriendWords
import dev.conclave.client.logic.PeopleWords
import dev.conclave.client.logic.PeopleWords.Access
import dev.conclave.client.model.Device
import dev.conclave.client.model.Person
import dev.conclave.client.model.PersonInvite
import dev.conclave.client.model.WorkspaceCode
import dev.conclave.client.newInvite
import dev.conclave.client.people
import dev.conclave.client.personDevices
import dev.conclave.client.removePerson
import dev.conclave.client.removePersonDevice
import dev.conclave.client.resetPersonPassword
import dev.conclave.client.setPersonDisabled
import dev.conclave.client.updatePerson
import dev.conclave.client.workspaceCode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

class PeopleViewModel(hub: HubRepository) : HubViewModel(hub) {
    val people = MutableStateFlow<List<Person>?>(null)
    /** Members' paired computers, by person id. */
    val computers = MutableStateFlow<Map<String, List<Device>>>(emptyMap())
    val link = MutableStateFlow<Pair<String, PersonInvite>?>(null)
    val workspace = MutableStateFlow<Pair<Person, WorkspaceCode>?>(null)

    fun load() = action {
        val list = try {
            hub.api { it.people() }
        } catch (e: Exception) {
            say("Could not load people. ${errorText(e)}")
            return@action
        }
        people.value = list
        computers.value = list.filter { !it.isOwner && it.devices > 0 }.associate { p ->
            p.id to runCatching { hub.api { it.personDevices(p.id) } }.getOrDefault(emptyList()).filter { it.id != "local" }
        }
    }

    fun add(shown: String, name: String, email: String, password: String, grants: Map<String, dev.conclave.client.model.ProviderGrant>, onDone: () -> Unit, onError: (String) -> Unit) = action {
        try {
            val out = hub.api { it.addPerson(name.trim(), PeopleWords.tidyDisplayName(shown), email, password, grants) }
            onDone()
            val invite = out.invite
            if (invite != null) link.value = PeopleWords.called(out.person) to invite else say("${PeopleWords.called(out.person)} can sign in now.")
            load()
        } catch (e: Exception) {
            onError(errorText(e))
        }
    }

    fun saveAccess(p: Person, shown: String, name: String, email: String, grants: Map<String, dev.conclave.client.model.ProviderGrant>, disk: Double?, webSearch: Boolean, onDone: () -> Unit, onError: (String) -> Unit) = action {
        val tidy = PeopleWords.tidyDisplayName(shown)
        val patch = buildJsonObject {
            put("providers", grantsJson(grants))
            if (tidy != (p.displayName ?: "")) put("displayName", tidy.ifEmpty { null })
            if (name.trim() != p.name) put("name", name.trim())
            put("email", email.trim().ifEmpty { null })
            if (!p.isOwner) {
                put("diskLimitGb", disk?.let { JsonPrimitive(it) } ?: JsonNull)
                put("webSearch", webSearch)
            }
        }
        try {
            hub.api { it.updatePerson(p.id, patch) }
            onDone()
            load()
        } catch (e: Exception) {
            onError(errorText(e))
        }
    }

    fun resetPassword(p: Person, pw: String, onDone: () -> Unit, onError: (String) -> Unit) = action {
        try {
            hub.api { it.resetPersonPassword(p.id, pw) }
            onDone()
            say("New password set. ${PeopleWords.called(p)}'s apps are signed out.")
            load()
        } catch (e: Exception) {
            onError(errorText(e))
        }
    }

    fun newLink(p: Person) = action {
        try {
            link.value = PeopleWords.called(p) to hub.api { it.newInvite(p.id) }
            load()
        } catch (e: Exception) {
            say("Could not make a link. ${errorText(e)}")
        }
    }

    fun openWorkspace(p: Person) = action {
        try {
            workspace.value = p to hub.api { it.workspaceCode(p.id) }
        } catch (e: Exception) {
            say("Could not make a code. ${errorText(e)}")
        }
    }

    fun toggle(p: Person) = action {
        try {
            hub.api { it.setPersonDisabled(p.id, !p.disabled) }
        } catch (e: Exception) {
            say("Could not change it. ${errorText(e)}")
        }
        load()
    }

    fun remove(p: Person) = action {
        try {
            hub.api { it.removePerson(p.id) }
            say("${PeopleWords.called(p)} was removed.")
        } catch (e: Exception) {
            say("Could not remove. ${errorText(e)}")
        }
        load()
    }

    fun unpair(p: Person, d: Device) = action {
        try {
            hub.api { it.removePersonDevice(p.id, d.id) }
        } catch (e: Exception) {
            say("Could not unpair. ${errorText(e)}")
        }
        load()
    }
}

/**
 * Settings, People (the owner's; web settings/people.tsx PeopleSection): who
 * has an account, how they sign in, which of the hub's keys they may use and
 * what they spent; Add person, Access, Password, Invite link, Workspace,
 * Disable or Enable, Remove, and members' computers with Unpair.
 */
@Composable
fun PeopleScreen(onBack: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val vm: PeopleViewModel = viewModel { PeopleViewModel(hub) }
    val people by vm.people.collectAsStateWithLifecycle()
    val computers by vm.computers.collectAsStateWithLifecycle()
    val link by vm.link.collectAsStateWithLifecycle()
    val workspace by vm.workspace.collectAsStateWithLifecycle()
    val models by hub.models.collectAsStateWithLifecycle()
    val offered = remember(models) { PeopleWords.hubKeyProviders(models) }
    val snackbar = rememberToasts()
    MessagesEffect(vm.messages, snackbar)
    LaunchedEffect(Unit) { vm.load() }
    val c = Conclave.colors
    var adding by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<Person?>(null) }
    var resetting by remember { mutableStateOf<Person?>(null) }
    var toggling by remember { mutableStateOf<Person?>(null) }
    var removing by remember { mutableStateOf<Person?>(null) }
    var ending by remember { mutableStateOf<Pair<Person, Device>?>(null) }

    Scaffold(
        topBar = {
            TopBar("People", onBack = onBack, actions = {
                TextButton(onClick = { adding = true }) { Text("Add person", color = c.fg2) }
            })
        },
        snackbarHost = { ToastHost(snackbar) },
        containerColor = c.bg,
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            val list = people
            Group(if (list == null) "People" else "People ${list.size}", first = true)
            Note("Each person has their own chats, memory, routines, devices and keys. The hub's own computer and its settings stay yours.")
            if (list == null) {
                Note("Loading")
            } else {
                list.forEach { p ->
                    PersonRow(
                        p,
                        onAccess = { editing = p },
                        onPassword = { resetting = p },
                        onLink = { vm.newLink(p) },
                        onWorkspace = { vm.openWorkspace(p) },
                        onToggle = { toggling = p },
                        onRemove = { removing = p },
                    )
                }
                list.filter { !it.isOwner && it.devices > 0 }.forEach { p ->
                    val devs = computers[p.id].orEmpty()
                    if (devs.isNotEmpty()) {
                        Text("${PeopleWords.called(p)}'s computers", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 12.dp))
                        devs.forEach { d -> ComputerRow(d, onUnpair = { ending = p to d }) }
                    }
                }
                if (list.none { !it.isOwner }) {
                    LabelHelp("Nobody else yet", "Add a person and send them the invite link, or set a password for them.")
                }
            }

            Group("What a person can do")
            listOf(
                "Chat, keep memory and routines, and use the assistant. Nobody else on the hub sees these, you included, in the apps.",
                "Code on devices they pair themselves. Tools never run on the hub's own computer for them, unless you give them a workspace: its own user or container on that computer.",
                "Use the hub's keys only where you allow it, up to the monthly budget you set, or their own keys.",
                "Friends, remote access, extensions, MCP servers, hooks and hub settings stay yours.",
            ).forEach { Note("• $it", color = c.fg2) }
        }
    }

    if (adding) AddPersonDialog(vm, offered, onClose = { adding = false })
    editing?.let { p -> AccessDialog(vm, p, offered, onClose = { editing = null }) }
    resetting?.let { p -> PasswordDialog(vm, p, onClose = { resetting = null }) }
    link?.let { (who, invite) ->
        CommandsDialog(
            title = "Invite link for $who",
            text = "Send it to them. It works once and for 7 days, and shows only now.",
            blocks = listOf(null to invite.url),
            foot = "Open until ${FriendWords.shortDate(invite.expiresAt)}. A new link ends this one.",
            onClose = { vm.link.value = null },
        )
    }
    workspace?.let { (p, code) ->
        CommandsDialog(
            title = "Workspace for ${PeopleWords.called(p)}",
            text = "Run these on the hub's computer. The workspace is a device of theirs with its own user, so it cannot read your files. The code works for an hour.",
            blocks = listOf("Its own user (Linux)" to code.commands.linux.joinToString("\n"), "Or its own container (Docker)" to code.commands.docker.joinToString("\n")),
            foot = null,
            onClose = { vm.workspace.value = null },
        )
    }
    toggling?.let { p ->
        ConfirmDialog(
            title = "${if (p.disabled) "Enable" else "Disable"} ${PeopleWords.called(p)}?",
            text = if (p.disabled) "They can sign in again, and their apps and computers reconnect." else "Their running work stops, and their apps and computers are cut off now. They cannot sign in until you enable them. Nothing is deleted.",
            confirmLabel = if (p.disabled) "Enable" else "Disable",
            destructive = !p.disabled,
            onConfirm = { toggling = null; vm.toggle(p) },
            onDismiss = { toggling = null },
        )
    }
    removing?.let { p ->
        ConfirmDialog(
            title = "Remove ${PeopleWords.called(p)}?",
            text = "Their chats, memory, routines, devices, apps and keys are deleted, and their apps sign out. This cannot be undone.",
            confirmLabel = "Remove",
            destructive = true,
            onConfirm = { removing = null; vm.remove(p) },
            onDismiss = { removing = null },
        )
    }
    ending?.let { (p, d) -> UnpairDialog(d, onConfirm = { ending = null; vm.unpair(p, d) }, onDismiss = { ending = null }) }
}

@Composable
private fun PersonRow(p: Person, onAccess: () -> Unit, onPassword: () -> Unit, onLink: () -> Unit, onWorkspace: () -> Unit, onToggle: () -> Unit, onRemove: () -> Unit) {
    val c = Conclave.colors
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Avatar(p.id, p.avatarVersion, PeopleWords.called(p), 28.dp)
            Spacer(Modifier.width(10.dp))
            Text(PeopleWords.called(p), style = ConclaveType.body.copy(fontSize = 16.sp), color = c.fg)
            if (p.isOwner) Text("  owner, you", style = ConclaveType.body, color = c.fg3)
            if (p.disabled) Text("  Disabled", style = ConclaveType.body, color = c.warn)
        }
        Text(PeopleWords.personLine(p) { FriendWords.shortDate(it) }, style = ConclaveType.meta, color = c.fg3)
        if (!p.isOwner) Text(PeopleWords.spendWords(p), style = ConclaveType.meta, color = c.fg3)
        p.ownPlans?.takeIf { !p.isOwner && it > 0 }?.let { Text(PeopleWords.ownPlansWords(it), style = ConclaveType.meta, color = c.fg3) }
        p.usage?.let { Text(PeopleWords.usageLine(it), style = ConclaveType.meta, color = c.fg3) }
        if (!p.isOwner) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 4.dp)) {
                SmallButton("Access", onAccess)
                SmallButton("Password", onPassword)
                SmallButton("Invite link", onLink)
                SmallButton("Workspace", onWorkspace)
                SmallButton(if (p.disabled) "Enable" else "Disable", onToggle)
                SmallButton("Remove", onRemove, danger = true)
            }
        }
    }
}

@Composable
internal fun SmallButton(label: String, onClick: () -> Unit, danger: Boolean = false, enabled: Boolean = true) {
    OutlinedButton(onClick = onClick, enabled = enabled, colors = outlineButtonColors(), border = outlineButtonBorder()) {
        Text(label, color = if (danger) Conclave.colors.fault else androidx.compose.ui.graphics.Color.Unspecified)
    }
}

/** A row's name and a quiet line under it. */
@Composable
internal fun LabelHelp(label: String, help: String?, trailing: (@Composable () -> Unit)? = null) {
    val c = Conclave.colors
    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(horizontal = 20.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(label, style = ConclaveType.body.copy(fontSize = 16.sp), color = c.fg)
            if (help != null) Text(help, style = ConclaveType.meta, color = c.fg3)
        }
        if (trailing != null) {
            Spacer(Modifier.width(12.dp))
            trailing()
        }
    }
}

/** A paired computer with Unpair: a member's for the owner, or your own. */
@Composable
internal fun ComputerRow(d: Device, onUnpair: () -> Unit) {
    val c = Conclave.colors
    val help = if (d.online) "online" else d.lastSeenAt?.let { "last seen ${dev.conclave.client.logic.Format.relative(it)}" } ?: "not seen yet"
    LabelHelp(d.name.ifBlank { d.id }, null) {
        Column(horizontalAlignment = Alignment.End) {
            Text(help, style = ConclaveType.meta, color = if (d.online) c.ok else c.fg3)
            SmallButton("Unpair", onUnpair)
        }
    }
}

@Composable
internal fun UnpairDialog(d: Device, onConfirm: () -> Unit, onDismiss: () -> Unit) = ConfirmDialog(
    title = "Unpair ${d.name}?",
    text = "It disconnects now and needs a new pairing code to come back.",
    confirmLabel = "Unpair",
    destructive = true,
    onConfirm = onConfirm,
    onDismiss = onDismiss,
)

/** A profile picture, or the initial on a disc when there is none (web AccountMenu Avatar). */
@Composable
internal fun Avatar(accountId: String, version: Long?, name: String, size: Dp) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    val px = with(LocalDensity.current) { size.roundToPx() }
    val picture by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, accountId, version, px) {
        value = if (version == null) {
            null
        } else {
            runCatching { hub.api { it.avatar(accountId, version) } }.getOrNull()?.let { b -> decodeAvatar(b, px) }
        }
    }
    Box(Modifier.size(size).clip(CircleShape).background(c.rule), contentAlignment = Alignment.Center) {
        val pic = picture
        if (pic != null) {
            Image(pic, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(size))
        } else {
            Text(PeopleWords.initial(name), style = ConclaveType.meta.copy(fontSize = (size.value * 0.42f).sp), color = c.fg2)
        }
    }
}

/**
 * A picture decoded off the main thread at about [px] wide: the hub caps a
 * picture's bytes, not its size, so a small file can still be a huge bitmap.
 */
private suspend fun decodeAvatar(b: ByteArray, px: Int): androidx.compose.ui.graphics.ImageBitmap? = withContext(Dispatchers.Default) {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(b, 0, b.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@withContext null
    val opts = BitmapFactory.Options().apply { inSampleSize = PeopleWords.sampleSize(bounds.outWidth, bounds.outHeight, px) }
    runCatching { BitmapFactory.decodeByteArray(b, 0, b.size, opts)?.asImageBitmap() }.getOrNull()
}

/** A labelled field with its help or error under it, as the web's Field. */
@Composable
internal fun FieldText(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    help: String? = null,
    error: String? = null,
    password: Boolean = false,
    keyboard: KeyboardType = KeyboardType.Text,
    placeholder: String? = null,
) {
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        singleLine = true,
        label = { Text(label) },
        placeholder = placeholder?.let { { Text(it) } },
        isError = error != null,
        supportingText = (error ?: help)?.let { { Text(it) } },
        visualTransformation = if (password) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        keyboardOptions = KeyboardOptions(keyboardType = if (password) KeyboardType.Password else keyboard),
        modifier = Modifier.fillMaxWidth(),
    )
}

/** Access to the hub's keys: a checkbox per provider and an optional monthly budget (web AccessFields). */
@Composable
private fun AccessFields(offered: List<Pair<String, String>>, value: Map<String, Access>, onChange: (Map<String, Access>) -> Unit) {
    val c = Conclave.colors
    if (offered.isEmpty()) {
        Text("The hub has no keys to share yet. Add one in Settings, Accounts.", style = ConclaveType.meta, color = c.fg3)
        return
    }
    offered.forEach { (id, name) ->
        val v = value[id] ?: Access(false, "")
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked = v.on, onCheckedChange = { on -> onChange(value + (id to v.copy(on = on))) })
            Text("Use the hub's $name key", style = ConclaveType.body, color = c.fg)
        }
        if (v.on) {
            OutlinedTextField(
                value = v.budget,
                onValueChange = { b -> onChange(value + (id to v.copy(budget = b))) },
                singleLine = true,
                label = { Text("Monthly budget $") },
                placeholder = { Text("no cap") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                modifier = Modifier.fillMaxWidth().padding(start = 48.dp),
            )
        }
    }
}

@Composable
private fun AddPersonDialog(vm: PeopleViewModel, offered: List<Pair<String, String>>, onClose: () -> Unit) {
    val c = Conclave.colors
    var shown by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var byPassword by remember { mutableStateOf(false) }
    var password by remember { mutableStateOf("") }
    var access by remember { mutableStateOf<Map<String, Access>>(emptyMap()) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val nameOk = name.isNotBlank() && PeopleWords.nameProblem(name) == null
    val shownBad = PeopleWords.displayNameProblem(shown)
    val ready = nameOk && shownBad == null && (!byPassword || PeopleWords.passwordOk(password)) && !busy
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("Add person") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                FieldText("Display name (optional)", shown, { shown = it.take(PeopleWords.DISPLAY_NAME_MAX) }, help = "What the apps call them. Spaces are fine. Left empty, their sign-in name.", error = shownBad, placeholder = "Dee Okafor")
                FieldText("Sign-in name", name, { name = it }, help = "What they type to sign in. One word: letters, digits, dot, dash.", error = PeopleWords.nameProblem(name), placeholder = "dee")
                FieldText("Email (optional)", email, { email = it }, keyboard = KeyboardType.Email)
                Text("How they sign in", style = ConclaveType.meta, color = c.fg2)
                SingleChoiceSegmentedButtonRow {
                    SegmentedButton(selected = !byPassword, onClick = { byPassword = false }, shape = SegmentedButtonDefaults.itemShape(0, 2)) { Text("Invite link") }
                    SegmentedButton(selected = byPassword, onClick = { byPassword = true }, shape = SegmentedButtonDefaults.itemShape(1, 2)) { Text("Password") }
                }
                if (byPassword) FieldText("Password", password, { password = it }, help = "At least ${PeopleWords.MIN_PASSWORD} characters. Tell it to them; they can change it.", password = true)
                Text("The hub's keys", style = ConclaveType.meta, color = c.fg2)
                AccessFields(offered, access) { access = it }
                Text("Without access they add their own keys. The budget counts calls on your keys only.", style = ConclaveType.meta, color = c.fg3)
                error?.let { Text(it, style = ConclaveType.meta, color = c.fault) }
            }
        },
        confirmButton = {
            TextButton(enabled = ready, onClick = {
                val grants = PeopleWords.grantsOf(access).getOrElse { error = it.message; return@TextButton }
                busy = true
                error = null
                vm.add(shown, name, email, if (byPassword) password else "", grants, onDone = onClose, onError = { error = it; busy = false })
            }) { Text(if (busy) "Adding" else "Add") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("Cancel") } },
    )
}

@Composable
private fun AccessDialog(vm: PeopleViewModel, p: Person, offered: List<Pair<String, String>>, onClose: () -> Unit) {
    val c = Conclave.colors
    var access by remember { mutableStateOf(PeopleWords.accessOf(p, offered.map { it.first })) }
    var shown by remember { mutableStateOf(p.displayName.orEmpty()) }
    var name by remember { mutableStateOf(p.name) }
    var email by remember { mutableStateOf(p.email.orEmpty()) }
    var disk by remember { mutableStateOf(p.diskLimitGb?.let { if (it % 1.0 == 0.0) it.toLong().toString() else it.toString() }.orEmpty()) }
    var webSearch by remember { mutableStateOf(p.webSearch) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("${PeopleWords.called(p)}'s access") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                FieldText("Display name (optional)", shown, { shown = it.take(PeopleWords.DISPLAY_NAME_MAX) }, help = "What the apps call them. Spaces are fine.")
                FieldText("Sign-in name", name, { name = it }, help = "What they type to sign in.")
                FieldText("Email (optional)", email, { email = it }, keyboard = KeyboardType.Email)
                Text("The hub's keys", style = ConclaveType.meta, color = c.fg2)
                AccessFields(offered, access) { access = it }
                if (p.spend.isNotEmpty()) Text("This month: ${p.spend.joinToString(", ") { PeopleWords.spendLine(it) }}.", style = ConclaveType.meta, color = c.fg3)
                if (!p.isOwner) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = webSearch, onCheckedChange = { webSearch = it })
                        Text("Use the hub's web search when they have no key of their own", style = ConclaveType.body, color = c.fg)
                    }
                    FieldText(
                        "Disk on the hub, GB (optional)",
                        disk,
                        { disk = it },
                        help = "Their browser, downloads and files. They use ${PeopleWords.gb(p.diskUsedBytes ?: 0)} GB now. Empty is 5 GB.",
                        keyboard = KeyboardType.Decimal,
                    )
                }
                error?.let { Text(it, style = ConclaveType.meta, color = c.fault) }
            }
        },
        confirmButton = {
            TextButton(enabled = !busy, onClick = {
                val grants = PeopleWords.grantsOf(access).getOrElse { error = it.message; return@TextButton }
                (PeopleWords.displayNameProblem(shown) ?: PeopleWords.nameProblem(name))?.let { error = it; return@TextButton }
                val gb = PeopleWords.diskCap(disk).getOrElse { error = it.message; return@TextButton }
                busy = true
                error = null
                vm.saveAccess(p, shown, name, email, grants, gb, webSearch, onDone = onClose, onError = { error = it; busy = false })
            }) { Text(if (busy) "Saving" else "Save") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("Cancel") } },
    )
}

@Composable
private fun PasswordDialog(vm: PeopleViewModel, p: Person, onClose: () -> Unit) {
    var pw by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("New password for ${PeopleWords.called(p)}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Their apps sign out. Tell them the new password.", style = ConclaveType.meta, color = Conclave.colors.fg3)
                FieldText("Password", pw, { pw = it }, help = "At least ${PeopleWords.MIN_PASSWORD} characters.", error = error, password = true)
            }
        },
        confirmButton = {
            TextButton(enabled = PeopleWords.passwordOk(pw) && !busy, onClick = {
                busy = true
                error = null
                vm.resetPassword(p, pw, onDone = onClose, onError = { error = it; busy = false })
            }) { Text(if (busy) "Saving" else "Set password") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("Cancel") } },
    )
}

/** An invite link or a workspace's commands, each with Copy. */
@Composable
private fun CommandsDialog(title: String, text: String, blocks: List<Pair<String?, String>>, foot: String?, onClose: () -> Unit) {
    val context = LocalContext.current
    val c = Conclave.colors
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(text, style = ConclaveType.meta, color = c.fg3)
                blocks.forEach { (label, cmd) ->
                    if (label != null) Text(label, style = ConclaveType.meta, color = c.fg2)
                    Text(cmd, style = CodeStyle, color = c.fg, modifier = Modifier.fillMaxWidth().background(c.rule.copy(alpha = 0.4f)).padding(8.dp))
                    TextButton(onClick = { copySecret(context, label ?: title, cmd) }) { Text("Copy") }
                }
                if (foot != null) Text(foot, style = ConclaveType.meta, color = c.fg3)
            }
        },
        confirmButton = { TextButton(onClick = onClose) { Text("Close") } },
    )
}
