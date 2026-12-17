package dev.conclave.app.ui.settings

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.BackupPreview
import dev.conclave.client.BackupWords
import dev.conclave.client.ConclaveApiException
import dev.conclave.client.backup
import dev.conclave.client.logic.Format
import dev.conclave.client.model.AuditEntry
import dev.conclave.client.restore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import java.time.LocalDate

/** A hub from before the route answers 404: say so instead of the bare error. */
internal fun adminError(e: Throwable, feature: String): String =
    if (e is ConclaveApiException && e.status == 404) "This hub does not have $feature yet. Update the hub first." else errorText(e)

/**
 * Settings, Backup and restore (web settings/backup.tsx), the owner's: save
 * the hub's state as one JSON file through the system picker, keys left out
 * unless asked; restore one after a preview and an explicit confirmation.
 */
@Composable
fun BackupScreen(onBack: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val me by hub.me.collectAsStateWithLifecycle()
    val info by hub.hubInfo.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snackbar = rememberToasts()
    val c = Conclave.colors
    var secrets by remember { mutableStateOf(false) }
    var sessions by remember { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    // fetched before the picker opens, so a failed backup never leaves an empty file
    var pending by remember { mutableStateOf<ByteArray?>(null) }
    var picked by remember { mutableStateOf<Pair<ByteArray, BackupPreview>?>(null) }
    var settings by remember { mutableStateOf(true) }
    var confirming by remember { mutableStateOf(false) }
    var done by remember { mutableStateOf<String?>(null) }

    fun fail(e: Throwable) {
        problem = adminError(e, "backup and restore")
    }

    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        val bytes = pending
        pending = null
        if (uri != null && bytes != null) scope.launch {
            try {
                withContext(Dispatchers.IO) { context.contentResolver.openOutputStream(uri)?.use { it.write(bytes) } ?: throw IOException("Could not write the file.") }
                snackbar.showSnackbar("Backup saved.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                fail(e)
            }
        }
    }
    val open = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            try {
                val bytes = withContext(Dispatchers.IO) { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: throw IOException("The file could not be read.") }
                BackupWords.preview(bytes).onSuccess { p -> picked = bytes to p; settings = p.hasConfig; done = null; problem = null }.onFailure { problem = it.message }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                fail(e)
            }
        }
    }

    Scaffold(topBar = { TopBar("Backup and restore", onBack = onBack) }, snackbarHost = { ToastHost(snackbar) }, containerColor = c.bg) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            if (me?.isOwner != true) {
                Note("Only the hub's owner can back up and restore the hub.")
                return@Column
            }
            problem?.let { Note(it, color = c.warn) }
            Group("Back up", first = true)
            Note("Settings, agents, routines, tasks, memory and sessions as one JSON file.")
            ToggleRow("Include sessions", "Chats, Code sessions and their messages. Off makes the file much smaller.", sessions) { sessions = it }
            ToggleRow("Include keys and secrets", "Provider keys, named secrets and secret settings, in plain text. Keep such a file somewhere safe.", secrets) { secrets = it }
            NavRow(if (busy) "Preparing the backup" else "Save a backup", null, chevron = false, onClick = {
                if (busy) return@NavRow
                busy = true
                problem = null
                scope.launch {
                    try {
                        pending = hub.api { it.backup(secrets = secrets, sessions = sessions) }
                        save.launch(BackupWords.fileName(info?.name.orEmpty(), LocalDate.now().toString()))
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        fail(e)
                    } finally {
                        busy = false
                    }
                }
            })

            Group("Restore")
            Note("Pick a file a backup saved. Sessions, notes and tasks this hub already has stay as they are; agents and routines from the file replace ones with the same name.")
            NavRow(if (picked == null) "Choose a backup file" else "Choose another file", null, onClick = { open.launch(arrayOf("application/json", "text/plain", "application/octet-stream")) })
            picked?.let { (_, p) ->
                Note("From ${p.hubName.ifBlank { "a hub" }}, ${Format.relative(p.createdAt)}." + if (p.includesSecrets) " It holds keys and secrets." else " Keys were left out.")
                if (p.hasConfig) ToggleRow("Restore settings too", "Merges the file's settings into this hub. The address, port and token never change.", settings) { settings = it }
                NavRow(if (busy) "Restoring" else "Restore", BackupWords.sections(p, settings).joinToString(", ").ifEmpty { null }, chevron = false, onClick = { if (!busy) confirming = true })
            }
            done?.let { Note(it, color = c.fg2) }
        }
    }

    val sel = picked
    if (confirming && sel != null) {
        val parts = BackupWords.sections(sel.second, settings)
        ConfirmDialog(
            title = "Restore this backup?",
            text = (if (parts.isEmpty()) "The file adds nothing this hub lacks." else "This hub gets: ${parts.joinToString(", ")}.") +
                " Agents and routines with the same name are replaced. This cannot be undone.",
            confirmLabel = "Restore",
            destructive = true,
            onConfirm = {
                confirming = false
                busy = true
                scope.launch {
                    try {
                        val r = hub.api { it.restore(sel.first, config = settings) }
                        done = BackupWords.result(r) + (if (r.missingKeys.isNotEmpty()) " Still without a key: ${r.missingKeys.joinToString(", ")}." else "")
                        picked = null
                        runCatching { hub.refreshAll() }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        fail(e)
                    } finally {
                        busy = false
                    }
                }
            },
            onDismiss = { confirming = false },
        )
    }
}

/** Settings, Audit log (web and iOS Audit): what was done on the hub, newest first. */
@Composable
fun AuditScreen(onBack: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    var rows by remember { mutableStateOf<List<AuditEntry>?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        try {
            rows = hub.api { it.audit(limit = 500) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            problem = adminError(e, "an audit log")
        }
    }
    Scaffold(topBar = { TopBar("Audit log", onBack = onBack) }, containerColor = c.bg) { padding ->
        val list = rows
        LazyColumn(Modifier.padding(padding).fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(bottom = 32.dp)) {
            when {
                problem != null -> item { Note(problem!!, color = c.warn) }
                list == null -> item { Note("Loading.") }
                list.isEmpty() -> item { Note("Nothing yet.") }
                else -> items(list, key = { it.id }) { e ->
                    Column(Modifier.padding(horizontal = 20.dp, vertical = 8.dp)) {
                        Text(e.action, style = CodeStyle, color = c.fg)
                        if (e.detail.isNotBlank()) Text(e.detail, style = ConclaveType.body, color = c.fg2, maxLines = 3)
                        Text(listOf(e.actor, e.device.orEmpty(), Format.relative(e.ts)).filter { it.isNotBlank() }.joinToString(" · "), style = ConclaveType.meta, color = c.fg3)
                    }
                }
            }
        }
    }
}
