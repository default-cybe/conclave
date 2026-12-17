package dev.conclave.app.ui.settings

import android.provider.DocumentsContract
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
import androidx.compose.runtime.DisposableEffect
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
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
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
    // fetched into a fixed private file before the picker opens, so a failed backup never leaves an empty file
    // and the picker's answer still finds it after the activity is recreated
    val pending = remember(context) { File(context.cacheDir, "backup-save.json") }
    // the picked file, copied once: the preview and the restore read the same bytes
    val staged = remember(context) { File(context.cacheDir, "backup-restore.json") }
    var picked by remember { mutableStateOf<Pair<File, BackupPreview>?>(null) }
    var settings by remember { mutableStateOf(true) }
    // the selection the dialog asked about; a new pick clears it
    var confirming by remember { mutableStateOf<Pair<File, BackupPreview>?>(null) }
    var done by remember { mutableStateOf<String?>(null) }
    DisposableEffect(staged) { onDispose { staged.delete() } }

    fun fail(e: Throwable) {
        problem = adminError(e, "backup and restore")
    }

    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri == null) {
            pending.delete()
            return@rememberLauncherForActivityResult
        }
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    if (!pending.exists()) throw IOException("The backup was lost before it was saved. Save a backup again.")
                    context.contentResolver.openOutputStream(uri)?.use { out -> pending.inputStream().use { it.copyTo(out) } } ?: throw IOException("Could not write the file.")
                }
                snackbar.showSnackbar("Backup saved.")
            } catch (e: Exception) {
                // the picker already made the file: an empty or partial one must not pass for a backup
                withContext(NonCancellable + Dispatchers.IO) { runCatching { DocumentsContract.deleteDocument(context.contentResolver, uri) } }
                if (e is CancellationException) throw e
                fail(e)
            } finally {
                pending.delete()
            }
        }
    }
    val open = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        // the old file and its dialog go before the new one is read, so they can never be restored in its place
        picked = null
        confirming = null
        done = null
        problem = null
        busy = true
        scope.launch {
            try {
                val p = withContext(Dispatchers.IO) {
                    (context.contentResolver.openInputStream(uri) ?: throw IOException("The file could not be read.")).use { input -> staged.outputStream().use { input.copyTo(it) } }
                    staged.inputStream().buffered().use { BackupWords.preview(it) }
                }
                p.onSuccess { picked = staged to it; settings = it.hasConfig }.onFailure { staged.delete(); problem = it.message }
            } catch (e: CancellationException) {
                staged.delete()
                throw e
            } catch (e: Exception) {
                staged.delete()
                fail(e)
            } finally {
                busy = false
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
                        hub.api { it.backup(pending, secrets = secrets, sessions = sessions) }
                        save.launch(BackupWords.fileName(info?.name.orEmpty(), LocalDate.now().toString()))
                    } catch (e: CancellationException) {
                        pending.delete()
                        throw e
                    } catch (e: Exception) {
                        pending.delete()
                        fail(e)
                    } finally {
                        busy = false
                    }
                }
            })

            Group("Restore")
            Note("Pick a file a backup saved. Sessions, notes and tasks this hub already has stay as they are; agents from the file replace ones with the same file name, routines ones with the same ID, and keys ones with the same name.")
            NavRow(if (picked == null) "Choose a backup file" else "Choose another file", null, onClick = { if (!busy) open.launch(arrayOf("application/json", "text/plain", "application/octet-stream")) })
            picked?.let { sel ->
                val p = sel.second
                Note("From ${p.hubName.ifBlank { "a hub" }}, ${Format.relative(p.createdAt)}." + if (p.includesSecrets) " It holds keys and secrets." else " Keys were left out.")
                if (p.hasConfig) ToggleRow("Restore settings too", "Merges the file's settings into this hub. The address, port and token never change.", settings) { settings = it }
                NavRow(if (busy) "Restoring" else "Restore", BackupWords.sections(p, settings).joinToString(", ").ifEmpty { null }, chevron = false, onClick = { if (!busy) confirming = sel })
            }
            done?.let { Note(it, color = c.fg2) }
        }
    }

    confirming?.let { sel ->
        val config = settings
        ConfirmDialog(
            title = "Restore this backup?",
            text = BackupWords.confirm(sel.second, config),
            confirmLabel = "Restore",
            destructive = true,
            onConfirm = {
                confirming = null
                busy = true
                scope.launch {
                    try {
                        val r = hub.api { it.restore(sel.first, config = config) }
                        done = BackupWords.result(r) + (if (r.missingKeys.isNotEmpty()) " Still without a key: ${r.missingKeys.joinToString(", ")}." else "")
                        picked = null
                        sel.first.delete()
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
            onDismiss = { confirming = null },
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
