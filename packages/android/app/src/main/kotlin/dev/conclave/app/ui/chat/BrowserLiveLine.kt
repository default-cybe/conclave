package dev.conclave.app.ui.chat

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.browserControl
import dev.conclave.client.browserLive
import dev.conclave.client.browserLiveFrame
import dev.conclave.client.browserLiveInput
import dev.conclave.client.closeBrowserLive
import dev.conclave.client.logic.LiveBrowser
import dev.conclave.client.model.BrowserFrame
import dev.conclave.client.model.BrowserLiveState
import dev.conclave.client.model.Message
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import java.util.Base64

/**
 * "Browser, working on example.com" above the composer while a browser call
 * runs or the session's tab is open on the hub (web BrowserLive, iPad
 * BrowserLiveLine). Watch opens the page live; Take over hands it to you.
 * [preview]: a Code session's Preview switch on the same row (web PreviewButton);
 * [onPick] gets the message a picked element becomes.
 */
@Composable
fun BrowserLiveLine(sessionId: String, messages: List<Message>, runningTools: Set<String>, preview: Boolean = false, onPick: (String) -> Unit = {}) {
    val c = Conclave.colors
    val hub = LocalAppContainer.current.hub
    val (used, running) = remember(messages, runningTools) { LiveBrowser.calls(messages, runningTools) }
    var live by remember(sessionId) { mutableStateOf<BrowserLiveState?>(null) }
    var open by remember(sessionId) { mutableStateOf(false) }
    val visible by hub.visible.collectAsState()
    // the hub is asked every 3 s while the browser works, is open or is watched; closed, again on the next browser call, Watch or coming back
    LaunchedEffect(sessionId, used, running, open, visible) {
        if (!used || !visible) return@LaunchedEffect
        while (true) {
            val read = runCatching { hub.api { it.browserLive(sessionId) } }.onSuccess { live = it }
            // a failed read is no closed browser: only a confirmed close or a refusal stops asking
            if (!LiveBrowser.keepAsking(running, live, open, read.exceptionOrNull())) break
            delay(3_000)
        }
    }
    var previewOpen by remember(sessionId) { mutableStateOf(false) }
    val shown = LiveBrowser.show(used, running, live) || open
    if (!shown && !preview) return
    val held = live?.held == true
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (preview) TextButton(onClick = { previewOpen = true }) { Text("Preview", style = ConclaveType.meta, color = if (previewOpen) c.fg else c.fg3) }
        if (shown) {
            Row(
                Modifier.weight(1f)
                    .clip(RoundedCornerShape(18.dp)).background(c.bgRaise).border(1.dp, c.rule, RoundedCornerShape(18.dp))
                    .clickable(onClickLabel = "Watch the browser") { open = true }.heightIn(min = 36.dp).padding(horizontal = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(LiveBrowser.words(live, running), style = ConclaveType.meta, color = if (held) c.warn else if (running) c.signal else c.fg2, maxLines = 1, modifier = Modifier.weight(1f))
                Text("Watch", style = ConclaveType.meta, color = c.fg3)
            }
        }
    }
    if (previewOpen) PreviewDialog(sessionId, onPick = onPick, onClose = { previewOpen = false })
    if (open) {
        BrowserLiveDialog(sessionId, live, onLive = { live = it }) {
            open = false
            // closing stops the frames and gives a held browser back
            if (live?.held == true) live = live?.copy(held = false)
        }
    }
}

