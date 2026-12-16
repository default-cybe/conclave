package dev.conclave.app.ui.panel

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.MenuOpen
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.ConclaveApp
import dev.conclave.app.data.CodeDefaults
import dev.conclave.app.ui.canvas.CanvasListViewModel
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.Glyphs
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.Mark
import dev.conclave.app.ui.common.rememberInboxCount
import dev.conclave.app.ui.common.hubName
import dev.conclave.app.ui.conversation.CodeWhereSheet
import dev.conclave.app.ui.home.ModeSwitch
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.Canvas
import dev.conclave.client.logic.CanvasFile
import dev.conclave.client.logic.Drawer
import dev.conclave.client.logic.Start
import dev.conclave.client.logic.StartMode
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

/** The docs, and the release notes (web AccountMenu.tsx). */
const val HELP_URL = "https://conclave.dymnitguys.com/details.html"
const val RELEASES_URL = "https://github.com/default-cybe/conclave/releases"

/**
 * The account menu (web AccountMenu.tsx): who is signed in, Settings, Usage,
 * Devices, the hub's update when one waits (the owner's), Get help, What's
 * new, Report a problem (the owner's: Logs), Log out. The phone is paired to
 * one hub account, so there is no Switch to or Add account (Settings has Scan
 * a new code).
 */
@Composable
internal fun AccountMenu(open: Boolean, onDismiss: () -> Unit, onSettings: () -> Unit, onUsage: () -> Unit, onDevices: () -> Unit, onLogs: () -> Unit) {
    val container = LocalAppContainer.current
    val hub = container.hub
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val c = Conclave.colors
    val me by hub.me.collectAsStateWithLifecycle()
    val owner = me?.isOwner == true
    var latest by remember { mutableStateOf<String?>(null) }
    var confirmOut by remember { mutableStateOf(false) }
    LaunchedEffect(open, owner) {
        if (!open || !owner) return@LaunchedEffect
        val u = runCatching { hub.api { it.hubUpdate() } }.getOrNull()
        latest = if ((u?.get("available") as? JsonPrimitive)?.booleanOrNull == true) ((u["latest"] as? JsonObject)?.get("version") as? JsonPrimitive)?.contentOrNull else null
    }
    fun go(then: () -> Unit) {
        onDismiss()
        then()
    }
    fun web(url: String) = go { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } }
    DropdownMenu(expanded = open, onDismissRequest = onDismiss) {
        (me?.email ?: hubName() ?: "Hub").let { Text(it, style = ConclaveType.meta, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) }
        DropdownMenuItem(text = { Text("Settings") }, onClick = { go(onSettings) })
        DropdownMenuItem(text = { Text("Usage") }, onClick = { go(onUsage) })
        DropdownMenuItem(text = { Text("Devices") }, onClick = { go(onDevices) })
        latest?.let { v ->
            DropdownMenuItem(text = { Text("Update to $v") }, trailingIcon = { Box(Modifier.size(7.dp).background(c.signal, CircleShape)) }, onClick = { go(onSettings) })
        }
        HorizontalDivider(thickness = 1.dp, color = c.rule)
        DropdownMenuItem(text = { Column { Text("Get help"); Text("How Conclave works", style = ConclaveType.meta, color = c.fg3) } }, onClick = { web(HELP_URL) })
        DropdownMenuItem(text = { Text("What's new") }, onClick = { web(RELEASES_URL) })
        // the hub's logs are the owner's
        if (owner) DropdownMenuItem(text = { Column { Text("Report a problem"); Text("Download the hub logs", style = ConclaveType.meta, color = c.fg3) } }, onClick = { go(onLogs) })
        HorizontalDivider(thickness = 1.dp, color = c.rule)
        DropdownMenuItem(text = { Text("Log out") }, onClick = { go { confirmOut = true } })
    }
    if (confirmOut) {
        ConfirmDialog(
            title = "Sign out?",
            text = "This signs the app out of the hub and deletes the stored token. Pair again with a new code.",
            confirmLabel = "Sign out",
            destructive = true,
            onConfirm = {
                confirmOut = false
                scope.launch { (context.applicationContext as ConclaveApp).signOut() }
            },
            onDismiss = { confirmOut = false },
        )
    }
}

/**
 * Canvas in the panel (web SideFiles): "Programs and workflows" with New,
 * the files by folder, then All of Canvas. A member's New asks for a device
 * and folder (Code's sheet), as on the Canvas page.
 */
