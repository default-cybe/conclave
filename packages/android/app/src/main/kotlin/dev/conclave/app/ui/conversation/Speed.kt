@file:OptIn(ExperimentalFoundationApi::class)

package dev.conclave.app.ui.conversation

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.LiveRate
import dev.conclave.client.logic.Speed
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.Message
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive

/*
 * Generation speed in the transcript (Settings > Appearance, Show generation
 * speed), as the web's features/chat/Speed.tsx: the live estimate next to the
 * status line while a reply streams, and the hub's exact figure under a
 * finished reply.
 */

@Composable
private fun showSpeed(): Boolean {
    val settings by LocalAppContainer.current.settings.state.collectAsStateWithLifecycle()
    return settings?.showSpeed ?: true
}

/** " · 42 tok/s" while [sessionId] streams text or thinking; nothing below 1 tok/s. Counted from here on, so it shows after a second or two. */
@Composable
fun LiveSpeed(sessionId: String) {
    if (!showSpeed()) return
    val hub = LocalAppContainer.current.hub
    val meter = remember(sessionId) { LiveRate() }
    var rate by remember(sessionId) { mutableDoubleStateOf(0.0) }
    LaunchedEffect(sessionId) {
        hub.events.collect { e ->
            if (e is EngineEvent.MessageDelta && e.sessionId == sessionId) meter.add(e.kind, e.text.length, System.currentTimeMillis())
        }
    }
    LaunchedEffect(sessionId) {
        while (isActive) {
            delay(1_000)
            rate = meter.tick(System.currentTimeMillis())
        }
    }
    val words = Speed.rateWords(rate)
    if (words.isEmpty()) return
    Text(
        " · $words",
        style = ConclaveType.metaNum,
        color = Conclave.colors.fg3,
        maxLines = 1,
        modifier = Modifier.semantics { contentDescription = "$words, estimated from the streamed text" },
    )
}

/** The loaded transcript of the open chat or session, for the chat's average speed in a reply's speed tap. */
val LocalChatMessages = androidx.compose.runtime.compositionLocalOf<List<Message>> { emptyList() }

/** "61 tok/s" from a finished reply's usage; a long press shows the tokens and times. Nothing without the hub's figures. */
@Composable
fun TurnSpeedText(messages: List<Message>, tint: Color) {
    if (!showSpeed()) return
    val speed = remember(messages) { Speed.turn(messages) } ?: return
    val words = Speed.rateWords(speed.rate)
    if (words.isEmpty()) return
    var open by remember { mutableStateOf(false) }
    Box {
        Text(
            words,
            style = ConclaveType.metaNum,
            color = tint,
            maxLines = 1,
            modifier = Modifier
                .semantics { contentDescription = "$words, ${speed.detail}" }
                .combinedClickable(onClick = { open = true }, onLongClick = { open = true }, onLongClickLabel = "Show details")
                .padding(horizontal = 4.dp, vertical = 12.dp),
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            Text(speed.detail, style = ConclaveType.meta, color = Conclave.colors.fg2, modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp))
            // the chat's average under the Next look (web features/next/chat/Speed.tsx): all its replies' output tokens over their generation time
            val all = if (dev.conclave.app.ui.theme.LocalNext.current != null) LocalChatMessages.current else emptyList()
            val chat = remember(all) { Speed.turn(all) }?.let { Speed.rateWords(it.rate) }.orEmpty()
            if (chat.isNotEmpty()) Text("This chat: $chat on average", style = ConclaveType.metaNum, color = Conclave.colors.fg2, modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp))
        }
    }
}