/** The page, live: a frame about twice a second. Held, a tap clicks the page, a swipe scrolls it, and text and Enter go to it. */
@Composable
private fun BrowserLiveDialog(sessionId: String, live: BrowserLiveState?, onLive: (BrowserLiveState) -> Unit, onClose: () -> Unit) {
    val c = Conclave.colors
    val hub = LocalAppContainer.current.hub
    val scope = rememberCoroutineScope()
    val held = live?.held == true
    var problem by remember { mutableStateOf<String?>(null) }
    var text by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    fun send(events: List<JsonElement>) {
        scope.launch { runCatching { hub.api { it.browserLiveInput(sessionId, events) } }.onFailure { problem = it.message } }
    }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.fillMaxSize().background(c.bg).verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(if (held) "You have the browser" else "The assistant\u2019s browser", style = ConclaveType.title, color = c.fg, modifier = Modifier.weight(1f))
                TextButton(
                    enabled = !busy && (held || live?.open != false),
                    onClick = {
                        busy = true
                        scope.launch {
                            runCatching { hub.api { it.browserControl(sessionId, !held) } }.onSuccess(onLive).onFailure { problem = it.message }
                            busy = false
                        }
                    },
                ) { Text(if (held) "Give back" else "Take over") }
                TextButton(onClick = onClose) { Text("Close") }
            }
            Text(if (held) "The assistant waits until you give it back." else "Live. Take over to click and type yourself; the assistant waits meanwhile.", style = ConclaveType.body, color = c.fg2)
            val click: (Double, Double, Double, Double, BrowserFrame) -> Unit = { x, y, w, h, f -> send(LiveBrowser.click(x, y, w, h, f)) }
            LivePage(sessionId, held, onProblem = { problem = it }, onTap = click.takeIf { held })
            if (held) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(text, { text = it }, label = { Text("Type into the page") }, singleLine = true, modifier = Modifier.weight(1f))
                    TextButton(onClick = { send(LiveBrowser.type(text)); text = "" }, enabled = text.isNotEmpty()) { Text("Send") }
                    TextButton(onClick = { send(LiveBrowser.press("Enter")) }) { Text("Enter") }
                }
            }
            Text(
                problem ?: if (held) "Tap the page to click, swipe to scroll, or type in the box and press Send. Give back when you are done." else "Watching. The picture follows the page about twice a second.",
                style = ConclaveType.meta,
                color = if (problem == null) c.fg3 else c.fault,
            )
        }
    }
}

/**
 * The session's tab on the hub, a frame about twice a second, shared by Watch and the Preview
 * (web RemotePage). A tap goes to [onTap] in the page's box; held, a swipe scrolls the page.
 * Leaving stops the frames and gives a held browser back.
 */
@Composable
internal fun LivePage(
    sessionId: String,
    held: Boolean,
    onProblem: (String?) -> Unit,
    onTap: ((x: Double, y: Double, w: Double, h: Double, frame: BrowserFrame) -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val c = Conclave.colors
    val hub = LocalAppContainer.current.hub
    val scope = rememberCoroutineScope()
    var frame by remember { mutableStateOf<BrowserFrame?>(null) }
    var picture by remember { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(sessionId) {
        try {
            while (true) {
                try {
                    hub.api { it.browserLiveFrame(sessionId, frame?.seq ?: 0) }?.let { f ->
                        picture = withContext(Dispatchers.Default) { Base64.getDecoder().decode(f.data).let { b -> BitmapFactory.decodeByteArray(b, 0, b.size) } }
                        frame = f
                        onProblem(null)
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    onProblem(e.message ?: "The page did not load.")
                }
                delay(500)
            }
        } finally {
            withContext(NonCancellable) { runCatching { hub.api { it.closeBrowserLive(sessionId) } } }
        }
    }
    val f = frame
    val p = picture
    if (f != null && p != null) {
        Image(
            p.asImageBitmap(),
            contentDescription = null,
            contentScale = ContentScale.Fit,
            modifier = modifier.fillMaxWidth().aspectRatio((f.width / maxOf(f.height, 1.0)).toFloat())
                .clip(RoundedCornerShape(6.dp)).border(1.dp, c.rule, RoundedCornerShape(6.dp))
                .semantics { contentDescription = if (onTap != null) "The page on the hub. Tap to click." else "The page on the hub, live" }
                .pointerInput(onTap, f) {
                    val tap = onTap ?: return@pointerInput
                    detectTapGestures { o -> tap(o.x.toDouble(), o.y.toDouble(), size.width.toDouble(), size.height.toDouble(), f) }
                }
                .pointerInput(held, f) {
                    if (!held) return@pointerInput
                    var dy = 0f
                    detectVerticalDragGestures(
                        onDragEnd = {
                            LiveBrowser.scroll(-dy.toDouble(), size.height.toDouble(), f)?.let { e ->
                                scope.launch { runCatching { hub.api { it.browserLiveInput(sessionId, e) } }.onFailure { onProblem(it.message) } }
                            }
                            dy = 0f
                        },
                        onVerticalDrag = { _, d -> dy += d },
                    )
                },
        )
    } else {
        Box(modifier.fillMaxWidth().heightIn(min = 220.dp).background(c.bgSunk, RoundedCornerShape(6.dp)), contentAlignment = Alignment.Center) {
            Text("Opening the page", style = ConclaveType.meta, color = c.fg3)
        }
    }
}
