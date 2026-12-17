@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package dev.conclave.app.ui.devices

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Computer
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.EmptyState
import dev.conclave.app.ui.common.HarnessName
import dev.conclave.app.ui.common.HubViewModel
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.MessagesEffect
import dev.conclave.app.ui.common.Pill
import dev.conclave.app.ui.common.StateWordText
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.outlineButtonBorder
import dev.conclave.app.ui.common.outlineButtonColors
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.app.ui.theme.LocalExtraColors
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.ImportWords
import dev.conclave.client.logic.ModelRefs
import dev.conclave.client.logic.PeopleWords
import dev.conclave.client.logic.StateTone
import dev.conclave.client.model.Device
import dev.conclave.client.model.DevicePatch
import dev.conclave.client.model.DeviceUpdate
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.ImportOffer
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionStatus
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.filterIsInstance
import kotlinx.coroutines.launch

class DevicesViewModel(hub: HubRepository) : HubViewModel(hub) {
    val refreshing = MutableStateFlow(false)
    /** Open import offers by device (web store importOffers). */
    val offers = MutableStateFlow<Map<String, ImportOffer>>(emptyMap())
    /** Each daemon against the hub's version; the owner's only. */
    val updates = MutableStateFlow<Map<String, DeviceUpdate>>(emptyMap())

    init {
        // an offer can open after the page loaded (a computer paired while it is open): its card comes at once, as on the web
        viewModelScope.launch {
            hub.events.filterIsInstance<EngineEvent.ImportOffered>().collect { e -> offers.value = ImportWords.withOffer(offers.value, e) }
        }
    }

    fun refresh() {
        viewModelScope.launch {
            refreshing.value = true
            try {
                hub.devices.value = hub.api { it.devices() }
                offers.value = runCatching { hub.api { it.importOffers() } }.getOrDefault(emptyList()).associateBy { it.device }
            } catch (e: Exception) {
                say(errorText(e))
            } finally {
                refreshing.value = false
            }
        }
    }

    suspend fun loadUpdates() {
        runCatching { hub.api { it.deviceUpdates() } }.onSuccess { list -> updates.value = list.associateBy { it.deviceId } }
    }

    fun rename(d: Device, name: String) {
        val v = name.trim()
        if (v.isEmpty() || v == d.name) return
        action { replace(hub.api { it.updateDevice(d.id, DevicePatch(name = v)) }) }
    }

    fun saveRoots(d: Device, roots: List<String>, done: () -> Unit) = action {
        replace(hub.api { it.updateDevice(d.id, DevicePatch(roots = roots)) })
        say("Roots on ${d.name} saved.")
        done()
    }

    fun remove(d: Device) = action {
        hub.api { it.deleteDevice(d.id) }
        hub.devices.value = hub.devices.value.filterNot { it.id == d.id }
    }

    fun update(d: Device) = action {
        val u = hub.api { it.updateDeviceDaemon(d.id) }
        updates.value = updates.value + (d.id to u)
    }

    /** Not now: the hub closes the offer for good, and the card leaves at once. */
    fun dismissOffer(device: String) = action {
        hub.api { it.dismissImportOffer(device) }
        offers.value = offers.value - device
    }

    private fun replace(d: Device) {
        hub.devices.value = hub.devices.value.map { if (it.id == d.id) it.copy(name = d.name, roots = d.roots) else it }
    }
}

/**
 * Devices: the computers that run work for you, and Pair a device, a code
 * for another app or a computer (PairSheet). Owner and members alike: the
 * list and the code are the signed in person's own. Each card: Rename, Edit
 * roots and Remove in its menu, the import offer, Roots, Running here and
 * the device agent's update (web DevicesPage DeviceDetail).
 */
