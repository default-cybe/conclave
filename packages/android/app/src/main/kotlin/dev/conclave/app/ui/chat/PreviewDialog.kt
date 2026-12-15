package dev.conclave.app.ui.chat

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.browserControl
import dev.conclave.client.browserLiveInput
import dev.conclave.client.logic.AppPreview
import dev.conclave.client.logic.LiveBrowser
import dev.conclave.client.model.BrowserFrame
import dev.conclave.client.model.PreviewConfirm
import dev.conclave.client.model.PreviewLog
import dev.conclave.client.model.PreviewPick
import dev.conclave.client.model.PreviewState
import dev.conclave.client.previewLogs
import dev.conclave.client.previewPick
import dev.conclave.client.previewReload
import dev.conclave.client.previewStart
import dev.conclave.client.previewState
import dev.conclave.client.previewStop
import dev.conclave.client.previewView
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.Base64

/**
 * A Code session's Preview (web features/preview/PreviewPane.tsx, iPad AppPreviewPane): the app the
 * session runs, live in its own browser on the hub. Start and Stop, the width (390, 768, 1440), the
 * theme, Reload, Pick (a tap picks the element under it and the owner says what should change), the
 * console, and Take over. Full screen on a phone, as the web's bottom sheet.
 */
@Composable
internal fun PreviewDialog(sessionId: String, onPick: (String) -> Unit, onClose: () -> Unit) {
    val c = Conclave.colors
    val hub = LocalAppContainer.current.hub
    val scope = rememberCoroutineScope()
    var st by remember { mutableStateOf<PreviewState?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var width by remember { mutableStateOf(AppPreview.widths.first()) }
    var dark by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    var held by remember { mutableStateOf(false) }
    var pick by remember { mutableStateOf<PreviewPick?>(null) }
    var confirm by remember { mutableStateOf<PreviewConfirm?>(null) }
    var consoleOpen by remember { mutableStateOf(false) }
    var entries by remember { mutableStateOf<List<PreviewLog>>(emptyList()) }
    val logCount = st?.logs ?: 0

    LaunchedEffect(sessionId) {
        while (true) {
            runCatching { hub.api { it.previewState(sessionId) } }.onSuccess { st = it }
            delay(AppPreview.STATE_MS)
        }
    }
    // the console reloads when the state poll says the log grew
    LaunchedEffect(consoleOpen, logCount) {
        if (consoleOpen) runCatching { hub.api { it.previewLogs(sessionId) } }.onSuccess { entries = it }
    }
    fun act(what: String, fn: suspend () -> Unit) {
        busy = what
        problem = null
        scope.launch {
            try {
                fn()
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                problem = e.message ?: "$what did not work."
            }
            busy = null
        }
    }
    fun start(command: String? = null) = act("Starting") {
        val s = hub.api { it.previewStart(sessionId, command) }
        confirm = s.confirm
        if (s.confirm != null) return@act
        st = s
        hub.api { it.previewView(sessionId, width, dark) }
    }
    fun view(w: Int, d: Boolean) {
        width = w
        dark = d
        if (st?.running == true) act("Resizing") { hub.api { it.previewView(sessionId, w, d) } }
    }
    val running = st?.running == true

    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.fillMaxSize().background(c.bg).verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Preview" + (st?.name?.let { " \u00b7 $it" } ?: ""), style = ConclaveType.title, color = c.fg, maxLines = 1, modifier = Modifier.weight(1f))
                TextButton(onClick = onClose) { Text("Close") }
            }
            if (running) {
                Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically) {
                    AppPreview.widths.forEach { w ->
                        TextButton(onClick = { view(w, dark) }) { Text("$w", color = if (w == width) c.fg else c.fg3, style = ConclaveType.meta) }
                    }
                    TextButton(onClick = { view(width, !dark) }) { Text(if (dark) "Light theme" else "Dark theme", style = ConclaveType.meta) }
                    TextButton(onClick = { act("Reloading") { hub.api { it.previewReload(sessionId) } } }) { Text("Reload", style = ConclaveType.meta) }
                    TextButton(onClick = { picking = !picking }, enabled = !held) {
                        Text(if (picking) "Stop picking" else "Pick", style = ConclaveType.meta, color = if (picking) c.signal else c.fg2)
                    }
                }
                val pickAt: (Double, Double, Double, Double, BrowserFrame) -> Unit = { x, y, w, h, f ->
                    val (px, py) = AppPreview.pagePoint(x, y, w, h, f)
                    act("Picking") { pick = hub.api { it.previewPick(sessionId, px, py) } }
                }
                val click: (Double, Double, Double, Double, BrowserFrame) -> Unit = { x, y, w, h, f ->
                    scope.launch { runCatching { hub.api { it.browserLiveInput(sessionId, LiveBrowser.click(x, y, w, h, f)) } } }
                }
                // held, a tap clicks the page; picking, it picks the element under it
                LivePage(sessionId, held, onProblem = { if (it != null) problem = it }, onTap = if (held) click else pickAt.takeIf { picking }, modifier = Modifier.heightIn(max = 560.dp))
                Text(problem ?: AppPreview.help(picking, held, st?.url), style = ConclaveType.meta, color = if (problem == null) c.fg3 else c.fault)
                pick?.let { p -> PickCard(p, onAdd = { msg -> onPick(msg); pick = null }, onDiscard = { pick = null }) }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    TextButton(onClick = { act("Stopping") { st = hub.api { it.previewStop(sessionId) } } }, enabled = busy != "Stopping") { Text("Stop") }
                    TextButton(onClick = { consoleOpen = !consoleOpen }) { Text("Console" + if (logCount > 0) " ($logCount)" else "") }
                    Row(Modifier.weight(1f)) {}
                    Button(onClick = {
                        act(if (held) "Giving back" else "Taking over") {
                            held = hub.api { it.browserControl(sessionId, !held) }.held
                            if (held) picking = false
                        }
                    }, enabled = busy == null) { Text(if (held) "Give back" else "Take over") }
                }
                if (consoleOpen) {
                    Column(Modifier.fillMaxWidth().background(c.bgSunk, RoundedCornerShape(6.dp)).padding(10.dp)) {
                        if (entries.isEmpty()) Text("No errors or warnings yet.", style = ConclaveType.meta, color = c.fg3)
                        // page text: shown, never run
                        entries.forEach { e ->
                            Text(e.text + (AppPreview.shownUrl(e)?.let { " $it" } ?: ""), style = ConclaveType.code, color = if (AppPreview.isFault(e)) c.fault else c.fg2)
                        }
                    }
                }
            } else {
                Text("Run the app from .conclave/launch.json or .claude/launch.json and see it here. The agent can screenshot and click it too.", style = ConclaveType.body, color = c.fg2)
                problem?.let { Text(it, style = ConclaveType.meta, color = c.fault) }
                Button(onClick = { start() }, enabled = busy == null) { Text(if (busy == "Starting") "Starting" else "Start") }
            }
        }
    }
    confirm?.let { cf ->
        AlertDialog(
            onDismissRequest = { confirm = null },
            title = { Text("Run this command?") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("launch.json configuration \"${cf.name}\" runs this on the session's device. This folder is not trusted, so it does not run until you say so.")
                    Text(cf.command, style = ConclaveType.code, modifier = Modifier.fillMaxWidth().background(c.bgSunk, RoundedCornerShape(6.dp)).padding(8.dp))
                }
            },
            confirmButton = { Button(onClick = { start(cf.command) }) { Text("Run") } },
            dismissButton = { TextButton(onClick = { confirm = null }) { Text("Cancel") } },
        )
    }
}

