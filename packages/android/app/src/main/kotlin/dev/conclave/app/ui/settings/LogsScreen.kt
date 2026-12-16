package dev.conclave.app.ui.settings

import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.LogsStatus
import dev.conclave.client.LogsWords
import dev.conclave.client.exportLogs
import dev.conclave.client.logs
import dev.conclave.client.setLogsDebug
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Settings > Logs (web settings/logs.tsx, iPad LogsView), the owner only; the
 * account menu's Report a problem opens it: the files, today's and this
 * week's errors, debug lines for a while, and Download logs as one zip
 * handed to the share sheet.
 */
@Composable
fun LogsScreen(onBack: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val c = Conclave.colors
    var status by remember { mutableStateOf<LogsStatus?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var line by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    var busy by remember { mutableStateOf(false) }
    var days by remember { mutableIntStateOf(7) }
    suspend fun load() {
        runCatching { hub.api { it.logs() } }.onSuccess { status = it; error = null }.onFailure { error = errorText(it) }
    }
    LaunchedEffect(Unit) { load() }
    Scaffold(topBar = { TopBar("Logs", onBack = onBack) }, containerColor = c.bg) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("The hub's log files, to hand to a developer", style = ConclaveType.meta, color = c.fg3)
            line?.let { (t, fault) -> Text(t, style = ConclaveType.body, color = if (fault) c.fault else c.fg2) }
            val s = status
            when {
                s != null -> {
                    val now = System.currentTimeMillis()
                    Text("Files", style = ConclaveType.rowTitle, color = c.fg)
                    Text("The hub writes what it does to a file a day: turns, tool calls, devices, errors. Never chat text, keys or passwords.", style = ConclaveType.meta, color = c.fg3)
                    Text("Size: ${LogsWords.files(s)}", style = ConclaveType.body, color = c.fg2)
                    Text("Folder on the hub: ${s.dir}", style = ConclaveType.body, color = c.fg2)
                    s.problem?.let { Text("Not writing: $it", style = ConclaveType.body, color = c.fault) }
                    Text("Errors", style = ConclaveType.rowTitle, color = c.fg)
                    Text("Today: ${LogsWords.plural(s.errorsToday, "error")}, ${LogsWords.plural(s.warningsToday, "warning")}", style = ConclaveType.body, color = if (s.errorsToday > 0) c.fault else c.fg2)
                    Text("This week: ${LogsWords.plural(s.errorsWeek, "error")}", style = ConclaveType.body, color = if (s.errorsWeek > 0) c.fault else c.fg2)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("Debug lines", style = ConclaveType.rowTitle, color = c.fg)
                            Text(LogsWords.debugHelp(s, now), style = ConclaveType.meta, color = c.fg3)
                        }
                        Switch(checked = (s.debugUntil ?: 0) > now, enabled = !busy, onCheckedChange = { on ->
                            scope.launch {
                                busy = true
                                runCatching { hub.api { it.setLogsDebug(if (on) LogsWords.DEBUG_HOURS else 0) } }
                                    .onSuccess { status = it }.onFailure { line = "Could not change it. ${errorText(it)}" to true }
                                busy = false
                            }
                        })
                    }
                    Text("Download logs", style = ConclaveType.rowTitle, color = c.fg)
                    Text("The log files of these days, a summary, your settings without keys, and each online device's recent log, in one zip.", style = ConclaveType.meta, color = c.fg3)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf(1 to "1 day", 7 to "7 days", 28 to "28 days").forEach { (d, label) -> FilterChip(selected = days == d, onClick = { days = d }, label = { Text(label) }) }
                    }
                    Button(enabled = !busy, onClick = {
                        scope.launch {
                            busy = true
                            try {
                                val (name, bytes) = hub.api { it.exportLogs(days) }
                                // a folder of its own in the shared cache, so the hub's name cannot reach another file
                                val file = withContext(Dispatchers.IO) {
                                    val dir = File(File(context.cacheDir, "shared"), "logs").apply { deleteRecursively(); mkdirs() }
                                    File(dir, name).apply { writeBytes(bytes) }
                                }
                                val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
                                val send = Intent(Intent.ACTION_SEND).setType("application/zip").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                context.startActivity(Intent.createChooser(send, "Save or send the logs"))
                                line = "Logs ready. Save them or send them." to false
                                load()
                            } catch (e: kotlinx.coroutines.CancellationException) {
                                throw e
                            } catch (e: Exception) {
                                line = "Could not download the logs. ${errorText(e)}" to true
                            } finally {
                                busy = false
                            }
                        }
                    }) { Text(if (busy) "Preparing" else "Download logs") }
                }
                error != null -> {
                    Text("Could not read the logs. $error", style = ConclaveType.body, color = c.fault)
                    TextButton(onClick = { scope.launch { load() } }) { Text("Try again") }
                }
                else -> Text("Loading", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.fillMaxWidth())
            }
        }
    }
}