@Composable
internal fun CanvasPanelList(onOpen: (CanvasFile) -> Unit, isOpen: (CanvasFile) -> Boolean, onAll: () -> Unit, modifier: Modifier) {
    val hub = LocalAppContainer.current.hub
    val vm: CanvasListViewModel = viewModel(key = "canvas-panel") { CanvasListViewModel(hub) }
    val groups by vm.groups.collectAsStateWithLifecycle()
    val askFolder by vm.askFolder.collectAsStateWithLifecycle()
    val creating by vm.creating.collectAsStateWithLifecycle()
    var where by remember { mutableStateOf(CodeDefaults()) }
    val c = Conclave.colors
    LazyColumn(modifier) {
        item(key = "head") {
            Row(Modifier.fillMaxWidth().padding(start = 12.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Programs and workflows", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.weight(1f))
                TextButton(onClick = { vm.newProgram(onMade = onOpen) }, enabled = !creating) { Text("New") }
            }
        }
        val list = groups
        if (list != null && list.isEmpty()) {
            item(key = "empty") { Text("Programs (flows/*.flow.ts in a Code session's folder) and workflows show up here.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) }
        }
        list.orEmpty().forEach { g ->
            item(key = "h:${g.label}") { Text(g.label, style = ConclaveType.meta, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 12.dp, top = 12.dp, bottom = 4.dp)) }
            items(g.files, key = { f -> Canvas.rowKey(g.label, f) }) { f ->
                val on = isOpen(f)
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 44.dp).clip(RoundedCornerShape(10.dp)).background(if (on) c.surface2 else Color.Transparent).clickable { onOpen(f) }.padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(f.title, style = ConclaveType.body, color = if (on) c.fg else c.fg2, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    if (f is CanvasFile.Workflow && f.live) Text("running", style = ConclaveType.meta, color = c.signal)
                    else if (f is CanvasFile.Workflow && f.failed) Text("failed", style = ConclaveType.meta, color = c.fault)
                }
            }
        }
        item(key = "all") {
            Text("All of Canvas", style = ConclaveType.body, color = c.fg3, modifier = Modifier.fillMaxWidth().padding(top = 8.dp).heightIn(min = 44.dp).clip(RoundedCornerShape(10.dp)).clickable(onClick = onAll).padding(horizontal = 12.dp, vertical = 12.dp))
        }
    }
    if (askFolder) {
        CodeWhereSheet(d = where, onChange = { where = it }, onDone = { vm.newProgram(where.device, where.cwd, onOpen) }, onDismiss = { vm.askFolder.value = false }, done = if (creating) "Creating" else "Create")
    }
}

/**
 * The folded panel on a tablet (web Sidebar.tsx Folded): a strip of icons,
 * the mark (Home), the modes, Open the side panel, New, Search, the Inbox
 * with a dot while something waits, Meetings while it is on (a dot while one
 * listens), and the account at its foot.
 */
@Composable
fun FoldedPanel(
    mode: StartMode,
    onMode: (StartMode) -> Unit,
    inCanvas: Boolean,
    onCanvas: () -> Unit,
    onMoreModes: () -> Unit,
    onUnfold: () -> Unit,
    onNew: () -> Unit,
    onSearch: () -> Unit,
    onSettings: () -> Unit,
    onUsage: () -> Unit,
    onDevices: () -> Unit,
    onLogs: () -> Unit,
    onHome: () -> Unit,
    inInbox: Boolean,
    onInbox: () -> Unit,
    inMeetings: Boolean,
    onMeetings: () -> Unit,
) {
    val hub = LocalAppContainer.current.hub
    val owner by hub.ownerName.collectAsStateWithLifecycle()
    val connection by hub.connection.collectAsStateWithLifecycle()
    val me by hub.me.collectAsStateWithLifecycle()
    val inbox = rememberInboxCount()
    val c = Conclave.colors
    var menu by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxHeight().statusBarsPadding().navigationBarsPadding().padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Box(Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)).clickable(onClickLabel = "Home", onClick = onHome), contentAlignment = Alignment.Center) {
            Mark(size = 24.dp, label = "Conclave, Home")
        }
        ModeSwitch(mode, onChange = onMode, canvas = inCanvas, onCanvas = onCanvas, onMore = onMoreModes, compact = true, vertical = true)
        IconButton(onClick = onUnfold) { Icon(Icons.AutoMirrored.Outlined.MenuOpen, contentDescription = "Open the side panel", tint = c.fg2) }
        IconButton(onClick = onNew) { Icon(Glyphs.NewChat, contentDescription = "New", tint = c.fg2, modifier = Modifier.size(20.dp)) }
        IconButton(onClick = onSearch) { Icon(Icons.Outlined.Search, contentDescription = "Search", tint = c.fg2) }
        Strip(Icons.Outlined.Inbox, if (inbox > 0) "Inbox, $inbox waiting on you" else "Inbox", inInbox, if (inbox > 0) c.warn else null, onInbox)
        if (Start.modeOn(me?.preferences, "meetings") || inMeetings) {
            val live = rememberMeetingMeta(open = true) == "Live"
            Strip(Icons.Outlined.Event, if (live) "Meetings, one listening" else "Meetings", inMeetings, if (live) c.fault else null, onMeetings)
        }
        Spacer(Modifier.weight(1f))
        Box {
            val account = Drawer.account(owner, hubName(), connection, noNetwork = false)
            Box(Modifier.size(36.dp).background(c.surface2, CircleShape).clickable(onClickLabel = "Account") { menu = true }, contentAlignment = Alignment.Center) {
                Text(account.initial, style = ConclaveType.rowTitle, color = c.fg)
            }
            AccountMenu(menu, onDismiss = { menu = false }, onSettings = onSettings, onUsage = onUsage, onDevices = onDevices, onLogs = onLogs)
        }
    }
}

/** A page in the folded strip: the open one on a fill, [dot] at its corner while something waits. */
@Composable
private fun Strip(icon: ImageVector, label: String, on: Boolean, dot: Color?, onClick: () -> Unit) {
    val c = Conclave.colors
    Box(Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)).background(if (on) c.surface2 else Color.Transparent).clickable(onClick = onClick).semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
        Icon(icon, contentDescription = null, tint = if (on) c.fg else c.fg2)
        if (dot != null) Box(Modifier.align(Alignment.TopEnd).padding(8.dp).size(7.dp).background(dot, CircleShape))
    }
}
