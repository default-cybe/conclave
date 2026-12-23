package dev.conclave.app.ui.review

import android.view.View
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.data.CodeDefaults
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.LoadingBox
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.StateWordText
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.outlineButtonBorder
import dev.conclave.app.ui.common.outlineButtonColors
import dev.conclave.app.ui.common.solidButtonColors
import dev.conclave.app.ui.conversation.CodeWhereSheet
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.SecurityLoginForm
import dev.conclave.client.logic.SecurityProjects
import dev.conclave.client.logic.Start
import dev.conclave.client.logic.StateTone
import dev.conclave.client.model.SecurityLogin
import dev.conclave.client.model.SecurityProject
import dev.conclave.client.model.SecurityProjectDetail
import dev.conclave.client.model.SecurityProjectItem
import dev.conclave.client.model.SecurityProjectPatch
import kotlinx.coroutines.launch

/** Hosts, labels and names: typed as they are. */
internal val PLAIN_KEYS = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false)
internal val SENTENCE_KEYS = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences)
private val SECRET_KEYS = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Password)

/** More projects than this get a search box. */
private const val SEARCH_FROM = 8

// ===================================================================== the list

/** The Projects tab of the Security desk (web ProjectList.tsx). Archived ones are behind a link. */
@Composable
internal fun ProjectList(list: ProjectsLoad, onOpen: (String) -> Unit, onNew: () -> Unit, onRetry: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val devices by hub.devices.collectAsState()
    var archived by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    if (list.load == Load.ERROR) {
        Notice("The projects could not be read: ${list.error?.trimEnd('.')}.", "Try again", onAction = onRetry)
        return
    }
    if (list.load != Load.READY) return LoadingBox()
    val kept = list.items.filter { it.archived == archived }
    val others = list.items.size - kept.size
    val shown = kept.filter { "${it.name}\n${it.cwd}\n${it.device}".contains(query.trim(), ignoreCase = true) }
    LazyColumn(Modifier.fillMaxSize()) {
        item(key = "head") {
            if (list.error != null) Notice("The last read failed, so this may be old: ${list.error.trimEnd('.')}.", "Try again", warn = true, onAction = onRetry)
            if (kept.size > SEARCH_FROM) OutlinedTextField(query, { query = it }, placeholder = { Text("Search projects") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp))
            when {
                shown.isNotEmpty() -> Unit
                kept.isNotEmpty() -> Quiet("No project matches.", Modifier.padding(16.dp))
                archived -> Quiet("Nothing is archived.", Modifier.padding(16.dp))
                others > 0 -> Quiet("Every project is archived.", Modifier.padding(16.dp))
                else -> Quiet("No projects yet. A project is one target: its folder and scope, and every chat, finding and entry point on it.", Modifier.padding(16.dp))
            }
        }
        items(shown, key = { it.id }) { p -> ProjectRow(p, devices, onOpen) }
        item(key = "foot") {
            Row(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (!archived) Button(onClick = onNew, colors = solidButtonColors()) { Text("New project") }
                if (archived || others > 0) TextButton(onClick = { archived = !archived; query = "" }) { Text(if (archived) "Back to projects" else "Archived ($others)") }
            }
        }
    }
}

@Composable
private fun ProjectRow(p: SecurityProjectItem, devices: List<dev.conclave.client.model.Device>, onOpen: (String) -> Unit) {
    val c = Conclave.colors
    val offline = devices.firstOrNull { it.id == p.device }?.online == false && p.device != Start.HUB
    Column(Modifier.fillMaxWidth().clickable(onClickLabel = "Open project", role = Role.Button) { onOpen(p.id) }) {
        Row(Modifier.heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(p.name, style = ConclaveType.rowTitle, color = c.fg)
                Text("${p.cwd} on ${deviceName(p.device, devices)}${if (offline) " (offline)" else ""}", style = ConclaveType.meta, color = c.fg3)
                Text("${p.confirmed} confirmed · ${p.partial} partial · ${plural(p.entries, "entry point")} · ${plural(p.sessions, "chat")}", style = ConclaveType.meta, color = c.fg2)
            }
            if (p.running > 0) StateWordText("running", StateTone.SIGNAL)
            else Text(if (p.sessions > 0) Format.relative(p.lastAt) else "not yet", style = ConclaveType.metaNum, color = c.fg3)
        }
        HorizontalDivider(Modifier.padding(horizontal = 16.dp), thickness = 1.dp, color = c.rule)
    }
}

// ===================================================================== New project