/** The picked element: where it is, a crop, and what should change. Add puts it in the composer. */
@Composable
private fun PickCard(p: PreviewPick, onAdd: (String) -> Unit, onDiscard: () -> Unit) {
    val c = Conclave.colors
    var note by remember { mutableStateOf("") }
    val crop = remember(p.image) { p.image?.let { runCatching { Base64.getDecoder().decode(it).let { b -> BitmapFactory.decodeByteArray(b, 0, b.size) } }.getOrNull() } }
    Column(
        Modifier.fillMaxWidth().background(c.bgRaise, RoundedCornerShape(8.dp)).border(1.dp, c.rule, RoundedCornerShape(8.dp)).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(AppPreview.place(p), style = ConclaveType.code, color = c.fg2, maxLines = 1)
        if (p.pick.components.isNotEmpty()) Text(p.pick.components.joinToString(" < "), style = ConclaveType.meta, color = c.fg3, maxLines = 1)
        crop?.let { Image(it.asImageBitmap(), contentDescription = "The picked element", modifier = Modifier.heightIn(max = 160.dp)) }
        OutlinedTextField(note, { note = it }, label = { Text("What should change here?") }, modifier = Modifier.fillMaxWidth())
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            TextButton(onClick = onDiscard) { Text("Discard") }
            Button(onClick = { AppPreview.message(p, note)?.let(onAdd) }, enabled = note.isNotBlank()) { Text("Add to message") }
        }
    }
}
