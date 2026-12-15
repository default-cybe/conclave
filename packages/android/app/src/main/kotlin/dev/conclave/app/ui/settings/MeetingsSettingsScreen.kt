package dev.conclave.app.ui.settings

import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.outlineButtonBorder
import dev.conclave.app.ui.common.outlineButtonColors
import dev.conclave.app.ui.common.solidButtonColors
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.MeetingRecord
import dev.conclave.client.setSecret
import dev.conclave.client.sttTest
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/**
 * Settings, Meetings (web settings/meetings.tsx): where a meeting's speech
 * becomes text. The key goes to the hub as secret stt.<provider> and never
 * comes back. The overlay's placement is the desktop app's own, so it is not
 * here.
 */
@Composable
fun MeetingsSettingsScreen(onBack: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val me by hub.me.collectAsStateWithLifecycle()
    val member = me?.role == "member"
    val scope = rememberCoroutineScope()
    val snackbar = rememberToasts()
    val context = LocalContext.current
    val c = Conclave.colors
    var chosen by remember { mutableStateOf<String?>(null) }
    var values by remember { mutableStateOf<Set<String>>(emptySet()) }
    var error by remember { mutableStateOf<String?>(null) }
    var open by remember { mutableStateOf<String?>(null) }
    var key by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf<String?>(null) }
    var test by remember { mutableStateOf<Triple<String, Boolean, String>?>(null) }

    suspend fun load() {
        val r = hub.api { it.config() }
        val set = ((r.config["meetings"] as? JsonObject)?.get("stt") as? JsonPrimitive)?.contentOrNull
        values = MeetingRecord.secretValues(r.secrets)
        chosen = MeetingRecord.chosenStt(set, member, values)
        if (open == null) open = chosen
    }

    fun run(what: String, block: suspend () -> Unit, after: () -> Unit = {}) {
        scope.launch {
            busy = what
            try {
                block()
                load()
                after()
            } catch (e: Exception) {
                snackbar.showSnackbar("Could not save. ${errorText(e)}")
            }
            busy = null
        }
    }

    LaunchedEffect(member) { runCatching { load() }.onFailure { error = errorText(it) } }

    Scaffold(topBar = { TopBar("Meetings", onBack = onBack) }, snackbarHost = { ToastHost(snackbar) }, containerColor = c.bg) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            val ch = chosen
            val o = open
            when {
                error != null -> Note("Could not load the meeting settings. $error", c.fault)
                ch == null || o == null -> Note("Loading")
                else -> {
                    val keyed = { p: String -> p == "local" || MeetingRecord.sttSecret(p) in values }
                    val p = MeetingRecord.STT_CHOICES.first { it.id == o }
                    Group("Speech to text", first = true)
                    Note("Where what is said in a meeting becomes text. A cloud service is faster and more accurate; the desktop app streams the audio straight to it with a short-lived token, and your key stays on the hub.")
                    NavRow("In use", MeetingRecord.sttInUse(ch, keyed), chevron = false, onClick = {})
                    MeetingRecord.STT_CHOICES.forEach { s ->
                        val marks = listOfNotNull(
                            "Recommended".takeIf { s.recommended },
                            "Chosen".takeIf { s.id == ch },
                            "Key saved".takeIf { s.id != "local" && keyed(s.id) },
                        )
                        CheckRow((listOf(s.name) + marks).joinToString(" · "), selected = s.id == o, onClick = {
                            open = s.id
                            key = ""
                            test = null
                        })
                        Note(s.line + (s.free?.let { " $it" } ?: ""))
                    }

                    Group(p.name)
                    if (p.id == "local") Note("Slower, uses your computer. The model downloads in the desktop app the first time you pick Local, never before.")
                    p.signup?.let { url ->
                        NavRow("Get a key", "Sign up, then copy the API key from the dashboard. ${MeetingRecord.host(url)}", onClick = {
                            runCatching { CustomTabsIntent.Builder().build().launchUrl(context, Uri.parse(url)) }
                        })
                    }
                    if (p.id != "local") {
                        Column(Modifier.padding(horizontal = 20.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("Key", style = ConclaveType.body, color = c.fg)
                            Text(if (keyed(p.id)) "Saved on the hub. Paste a new one to replace it." else "Not saved.", style = ConclaveType.meta, color = c.fg3)
                            OutlinedTextField(
                                value = key,
                                onValueChange = { key = it },
                                placeholder = { Text(if (keyed(p.id)) "Paste a new key" else "API key") },
                                singleLine = true,
                                visualTransformation = PasswordVisualTransformation(),
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(
                                    onClick = { run("key", { hub.api { it.setSecret("values", MeetingRecord.sttSecret(p.id), key.trim()) } }) { key = "" } },
                                    enabled = key.isNotBlank() && busy == null,
                                    colors = solidButtonColors(),
                                    modifier = Modifier.heightIn(min = 48.dp),
                                ) { Text(if (busy == "key") "Saving" else "Save") }
                                if (keyed(p.id)) {
                                    TextButton(onClick = { run("rmkey", { hub.api { it.setSecret("values", MeetingRecord.sttSecret(p.id), null) } }) }, enabled = busy == null, modifier = Modifier.heightIn(min = 48.dp)) {
                                        Text(if (busy == "rmkey") "Removing" else "Remove", color = c.fault)
                                    }
                                }
                            }
                        }
                    }
                    Column(Modifier.padding(horizontal = 20.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(if (p.id == ch) "In use" else "Use it", style = ConclaveType.body, color = c.fg)
                        Text(
                            when {
                                p.id == ch -> "Meetings use ${p.name}."
                                member -> "Your meetings use your first saved key: Deepgram, then AssemblyAI."
                                else -> "Make meetings use ${p.name}."
                            },
                            style = ConclaveType.meta,
                            color = c.fg3,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (p.id != "local") {
                                OutlinedButton(
                                    onClick = {
                                        scope.launch {
                                            busy = "test"
                                            test = null
                                            test = runCatching { hub.api { it.sttTest(p.id) } }.fold({ Triple(p.id, it.ok, it.message) }, { Triple(p.id, false, errorText(it)) })
                                            busy = null
                                        }
                                    },
                                    enabled = keyed(p.id) && busy == null,
                                    colors = outlineButtonColors(),
                                    border = outlineButtonBorder(),
                                    modifier = Modifier.heightIn(min = 48.dp),
                                ) { Text(if (busy == "test") "Testing" else "Test") }
                            }
                            if (p.id != ch && !member) {
                                Button(
                                    onClick = { run("use", { hub.api { it.updateConfig(patchAt(JsonPrimitive(p.id), "meetings", "stt")) } }) },
                                    enabled = busy == null,
                                    colors = solidButtonColors(),
                                    modifier = Modifier.heightIn(min = 48.dp),
                                ) { Text(if (busy == "use") "Saving" else "Use ${p.name}") }
                            }
                        }
                        test?.takeIf { it.first == p.id }?.let { (_, ok, message) ->
                            Text((if (ok) "Works. " else "Failed. ") + if (ok) message.removePrefix("Works.").trim() else message, style = ConclaveType.meta, color = if (ok) c.ok else c.fault)
                        }
                    }
                }
            }
        }
    }
}