/** New project (web NewProject.tsx). The hub writes scope.yaml when the folder has none. */
@Composable
fun NewProjectScreen(onBack: () -> Unit, onOpen: (String) -> Unit) {
    val hub = LocalAppContainer.current.hub
    val vm: NewProjectViewModel = viewModel(key = "new-security-project") { NewProjectViewModel(hub) }
    val devices by hub.devices.collectAsState()
    val me by hub.me.collectAsState()
    val busy by vm.busy.collectAsState()
    val problem by vm.problem.collectAsState()
    var name by rememberSaveable { mutableStateOf("") }
    var pickedDevice by rememberSaveable { mutableStateOf<String?>(null) }
    var cwd by rememberSaveable { mutableStateOf<String?>(null) }
    var inside by rememberSaveable { mutableStateOf("") }
    var outside by rememberSaveable { mutableStateOf("") }
    var brief by rememberSaveable { mutableStateOf("") }
    var where by remember { mutableStateOf(false) }
    // a member's code never runs on the hub
    val device = pickedDevice ?: Start.computers(devices).firstOrNull { it.id != Start.HUB || me?.isOwner == true }?.id ?: Start.HUB
    val offline = device != Start.HUB && devices.firstOrNull { it.id == device }?.online != true
    val wrong = { on: NewProjectProblem.On -> problem?.takeIf { it.on == on }?.text }
    val c = Conclave.colors
    Scaffold(topBar = { TopBar("New project", onBack = onBack, newChat = false) }, containerColor = c.bg) { padding ->
        Box(Modifier.padding(padding).fillMaxSize().imePadding(), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 640.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                FormField("Name", name, { name = it.take(SecurityProjects.NAME_MAX) }, error = wrong(NewProjectProblem.On.NAME), placeholder = "Acme Invoices")
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Device and folder", style = ConclaveType.meta, color = c.fg2)
                    OutlinedButton(onClick = { where = true }, colors = outlineButtonColors(), border = outlineButtonBorder(), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                        Text("${cwd ?: "Pick a folder"} on ${deviceName(device, devices)}")
                    }
                    val folder = wrong(NewProjectProblem.On.FOLDER)
                    if (folder != null) Alert(folder)
                    else Quiet(if (offline) "${deviceName(device, devices)} is offline. Its folder cannot be read or made until it is back." else "Every Security chat in this folder belongs to the project.")
                }
                FormField("In scope, optional", inside, { inside = it }, error = wrong(NewProjectProblem.On.IN_SCOPE), lines = 3, mono = true, placeholder = "app.acme.test")
                FormField(
                    "Out of scope, optional", outside, { outside = it },
                    "One host per line. A host that is not listed is asked about before any call, and a scope.yaml already in the folder is kept as it is.",
                    wrong(NewProjectProblem.On.OUT_OF_SCOPE), lines = 2, mono = true, placeholder = "pay.acme.test",
                )
                FormField("What every chat is told, optional", brief, { brief = it.take(SecurityProjects.BRIEF_MAX) }, "The goal, the test accounts to use, what to leave alone.", lines = 3)
                problem?.takeIf { it.on == NewProjectProblem.On.HUB }?.let { p ->
                    Alert(p.text)
                    if (p.open != null) TextButton(onClick = { onOpen(p.open) }) { Text("Open it") }
                }
                Button(onClick = { vm.create(name, device, cwd, inside, outside, brief, onOpen) }, enabled = !busy, colors = solidButtonColors()) { Text(if (busy) "Creating…" else "Create project") }
            }
        }
    }
    if (where) {
        CodeWhereSheet(
            CodeDefaults(device = device, cwd = cwd),
            onChange = { pickedDevice = it.device; cwd = it.cwd },
            onDone = { where = false },
            onDismiss = { where = false },
            done = "Use this folder",
        )
    }
}

// ===================================================================== Setup

/** What the project's chats are told, may test and sign in with (web ProjectSetup.tsx). Role logins are the owner's only. */
@Composable
internal fun ProjectSetup(d: SecurityProjectDetail, vm: SecurityProjectViewModel, owner: Boolean, brief: @Composable () -> Unit) {
    val c = Conclave.colors
    Column(Modifier.fillMaxWidth()) {
        brief()
        ReviewPart("Scope")
        Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (d.scope.state == "ok") {
                listOf("In scope" to d.scope.inScope, "Out of scope" to d.scope.outOfScope, "Lab" to d.scope.lab, "Until" to listOfNotNull(d.scope.expires?.take(10))).forEach { (word, hosts) ->
                    if (hosts.isNotEmpty()) Column {
                        Text(word, style = ConclaveType.meta, color = c.fg3)
                        Text(hosts.joinToString("\n"), style = ConclaveType.code, color = c.fg2)
                    }
                }
            }
            Quiet("Read from scope.yaml in the project's folder. Change it there.")
        }
        d.logins?.let { if (owner) RoleLogins(it, vm) }
        if (d.project.inbox != null) TestInbox(d.project, vm)
    }
}

