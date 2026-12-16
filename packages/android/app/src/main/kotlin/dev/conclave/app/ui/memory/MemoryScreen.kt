@file:OptIn(ExperimentalMaterial3Api::class, FlowPreview::class)

package dev.conclave.app.ui.memory

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Memory
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.EmptyState
import dev.conclave.app.ui.common.HubViewModel
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.MessagesEffect
import dev.conclave.app.ui.common.Pill
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.MemoryConnectionWords
import dev.conclave.client.logic.Panel
import dev.conclave.client.memoryConnections
import dev.conclave.client.model.MemoryConnection
import dev.conclave.client.model.MemoryScope
import dev.conclave.client.model.Session
import dev.conclave.app.ui.common.Segmented
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.saveable.rememberSaveable
import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.MemoryEntry
import dev.conclave.client.model.MemoryInput
import dev.conclave.client.model.MemoryKind
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

class MemoryViewModel(hub: HubRepository) : HubViewModel(hub) {
    val query = MutableStateFlow("")
    val kind = MutableStateFlow<MemoryKind?>(null)
    /** The scope filter; applied here, the hub lists every scope. */
    val scope = MutableStateFlow<MemoryScope?>(null)
    /** For the "Imported from Basic Memory" line. */
    val connections = MutableStateFlow<List<MemoryConnection>>(emptyList())
    val entries = MutableStateFlow<List<MemoryEntry>>(emptyList())
    val loading = MutableStateFlow(false)

    init {
        viewModelScope.launch { connections.value = runCatching { hub.api { it.memoryConnections() } }.getOrDefault(emptyList()) }
        viewModelScope.launch {
            combine(query.debounce(300), kind) { q, k -> q.trim() to k }.collect { (q, k) -> load(q, k) }
        }
        viewModelScope.launch {
            hub.events.collect { e ->
                when (e) {
                    is EngineEvent.MemoryUpdated -> entries.update { list -> list.map { if (it.id == e.entry.id) e.entry else it } }
                    is EngineEvent.MemoryDeleted -> entries.update { list -> list.filterNot { it.id == e.id } }
                    else -> Unit
                }
            }
        }
    }

    private suspend fun load(q: String, k: MemoryKind?) {
        loading.value = true
        try {
            entries.value = hub.api { c ->
                if (q.isNotEmpty()) c.searchMemory(q, 50).filter { k == null || it.kind == k } else c.memories(kind = k, limit = 200)
            }
        } catch (e: Exception) {
            say(errorText(e))
        } finally {
            loading.value = false
        }
    }

    fun save(existing: MemoryEntry?, content: String, tags: List<String>, kind: MemoryKind) = action("Saved") {
        val saved = if (existing == null) {
            hub.api { it.saveMemory(MemoryInput(content = content, kind = kind, tags = tags)) }
        } else {
            hub.api { it.updateMemory(existing.id, MemoryInput(content = content, kind = kind, tags = tags)) }
        }
        entries.update { list -> listOf(saved) + list.filterNot { it.id == saved.id } }
    }

    fun delete(entry: MemoryEntry) = action("Deleted") {
        hub.api { it.deleteMemory(entry.id) }
        entries.update { list -> list.filterNot { it.id == entry.id } }
    }
}

