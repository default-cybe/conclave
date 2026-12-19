package dev.conclave.app.ui.devices

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.ErrorBanner
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.conversation.PreviewSheet
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.CodePreview
import dev.conclave.client.logic.DeviceFiles
import dev.conclave.client.logic.missingRoute
import dev.conclave.client.model.FileContent
import dev.conclave.client.model.FileEntry
import kotlinx.coroutines.CancellationException

/**
 * One device's files, read only (web features/devices/FilesView.tsx, iOS
 * Pages/FilesView.swift): from its first root or its home, into folders and
 * up, a tap on a file reads it. Sockets and pipes are listed but not opened;
 * the hub's own computer is the owner's alone.
 */
@Composable
fun FilesScreen(device: String, onBack: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val devices by hub.devices.collectAsStateWithLifecycle()
    val me by hub.me.collectAsStateWithLifecycle()
    val d = devices.firstOrNull { it.id == device }
    val c = Conclave.colors
    var path by remember(device) { mutableStateOf<String?>(null) }
    var home by remember(device) { mutableStateOf<String?>(null) }
    val roots = d?.roots.orEmpty()
    val starts = DeviceFiles.starts(roots, home)
    var entries by remember { mutableStateOf<List<FileEntry>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reading by remember { mutableStateOf<FileEntry?>(null) }
    var retry by remember { mutableStateOf(0) }
    val offLimits = DeviceFiles.offLimits(device, me?.role)

    LaunchedEffect(device, path, retry, offLimits) {
        if (offLimits) return@LaunchedEffect
        // the last folder's entries never show under the next one's path
        entries = null
        try {
            // the device does not expand "~" (a root like ~/code too): ask it where home is first
            if (home == null && (roots.isEmpty() || roots.any { it.startsWith("~") })) home = hub.api { it.folderCheck(device, "~") }.path
            val at = path ?: DeviceFiles.starts(roots, home).first()
            if (path == null) path = at
            entries = DeviceFiles.sorted(hub.api { it.browse(device, at) })
            error = null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            entries = null
            error = if (missingRoute(e)) "This hub cannot list a device's files. Update the hub to browse them here." else errorText(e)
        }
    }

    Scaffold(topBar = { TopBar("${d?.name?.ifBlank { null } ?: device} files", onBack = onBack) }) { padding ->
        LazyColumn(Modifier.padding(padding).fillMaxSize()) {
            if (offLimits) {
                item { Text("This is the hub's own computer, and only the owner of the hub works there. Pair a computer of your own to browse its files.", style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(16.dp)) }
                return@LazyColumn
            }
            error?.let { item { ErrorBanner(it, onRetry = { retry++ }) } }
            val at = path
            // more than one root: each is a way in (web FilesView lists them at the top)
            if (starts.size > 1) item {
                Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp)) {
                    starts.forEach { r ->
                        val here = at != null && (at == r || at.startsWith(r.trimEnd('/') + "/"))
                        TextButton(onClick = { path = r }) { Text(r, style = CodeStyle, color = if (here) c.fg else c.fg3) }
                    }
                }
            }
            if (at != null) {
                item { Text(at, style = CodeStyle, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) }
                DeviceFiles.parent(at)?.let { up -> item { FileRow("../", null, enabled = true) { path = up } } }
            }
            val list = entries
            when {
                list == null && error == null -> item { Text("Loading.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(16.dp)) }
                list != null && list.isEmpty() -> item { Text("This folder is empty.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(16.dp)) }
                list != null -> items(list, key = { it.path.ifBlank { it.name } }) { e ->
                    val dir = DeviceFiles.isFolder(e)
                    FileRow(if (dir) "${e.name}/" else e.name, e.size?.takeIf { !dir }?.let { bytes(it) }, DeviceFiles.enabled(e)) {
                        if (dir) path = e.path else reading = e
                    }
                }
            }
        }
    }

    reading?.let { e -> FileReader(device, e, onDismiss = { reading = null }) }
}

private fun bytes(n: Long): String = when {
    n < 1024 -> "$n B"
    n < 1024 * 1024 -> "${n / 1024} KB"
    else -> "%.1f MB".format(n / 1048576.0)
}

@Composable
private fun FileRow(name: String, detail: String?, enabled: Boolean, onClick: () -> Unit) {
    val c = Conclave.colors
    Row(
        Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick).heightIn(min = 48.dp).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(name, style = CodeStyle, color = if (enabled) c.fg else c.fg3, maxLines = 1, overflow = TextOverflow.MiddleEllipsis, modifier = Modifier.weight(1f))
        detail?.let { Text(it, style = ConclaveType.metaNum, color = c.fg3) }
    }
}

/** The file's text, the start of a long one, in a dialog (iOS FileReader). A whole html, svg or markdown file opens rendered (PreviewSheet). */
@Composable
private fun FileReader(device: String, entry: FileEntry, onDismiss: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    var file by remember { mutableStateOf<FileContent?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(entry.path) {
        try {
            file = hub.api { it.readDeviceFile(device, entry.path) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = errorText(e)
        }
    }
    val shown = file
    val lang = CodePreview.file(entry.name)
    // only the start of a page would render as a broken one: that shows as text
    if (shown != null && !shown.truncated && lang != null) return PreviewSheet(shown.content, lang, onDismiss, title = entry.name)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(entry.name, maxLines = 1, overflow = TextOverflow.MiddleEllipsis) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                val f = file
                when {
                    error != null -> Text(error!!, style = ConclaveType.body, color = c.fault)
                    f == null -> Text("Loading.", style = ConclaveType.meta, color = c.fg3)
                    else -> {
                        if (f.truncated) Text("Only the start of this file.", style = ConclaveType.meta, color = c.fg3)
                        SelectionContainer(Modifier.horizontalScroll(rememberScrollState())) { Text(f.content, style = CodeStyle, color = c.fg) }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Done") } },
    )
}