@Composable
private fun RoleLogins(logins: List<SecurityLogin>, vm: SecurityProjectViewModel) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var adding by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<SecurityLogin?>(null) }
    var removing by remember { mutableStateOf<SecurityLogin?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    ReviewPart("Role logins", logins.size.takeIf { it > 0 }?.toString(), "Add login" to { adding = true })
    Quiet("Chats use a login by its label and never see its password or header values.", Modifier.padding(horizontal = 16.dp, vertical = 12.dp))
    error?.let { Alert(it, Modifier.padding(horizontal = 16.dp)) }
    logins.forEach { l ->
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
            Text(l.label, style = ConclaveType.rowTitle, color = c.fg)
            Text((listOf(l.username).filter { it.isNotEmpty() } + l.hosts).joinToString(", "), style = ConclaveType.meta, color = c.fg3)
            val saved = listOfNotNull(if (l.password) "password" else null) + l.headers.map { "$it header" }
            Text("Saved: ${saved.joinToString(", ").ifEmpty { "nothing" }}", style = ConclaveType.meta, color = c.fg3)
        }
        Row(Modifier.padding(horizontal = 4.dp)) {
            TextButton(onClick = { editing = l }, modifier = Modifier.semantics { contentDescription = "Edit ${l.label}" }) { Text("Edit") }
            TextButton(onClick = { removing = l }, modifier = Modifier.semantics { contentDescription = "Remove ${l.label}" }) { Text("Remove") }
        }
        HorizontalDivider(Modifier.padding(horizontal = 16.dp), thickness = 1.dp, color = c.rule)
    }
    if (adding) LoginForm(null, vm) { adding = false }
    editing?.let { l -> LoginForm(l, vm) { editing = null } }
    removing?.let { l ->
        ConfirmDialog(
            "Remove the login ${l.label}?", "Its password and headers are deleted from the hub. Chats can no longer act as this account.", "Remove",
            onConfirm = {
                removing = null
                error = null
                scope.launch { error = vm.removeLogin(l.id)?.let { "${l.label} was not removed: $it" } }
            },
            onDismiss = { removing = null }, destructive = true,
        )
    }
}

/**
 * Add or edit a role login. Its values are write only: they are held with
 * remember, never rememberSaveable, so they are not in the saved state and go
 * when the form closes. The hub's own values are never shown, only named.
 */
@Composable
private fun LoginForm(login: SecurityLogin?, vm: SecurityProjectViewModel, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var label by remember { mutableStateOf(login?.label.orEmpty()) }
    var hosts by remember { mutableStateOf(login?.hosts.orEmpty().joinToString("\n")) }
    var username by remember { mutableStateOf(login?.username.orEmpty()) }
    var password by remember { mutableStateOf("") }
    var dropPassword by remember { mutableStateOf(false) }
    /** Null: untouched, so the saved ones stay. */
    var headers by remember { mutableStateOf<List<SecurityLoginForm.Header>?>(null) }
    var problem by remember { mutableStateOf<SecurityLoginForm.Problem?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val saved = login?.headers.orEmpty()
    val at = { f: SecurityLoginForm.Field -> problem?.takeIf { it.field == f }?.text }
    val save = {
        problem = SecurityLoginForm.problem(label, hosts, headers)
        error = null
        if (problem == null && !busy) {
            busy = true
            val input = SecurityLoginForm.input(label, hosts, username, password, dropPassword, headers, editing = login != null)
            scope.launch {
                error = vm.saveLogin(input, login?.id)
                busy = false
                if (error == null) onClose()
            }
        }
    }
    FormDialog(if (login == null) "Add login" else "Edit ${login.label}", "Save", busy, onClose, { save() }) {
        NoAutofill()
        FormField("Label", label, { label = it.take(SecurityLoginForm.LABEL_MAX) }, "One word for the role, like viewer or tenant-b.", at(SecurityLoginForm.Field.LABEL), mono = true)
        FormField("Hosts", hosts, { hosts = it }, "One per line. The login is sent to these only.", at(SecurityLoginForm.Field.HOSTS), lines = 2, mono = true, placeholder = "app.acme.test")
        FormField("Username, optional", username, { username = it.take(SecurityLoginForm.USERNAME_MAX) }, mono = true)
        val hasPassword = login?.password == true
        SecretField(
            if (hasPassword) "Password" else "Password, optional", password, { password = it }, enabled = !dropPassword,
            help = if (!hasPassword) null else if (dropPassword) "The saved password is removed when you save." else "A password is saved. Leave this empty to keep it.",
        )
        if (hasPassword) TextButton(onClick = { password = ""; dropPassword = !dropPassword }) { Text(if (dropPassword) "Keep the saved password" else "Remove the saved password") }
        Text(if (saved.isEmpty()) "Headers, optional" else "Headers", style = ConclaveType.meta, color = Conclave.colors.fg2)
        if (saved.isNotEmpty()) Quiet(if (headers == null) "Saved: ${saved.joinToString(", ")}. The values stay on the hub." else "Saving replaces all the saved headers: ${saved.joinToString(", ")}.")
        val list = headers.orEmpty()
        list.forEachIndexed { i, h ->
            val set = { next: SecurityLoginForm.Header -> headers = list.toMutableList().also { it[i] = next } }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    FormField("Header ${i + 1} name", h.name, { set(SecurityLoginForm.Header(it, h.value)) }, mono = true, placeholder = "Cookie")
                    SecretField("Header ${i + 1} value", h.value, { set(SecurityLoginForm.Header(h.name, it)) })
                }
                IconButton(onClick = { headers = list.filterIndexed { n, _ -> n != i } }) { Icon(Icons.Outlined.Close, contentDescription = "Remove header ${i + 1}") }
            }
        }
        at(SecurityLoginForm.Field.HEADERS)?.let { Alert(it) }
        if (saved.isNotEmpty() && headers == null) {
            TextButton(onClick = { headers = saved.map { SecurityLoginForm.Header(it, "") } }) { Text("Replace headers") }
        } else {
            TextButton(onClick = { headers = list + SecurityLoginForm.Header("", "") }, enabled = list.size < SecurityLoginForm.HEADERS_MAX) { Text("Add header") }
            if (saved.isNotEmpty()) TextButton(onClick = { headers = null }) { Text("Keep the saved headers") }
        }
        error?.let { Alert(it) }
    }
}