@Composable
fun MemoryScreen(
    onBack: () -> Unit,
    onImport: () -> Unit = {},
    onMap: () -> Unit = {},
    /** The memory switches (web /memory/settings): the hub's for the owner, a member's own. */
    onSettings: () -> Unit = {},
    /** A note's source session (its From link). */
    onOpenSession: (String) -> Unit = {},
    /** "<memory id>\u0000<its text>" from the map's Open in Notes: found by its text, then opened. */
    focus: String? = null,
    onFocused: () -> Unit = {},
) {
    val hub = LocalAppContainer.current.hub
    val vm: MemoryViewModel = viewModel { MemoryViewModel(hub) }
    val entries by vm.entries.collectAsStateWithLifecycle()
    val query by vm.query.collectAsStateWithLifecycle()
    val kind by vm.kind.collectAsStateWithLifecycle()
    val scope by vm.scope.collectAsStateWithLifecycle()
    val connections by vm.connections.collectAsStateWithLifecycle()
    val sessions by hub.sessions.collectAsStateWithLifecycle()
    var tab by rememberSaveable { mutableStateOf(MemoryTab.NOTES) }
    val snackbar = rememberToasts()
    MessagesEffect(vm.messages, snackbar)
    var editing by remember { mutableStateOf<MemoryEntry?>(null) }
    var creating by remember { mutableStateOf(false) }
    val focusId = focus?.substringBefore('\u0000')
    LaunchedEffect(focus) {
        if (focus != null) vm.query.value = focus.substringAfter('\u0000').take(60)
    }
    LaunchedEffect(focusId, entries) {
        val hit = focusId?.let { id -> entries.firstOrNull { it.id == id } } ?: return@LaunchedEffect
        editing = hit
        onFocused()
    }

    Scaffold(
        topBar = {
            // past Claude Code, Codex and Gemini CLI chats: import them, learn from them, or both
            TopBar("Memory", onBack = onBack, actions = {
                TextButton(onClick = onMap) { Text("Map", color = Conclave.colors.fg2) }
                TextButton(onClick = onImport) { Text("Import", color = Conclave.colors.fg2) }
                TextButton(onClick = onSettings) { Text("Settings", color = Conclave.colors.fg2) }
            })
        },
        floatingActionButton = {
            FloatingActionButton(onClick = { creating = true }) { Icon(Icons.Outlined.Add, contentDescription = "Add memory") }
        },
        snackbarHost = { ToastHost(snackbar) },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            Box(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 4.dp)) {
                Segmented(tab, MemoryTab.entries.map { it to it.label }, { tab = it }, Modifier.width((MemoryTab.entries.size * 116).dp))
            }
            when (tab) {
                MemoryTab.CONNECTIONS -> MemoryConnectionsTab()
                MemoryTab.SHARE -> MemoryShareTab()
                MemoryTab.FILES -> MemoryFilesTab(onPastChats = onImport)
                MemoryTab.NOTES -> Column(Modifier.fillMaxSize()) {
                    OutlinedTextField(
                        value = query,
                        onValueChange = { vm.query.value = it },
                        placeholder = { Text("Search memory") },
                        leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
                    )
                    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(selected = kind == null, onClick = { vm.kind.value = null }, label = { Text("All") })
                        MemoryKind.entries.forEach { k ->
                            FilterChip(selected = kind == k, onClick = { vm.kind.value = k }, label = { Text(k.wire) })
                        }
                    }
                    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf(null to "Any scope", MemoryScope.GLOBAL to "Global", MemoryScope.PROJECT to "Project", MemoryScope.AGENT to "Agent").forEach { (s, label) ->
                            FilterChip(selected = scope == s, onClick = { vm.scope.value = s }, label = { Text(label) })
                        }
                    }
                    // profile notes first: they always reach the agents
                    val shown = MemoryConnectionWords.ordered(entries.filter { scope == null || it.scope == scope })
                    if (shown.isEmpty()) {
                        EmptyState(Icons.Outlined.Memory, "No memories", "Facts, procedures and episodes the agents keep across chats.", Modifier.fillMaxSize())
                    } else {
                        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(shown, key = { it.id }) { m -> NoteRow(m, connections, sessions, onEdit = { editing = m }, onOpenSession = onOpenSession) }
                        }
                    }
                }
            }
        }
    }

    if (creating || editing != null) {
        MemoryEditDialog(
            entry = editing,
            onDismiss = {
                creating = false
                editing = null
            },
            onSave = { content, tags, k ->
                vm.save(editing, content, tags, k)
                creating = false
                editing = null
            },
            onDelete = editing?.let { e ->
                {
                    vm.delete(e)
                    editing = null
                }
            },
        )
    }
}

/** One note: text, kind, scope and tags; where it was imported from; its source session as a link. */
@Composable
private fun NoteRow(m: MemoryEntry, connections: List<MemoryConnection>, sessions: List<Session>, onEdit: () -> Unit, onOpenSession: (String) -> Unit) {
    val (from, tagsLeft) = MemoryConnectionWords.origin(m.tags, connections)
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        modifier = Modifier.fillMaxWidth().clickable(onClick = onEdit),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(m.content, style = MaterialTheme.typography.bodyMedium, maxLines = 4, overflow = TextOverflow.Ellipsis)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Pill(m.kind.wire, MaterialTheme.colorScheme.primary)
                Pill(m.scope.wire + (m.scopeKey?.let { ": $it" } ?: ""), MaterialTheme.colorScheme.tertiary)
                tagsLeft.take(3).forEach { Pill("#$it", MaterialTheme.colorScheme.secondary) }
            }
            if (from != null) {
                Text(
                    "Imported from $from. The next sync puts its text back; change it there to keep the edit.",
                    style = MaterialTheme.typography.labelSmall,
                    color = Conclave.colors.fg3,
                )
            }
            Text(
                "updated ${Format.relative(m.updatedAt)}, used ${m.useCount} times",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.outline,
            )
            m.sourceSessionId?.let { sid ->
                Text(
                    sessions.firstOrNull { it.id == sid }?.let { "From ${Panel.title(it)}" } ?: "From a session",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.primary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.clickable { onOpenSession(sid) }.padding(vertical = 4.dp),
                )
            }
        }
    }
}

/** The Memory page's tabs (web MemoryPage, iPad MemoryTab). */
enum class MemoryTab(val label: String) { NOTES("Notes"), CONNECTIONS("Connections"), SHARE("Share"), FILES("Import & export") }

@Composable
private fun MemoryEditDialog(
    entry: MemoryEntry?,
    onDismiss: () -> Unit,
    onSave: (String, List<String>, MemoryKind) -> Unit,
    onDelete: (() -> Unit)?,
) {
    var content by remember(entry?.id) { mutableStateOf(entry?.content.orEmpty()) }
    var tags by remember(entry?.id) { mutableStateOf(entry?.tags?.joinToString(", ").orEmpty()) }
    var kind by remember(entry?.id) { mutableStateOf(entry?.kind ?: MemoryKind.FACT) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (entry == null) "New memory" else "Edit memory") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(value = content, onValueChange = { content = it }, label = { Text("Content") }, minLines = 4, maxLines = 12)
                OutlinedTextField(value = tags, onValueChange = { tags = it }, label = { Text("Tags (comma separated)") }, singleLine = true)
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    MemoryKind.entries.forEach { k -> FilterChip(selected = kind == k, onClick = { kind = k }, label = { Text(k.wire) }) }
                }
                if (onDelete != null) {
                    TextButton(onClick = onDelete) { Text("Delete", color = MaterialTheme.colorScheme.error) }
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = content.isNotBlank(),
                onClick = { onSave(content.trim(), tags.split(',').map { it.trim() }.filter { it.isNotEmpty() }, kind) },
            ) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
