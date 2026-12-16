package dev.conclave.app.ui.meetings

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.outlineButtonBorder
import dev.conclave.app.ui.common.outlineButtonColors
import dev.conclave.app.ui.common.solidButtonColors
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.ListenWords
import dev.conclave.client.model.Meeting
import kotlinx.coroutines.flow.MutableStateFlow

private val idle = MutableStateFlow(MeetingListener.Phase.IDLE)
private val none = MutableStateFlow<String?>(null)
private val empty = MutableStateFlow("")
private val no = MutableStateFlow(false)

/**
 * A meeting's live part (iPad MeetingLivePanel.swift, web MeetingPage): Listen on this device, the
 * words heard, Pause, Resume and End, Answer now, and Stop on an answer still streaming. While
 * another app listens, its answers still show in Answers below.
 */
@Composable
fun MeetingLivePanel(vm: MeetingDetailViewModel, meeting: Meeting, onEnd: () -> Unit) {
    val c = Conclave.colors
    val context = LocalContext.current
    val l = vm.listener
    val phase by (l?.phase ?: idle).collectAsState()
    val error by (l?.error ?: none).collectAsState()
    val caption by (l?.caption ?: empty).collectAsState()
    val onDevice by (l?.onDevice ?: no).collectAsState()
    val transcript by vm.transcript.collectAsStateWithLifecycle()
    var question by rememberSaveable { mutableStateOf("") }
    var tick by rememberSaveable { mutableStateOf(0) }
    val running = meeting.status == "live" || meeting.status == "paused"
    val mic = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { vm.listen(context); tick++ }
    val listen = { mic.launch(Manifest.permission.RECORD_AUDIO) }

    // the screen stays on while the mic is open, as the iPad's idle timer is off
    val view = LocalView.current
    DisposableEffect(phase) {
        view.keepScreenOn = phase == MeetingListener.Phase.LISTENING
        onDispose { view.keepScreenOn = false }
    }
    LaunchedEffect(meeting.status, phase, tick) { vm.pollLive() }
    // leaving the page (or the app) pauses: the mic never runs hidden
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { vm.pauseListening() }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        val holder = meeting.audioClientId
        if (phase == MeetingListener.Phase.IDLE && holder != null && !ListenWords.canListen(meeting, holder, MeetingListener.clientId(context))) {
            Text("Another app is listening ($holder). Answers show here as they come.", style = ConclaveType.body, color = c.fg3)
        } else {
            when (phase) {
                MeetingListener.Phase.IDLE, MeetingListener.Phase.STARTING -> {
                    Text(
                        if (meeting.status == "paused") "Paused." else "Conclave hears this device's microphone until you end the meeting. Keep the app open.",
                        style = ConclaveType.body,
                        color = c.fg3,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = listen,
                            enabled = phase == MeetingListener.Phase.IDLE,
                            colors = solidButtonColors(),
                            modifier = Modifier.weight(1f).heightIn(min = 48.dp).semantics { contentDescription = "meeting-listen" },
                        ) { Text(if (meeting.status == "paused") "Resume" else "Listen on this device") }
                        if (running) EndButton(onEnd, Modifier.weight(1f))
                    }
                }
                MeetingListener.Phase.LISTENING, MeetingListener.Phase.PAUSED -> {
                    val paused = phase == MeetingListener.Phase.PAUSED
                    Text(
                        if (paused) "Paused" else if (onDevice) "Listening, speech to text on this device" else "Listening",
                        style = ConclaveType.meta,
                        color = if (paused) c.warn else c.fault,
                    )
                    Text(caption.ifEmpty { "Waiting for speech…" }, style = ConclaveType.body, color = c.fg2, maxLines = 3)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (paused) {
                            Button(onClick = listen, colors = solidButtonColors(), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("Resume") }
                        } else {
                            OutlinedButton(onClick = { vm.pauseListening() }, colors = outlineButtonColors(), border = outlineButtonBorder(), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("Pause") }
                        }
                        EndButton(onEnd, Modifier.weight(1f))
                    }
                }
            }
        }
        error?.let { Text(it, style = ConclaveType.meta, color = c.fault) }
        if (running || phase == MeetingListener.Phase.LISTENING) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = question,
                    onValueChange = { question = it },
                    placeholder = { Text("A question, or empty for what was said last") },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
                OutlinedButton(
                    onClick = { vm.ask(question) { question = "" } },
                    colors = outlineButtonColors(),
                    border = outlineButtonBorder(),
                    modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = "meeting-answer-now" },
                ) { Text("Answer now") }
            }
            val streaming = transcript.answers.filter { it.state == "streaming" }
            streaming.forEach { a ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(a.question.ifBlank { "Answering…" }, style = ConclaveType.meta, color = c.signal, modifier = Modifier.weight(1f))
                    TextButton(onClick = { vm.cancelAnswer(a.id) }) { Text("Stop") }
                }
            }
            if (running && transcript.answers.isEmpty()) Text("No answers yet. A question from the room gets one.", style = ConclaveType.meta, color = c.fg3)
        }
    }
}

@Composable
private fun EndButton(onEnd: () -> Unit, modifier: Modifier) {
    OutlinedButton(onClick = onEnd, colors = outlineButtonColors(), border = outlineButtonBorder(), modifier = modifier.fillMaxWidth().heightIn(min = 48.dp)) {
        Text("End meeting", color = Conclave.colors.fault)
    }
}