@Composable
fun DevicesScreen(onBack: () -> Unit, onOpenSession: (String) -> Unit = {}, onImport: (String) -> Unit = {}, onFiles: (String) -> Unit = {}) {
    val hub = LocalAppContainer.current.hub
    val vm: DevicesViewModel = viewModel { DevicesViewModel(hub) }
    val pair: PairViewModel = viewModel { PairViewModel(hub) }
    val devices by hub.devices.collectAsStateWithLifecycle()
    val sessions by hub.sessions.collectAsStateWithLifecycle()
    val me by hub.me.collectAsStateWithLifecycle()
    val refreshing by vm.refreshing.collectAsStateWithLifecycle()
    val offers by vm.offers.collectAsStateWithLifecycle()
    val updates by vm.updates.collectAsStateWithLifecycle()
    val snackbar = rememberToasts()
    MessagesEffect(vm.messages, snackbar)
    LaunchedEffect(Unit) { vm.refresh() }
    // the owner's: again every few seconds while one is updating (web useDeviceUpdates)
    val owner = me?.isOwner ?: true
    val busy = updates.values.any { it.state == "sent" || it.state == "updating" }
    LaunchedEffect(owner, busy, devices) {
        if (!owner) return@LaunchedEffect
        while (true) {
            vm.loadUpdates()
            delay(if (busy) 3_000 else 60_000)
        }
    }
    var pairing by rememberSaveable { mutableStateOf(false) }
    val openPair = { pairing = true }

    Scaffold(
        topBar = {
            TopBar("Devices", onBack = onBack, actions = {
                TextButton(onClick = openPair) { Text("Pair", color = Conclave.colors.fg2) }
            })
        },
        snackbarHost = { ToastHost(snackbar) },
    ) { padding ->
        PullToRefreshBox(isRefreshing = refreshing, onRefresh = { vm.refresh() }, modifier = Modifier.padding(padding).fillMaxSize()) {
            if (devices.isEmpty()) {
                LazyColumn(Modifier.fillMaxSize()) {
                    item {
                        EmptyState(Icons.Outlined.Computer, "No devices", "Run the Conclave daemon on a PC and pair it to run tools there.") {
                            OutlinedButton(onClick = openPair, colors = outlineButtonColors(), border = outlineButtonBorder()) { Text("Pair a device") }
                        }
                    }
                }
            } else {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(devices.sortedWith(compareByDescending<Device> { it.online }.thenBy { it.name.lowercase() }), key = { it.id }) { d ->
                        DeviceCard(
                            d,
                            owner = me?.isOwner ?: true,
                            ownerRole = (me?.role ?: "owner") == "owner",
                            running = PeopleWords.runningOn(sessions, d.id),
                            offer = offers[d.id],
                            update = updates[d.id],
                            vm = vm,
                            onOpenSession = onOpenSession,
                            onImport = onImport,
                            onFiles = onFiles,
                        )
                    }
                }
            }
        }
    }
    if (pairing) PairSheet(pair, onDismiss = { pairing = false })
}