/** A value that is hidden as it is typed, with no suggestions from the keyboard. */
@Composable
private fun SecretField(label: String, value: String, onChange: (String) -> Unit, enabled: Boolean = true, help: String? = null) {
    OutlinedTextField(
        value, { onChange(it.take(SecurityLoginForm.VALUE_MAX)) },
        label = { Text(label) }, enabled = enabled, singleLine = true,
        supportingText = help?.let { { Text(it) } },
        visualTransformation = PasswordVisualTransformation(), keyboardOptions = SECRET_KEYS,
        modifier = Modifier.fillMaxWidth(),
    )
}

/** Keeps this dialog's window out of autofill: a target's password is not one for the phone's password manager to save. */
@Composable
private fun NoAutofill() {
    val view = LocalView.current
    DisposableEffect(view) {
        val root = view.rootView
        val before = root.importantForAutofill
        root.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        onDispose { root.importantForAutofill = before }
    }
}

@Composable
private fun TestInbox(project: SecurityProject, vm: SecurityProjectViewModel) {
    val scope = rememberCoroutineScope()
    val accounts by vm.mail.collectAsState()
    val unread by vm.mailError.collectAsState()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(vm) { vm.loadMail() }
    val inbox = project.inbox.orEmpty()
    val list = accounts
    ReviewPart("Test inbox")
    Quiet("Chats get a separate plus address for each test account and read only mail sent to those addresses.", Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp))
    when {
        unread != null -> Notice("The mail accounts could not be read: ${unread?.trimEnd('.')}.", "Try again", onAction = vm::loadMail)
        list == null -> Quiet("Loading the mail accounts…", Modifier.padding(16.dp))
        list.isEmpty() && inbox.isEmpty() -> Quiet("No mail account is connected. Connect one in Settings, Calendar and mail.", Modifier.padding(16.dp))
        else -> {
            val gone = if (inbox.isNotEmpty() && list.none { it.id == inbox }) listOf(inbox to "An account no longer connected") else emptyList()
            ChoiceMenu("Mail account", inbox, listOf("" to "None") + list.map { it.id to it.label } + gone, { next ->
                if (!busy && next != inbox) {
                    busy = true
                    error = null
                    scope.launch {
                        error = vm.patch(SecurityProjectPatch(inbox = next, updatedAt = project.updatedAt))
                        busy = false
                    }
                }
            }, Modifier.padding(horizontal = 4.dp))
            if (busy) Quiet("Saving…", Modifier.padding(horizontal = 16.dp))
        }
    }
    error?.let { Alert(it, Modifier.padding(horizontal = 16.dp)) }
}