@Composable
private fun DeviceCard(
    d: Device,
    owner: Boolean,
    ownerRole: Boolean,
    running: List<Session>,
    offer: ImportOffer?,
    update: DeviceUpdate?,
    vm: DevicesViewModel,
    onOpenSession: (String) -> Unit,
    onImport: (String) -> Unit,
    onFiles: (String) -> Unit,
) {
    val extra = LocalExtraColors.current
    val c = Conclave.colors
    val hubDevice = d.id == "local"
    // the hub's own device: only the owner names it, and its folders are not set here
    val canRename = !hubDevice || owner
    var menu by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf(false) }
    var editingRoots by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surfaceContainerLow, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Computer, contentDescription = null)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(d.name.ifBlank { d.id }, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                        if (hubDevice) {
                            Spacer(Modifier.width(8.dp))
                            Text("hub", style = ConclaveType.meta, color = c.fg3)
                        }
                    }
                    val info = d.info
                    val sub = listOfNotNull(info?.hostname, info?.let { "${it.platform} ${it.arch}".trim() }).filter { it.isNotBlank() }.joinToString(", ")
                    if (sub.isNotBlank()) Text(sub, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (d.online) {
                    Pill("Online", extra.success)
                } else {
                    Pill(d.lastSeenAt?.let { "Seen ${Format.relative(it)}" } ?: "Offline", MaterialTheme.colorScheme.outline)
                }
                // the hub's own computer is the owner's alone: a member gets no Files there (web FilesView offLimits)
                val canBrowse = !hubDevice || ownerRole
                if (canRename || !hubDevice || canBrowse) {
                    Box {
                        IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreHoriz, contentDescription = "${d.name} actions") }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            if (canBrowse) DropdownMenuItem(text = { Text("Files") }, enabled = d.online, onClick = { menu = false; onFiles(d.id) })
                            if (canRename) DropdownMenuItem(text = { Text("Rename") }, onClick = { menu = false; renaming = true })
                            if (!hubDevice) {
                                DropdownMenuItem(text = { Text("Edit roots") }, onClick = { menu = false; editingRoots = true })
                                HorizontalDivider()
                                DropdownMenuItem(text = { Text("Remove", color = c.fault) }, onClick = { menu = false; removing = true })
                            }
                        }
                    }
                }
            }

            if (offer != null) OfferCard(offer, onImport = { onImport(d.id) }, onNotNow = { vm.dismissOffer(d.id) })

            val clis = d.info?.clis.orEmpty()
            if (clis.isNotEmpty()) {
                // Coding agents with their harness mark, other tools as plain words.
                val (agents, tools) = clis.toSortedMap().entries.partition { ModelRefs.cliHarness(it.key) != null }
                if (agents.isNotEmpty()) {
                    Text("Coding agents", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        agents.forEach { (name, version) ->
                            HarnessName(
                                ModelRefs.cliHarness(name),
                                size = 14.dp,
                                style = ConclaveType.body,
                                color = c.fg,
                                suffix = if (version.isBlank() || version == "unknown") "" else " $version",
                            )
                        }
                    }
                }
                if (tools.isNotEmpty()) {
                    Text("Tools", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(
                        tools.joinToString(", ") { (name, version) -> if (version.isBlank() || version == "unknown") name else "$name $version" },
                        style = ConclaveType.body,
                        color = c.fg2,
                    )
                }
            }
            val caps = d.info?.capabilities.orEmpty()
            if (caps.isNotEmpty()) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    caps.forEach { Pill(it, MaterialTheme.colorScheme.tertiary) }
                }
            }

            // Roots: where sessions may read and write; Edit on any device but the hub's own
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(if (d.roots.isEmpty()) "Roots" else "Roots ${d.roots.size}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                if (!hubDevice) TextButton(onClick = { editingRoots = true }) { Text("Edit", color = c.fg2) }
            }
            Text("Sessions on ${d.name} may only read and write inside these folders.", style = ConclaveType.meta, color = c.fg3)
            if (d.roots.isEmpty()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(d.info?.home?.ifBlank { null } ?: "~", style = CodeStyle, modifier = Modifier.weight(1f, fill = false))
                    Spacer(Modifier.width(10.dp))
                    Text("home folder, no roots set", style = ConclaveType.meta, color = c.fg3)
                }
            } else {
                d.roots.forEach { Text(it, style = CodeStyle) }
            }

            // a member's tools never run on the hub's own computer, so nothing runs there for them
            if (!hubDevice || ownerRole) {
                Text(if (running.isEmpty()) "Running here" else "Running here ${running.size}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (running.isEmpty()) {
                    Text("Nothing running on ${d.name}.", style = ConclaveType.body, color = c.fg2)
                } else {
                    running.forEach { s -> RunningRow(s, onClick = { onOpenSession(s.id) }) }
                }
            }

            d.info?.daemon?.let { dm ->
                Text("Device agent ${if (dm.impl == "rust") "Rust" else dm.impl} ${dm.version}".trim(), style = ConclaveType.meta, color = c.fg2)
            }
            if (!hubDevice) DaemonUpdateLine(update, d.online, onUpdate = { vm.update(d) })
        }
    }

    if (renaming) {
        var name by remember { mutableStateOf(d.name) }
        AlertDialog(
            onDismissRequest = { renaming = false },
            title = { Text("Rename") },
            text = { OutlinedTextField(value = name, onValueChange = { name = it }, singleLine = true, label = { Text("Device name") }) },
            confirmButton = { TextButton(onClick = { renaming = false; vm.rename(d, name) }) { Text("Save") } },
            dismissButton = { TextButton(onClick = { renaming = false }) { Text("Cancel") } },
        )
    }
    if (editingRoots) RootsDialog(d, vm, onClose = { editingRoots = false })
    if (removing) {
        ConfirmDialog(
            title = "Remove ${d.name}?",
            text = "Its device agent disconnects and sessions can no longer run there. Pair it again to bring it back.",
            confirmLabel = "Remove",
            destructive = true,
            onConfirm = { removing = false; vm.remove(d) },
            onDismiss = { removing = false },
        )
    }
}

/** One session holding the device: its title, agent and folder, and how long it ran or what it waits for. */
@Composable
private fun RunningRow(s: Session, onClick: () -> Unit) {
    val c = Conclave.colors
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).heightIn(min = 44.dp).padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(s.title.ifBlank { s.id }, style = ConclaveType.body, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(listOf(s.agent, s.cwd).filter { it.isNotBlank() }.joinToString(", "), style = ConclaveType.meta, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.width(10.dp))
        if (s.status == SessionStatus.RUNNING) {
            Text(Format.elapsed(System.currentTimeMillis() - s.createdAt), style = ConclaveType.meta, color = c.signal)
        } else {
            StateWordText(if (s.status == SessionStatus.WAITING_INPUT) "answer" else "approve", StateTone.WARN)
        }
    }
}

/** The device agent against the hub's version, with Update when it can update itself (web DaemonUpdate). */
@Composable
private fun DaemonUpdateLine(update: DeviceUpdate?, online: Boolean, onUpdate: () -> Unit) {
    val view = PeopleWords.deviceUpdateView(update, online)
    val words = view.words ?: return
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        StateWordText(words, view.tone)
        if (view.action) OutlinedButton(onClick = onUpdate, colors = outlineButtonColors(), border = outlineButtonBorder()) { Text("Update") }
    }
}

/** "Found 12 chats from Claude Code and Codex on studio. Import them?" with Import and Not now (web ImportOfferCard). */
@Composable
private fun OfferCard(offer: ImportOffer, onImport: () -> Unit, onNotNow: () -> Unit) {
    val c = Conclave.colors
    Surface(shape = RoundedCornerShape(12.dp), color = c.bg, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(offer.text, style = ConclaveType.body, color = c.fg)
            Text("Nothing is imported until you pick the chats. You see the cost first.", style = ConclaveType.meta, color = c.fg3)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 6.dp)) {
                OutlinedButton(onClick = onImport, colors = outlineButtonColors(), border = outlineButtonBorder()) { Text("Import") }
                TextButton(onClick = onNotNow) { Text("Not now", color = c.fg2) }
            }
        }
    }
}

/** Roots on a device: remove a folder, add one, Save (web RootsDialog). */
@Composable
private fun RootsDialog(d: Device, vm: DevicesViewModel, onClose: () -> Unit) {
    val c = Conclave.colors
    // only when it opens: the device reconnecting mid-edit must not wipe the edits
    var list by remember { mutableStateOf(d.roots) }
    var next by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("Roots on ${d.name}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Sessions may only read and write inside these folders. With none, they use the home folder.", style = ConclaveType.meta, color = c.fg3)
                list.forEach { r ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(r, style = CodeStyle, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                        TextButton(onClick = { list = list - r }) { Text("Remove", color = c.fg2) }
                    }
                }
                if (list.isEmpty()) Text("No roots. Sessions use the home folder.", style = ConclaveType.meta, color = c.fg3)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = next,
                        onValueChange = { next = it },
                        singleLine = true,
                        textStyle = CodeStyle,
                        placeholder = { Text("~/code") },
                        label = { Text("Folder to add") },
                        modifier = Modifier.weight(1f),
                    )
                    Spacer(Modifier.size(8.dp))
                    TextButton(enabled = next.isNotBlank(), onClick = {
                        list = PeopleWords.rootsToSave(list, next)
                        next = ""
                    }) { Text("Add") }
                }
            }
        },
        confirmButton = { TextButton(onClick = { vm.saveRoots(d, PeopleWords.rootsToSave(list, next), onClose) }) { Text("Save") } },
        dismissButton = { TextButton(onClick = onClose) { Text("Cancel") } },
    )
}
