@file:OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.panel

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.createChatFolder
import dev.conclave.client.deleteChatFolder
import dev.conclave.client.fileChat
import dev.conclave.client.logic.NextLook
import dev.conclave.client.logic.Panel
import dev.conclave.client.model.ChatFolder
import dev.conclave.client.model.Session
import dev.conclave.client.orderChatFolders
import dev.conclave.client.patchChatFolder

/** A folder's glyph colour (web next.css .nx-folder[data-color]): glyph only, never a tinted tile. */
@Composable
internal fun folderColor(name: String?): Color {
    val dark = Conclave.colors.dark
    val hex = when (name) {
        "blue" -> if (dark) 0xFF9CC0FF else 0xFF2F62B5
        "teal" -> if (dark) 0xFF7EDBD3 else 0xFF0F6E6A
        "green" -> if (dark) 0xFFA6DE8C else 0xFF3C7A2A
        "amber" -> if (dark) 0xFFFFD17A else 0xFF8A5A00
        "red" -> if (dark) 0xFFFFADA3 else 0xFFA33A2E
        else -> if (dark) 0xFFD2B4FF else 0xFF7B4FB8
    }
    return Color(hex)
}

/** A change to the folders on the hub: the fresh list lands at once; the event tells the other devices. */
internal suspend fun HubRepository.folders(call: suspend (dev.conclave.client.ConclaveClient) -> List<ChatFolder>?) {
    val list = api(call)
    if (list != null) chatFolders.value = list
}

/**
 * The Folders block (Next look, web FoldersBlock): folders hold chats from
 * any project folder or device. A tap folds a folder, a long press opens
 * its menu; "+" makes one. New rows slide in (animateItem).
 */
internal fun LazyListScope.nextFolders(
    folders: List<ChatFolder>,
    sessions: List<Session>,
    open: Set<String>,
    currentId: String?,
    onToggle: (String) -> Unit,
    onNew: () -> Unit,
    onMenu: (ChatFolder) -> Unit,
    onOpen: (Session) -> Unit,
    onChatMenu: (String) -> Unit,
) {
    item(key = "nx:folders") {
        val c = Conclave.colors
        Row(Modifier.fillMaxWidth().padding(start = 12.dp, top = 12.dp).animateItem(), verticalAlignment = Alignment.CenterVertically) {
            Text("Folders", style = ConclaveType.meta.copy(fontWeight = FontWeight.SemiBold), color = c.fg, modifier = Modifier.weight(1f).semantics { heading() })
            IconButton(onClick = onNew, modifier = Modifier.size(36.dp)) {
                Icon(Icons.Outlined.Add, contentDescription = "New folder", tint = c.fg3, modifier = Modifier.size(18.dp))
            }
        }
    }
    if (folders.isEmpty()) item(key = "nx:folders-hint") {
        Text("Folders hold chats from any project or device. Use a chat's menu to file it.", style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp).animateItem())
    }
    folders.forEach { f ->
        val shown = f.id in open
        item(key = "nx:f:" + f.id) { FolderRow(f, shown, onClick = { onToggle(f.id) }, onLongClick = { onMenu(f) }) }
        if (shown) items(NextLook.rows(f, sessions), key = { "nx:fs:" + f.id + ":" + it.id }) { s ->
            ChatRow(Panel.title(s), s.id == currentId, onClick = { onOpen(s) }, onLongClick = { onChatMenu(s.id) })
        }
    }
}

@Composable
private fun LazyItemScope.FolderRow(f: ChatFolder, open: Boolean, onClick: () -> Unit, onLongClick: () -> Unit) {
    val c = Conclave.colors
    Row(
        Modifier.animateItem().fillMaxWidth().heightIn(min = dev.conclave.app.ui.theme.packRow(44.dp)).clip(RoundedCornerShape(dev.conclave.app.ui.theme.packRadius("row", 10.dp)))
            .combinedClickable(onClick = onClick, onLongClick = onLongClick, onLongClickLabel = "Folder actions")
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.Folder, contentDescription = null, tint = folderColor(f.color), modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(10.dp))
        Text(f.name, style = ConclaveType.body, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Text(f.sessions.size.toString(), style = ConclaveType.metaNum, color = c.fg3)
        Icon(Icons.Outlined.KeyboardArrowDown, contentDescription = null, tint = c.fg3, modifier = Modifier.size(16.dp).rotate(if (open) 0f else -90f))
    }
}

@Composable
private fun LazyItemScope.ChatRow(title: String, selected: Boolean, onClick: () -> Unit, onLongClick: () -> Unit) {
    val c = Conclave.colors
    Text(
        title, style = ConclaveType.body, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis,
        modifier = Modifier.animateItem().fillMaxWidth().heightIn(min = dev.conclave.app.ui.theme.packRow(44.dp)).clip(RoundedCornerShape(dev.conclave.app.ui.theme.packRadius("row", 10.dp)))
            .background(if (selected) c.surface2 else Color.Transparent)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick, onLongClickLabel = "Actions")
            .padding(start = 40.dp, end = 12.dp, top = 12.dp, bottom = 12.dp),
    )
}

/** A folder's menu: Rename, colour, Move up and down, Delete (its chats stay). */
@Composable
internal fun FolderMenu(f: ChatFolder, all: List<ChatFolder>, act: (suspend (dev.conclave.client.ConclaveClient) -> List<ChatFolder>?) -> Unit, onDismiss: () -> Unit) {
    val c = Conclave.colors
    var renaming by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    val ids = all.map { it.id }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.bgRaise) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 12.dp)) {
            Text(f.name, style = ConclaveType.title, color = c.fg, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp).semantics { heading() })
            Row(Modifier.padding(horizontal = 20.dp, vertical = 8.dp)) {
                NextLook.FOLDER_COLORS.forEach { col ->
                    val on = (f.color ?: "violet") == col
                    androidx.compose.foundation.layout.Box(
                        Modifier.padding(end = 10.dp).size(if (on) 28.dp else 24.dp).clip(CircleShape).background(folderColor(col))
                            .clickable(onClickLabel = col) { act { it.patchChatFolder(f.id, color = col); null } },
                    )
                }
            }
            DropdownMenuItem(text = { Text("Rename") }, onClick = { renaming = true })
            if (ids.indexOf(f.id) > 0) DropdownMenuItem(text = { Text("Move up") }, onClick = { onDismiss(); act { it.orderChatFolders(NextLook.nudged(ids, f.id, -1)) } })
            if (ids.indexOf(f.id) < ids.size - 1) DropdownMenuItem(text = { Text("Move down") }, onClick = { onDismiss(); act { it.orderChatFolders(NextLook.nudged(ids, f.id, 1)) } })
            HorizontalDivider(thickness = 1.dp, color = c.rule)
            DropdownMenuItem(text = { Text("Delete folder", color = c.fault) }, onClick = { deleting = true })
        }
    }
    if (renaming) NameDialog("Rename folder", f.name, onDone = { name ->
        renaming = false
        onDismiss()
        if (name != null && name != f.name) act { it.patchChatFolder(f.id, name = name); null }
    })
    if (deleting) AlertDialog(
        onDismissRequest = { deleting = false },
        title = { Text("Delete “${f.name}”?") },
        text = { Text("The folder goes. Its chats stay in your lists.") },
        confirmButton = { TextButton(onClick = { deleting = false; onDismiss(); act { it.deleteChatFolder(f.id); null } }) { Text("Delete", color = c.fault) } },
        dismissButton = { TextButton(onClick = { deleting = false }) { Text("Cancel") } },
    )
}

/** A name for a new or renamed folder; null on Cancel. */
@Composable
internal fun NameDialog(title: String, start: String, onDone: (String?) -> Unit) {
    var text by remember { mutableStateOf(start) }
    AlertDialog(
        onDismissRequest = { onDone(null) },
        title = { Text(title) },
        text = { OutlinedTextField(value = text, onValueChange = { if (it.length <= 60) text = it }, singleLine = true) },
        confirmButton = { TextButton(enabled = text.isNotBlank(), onClick = { onDone(text.trim()) }) { Text("Save") } },
        dismissButton = { TextButton(onClick = { onDone(null) }) { Text("Cancel") } },
    )
}

/** Move to folder: every folder, No folder, or a new one that takes the chat. */
@Composable
internal fun MoveToFolderSheet(sessionId: String, all: List<ChatFolder>, act: (suspend (dev.conclave.client.ConclaveClient) -> List<ChatFolder>?) -> Unit, onDismiss: () -> Unit) {
    val c = Conclave.colors
    val now = NextLook.folderOf(all, sessionId)?.id
    var making by remember { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.bgRaise) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 12.dp)) {
            Text("Move to folder", style = ConclaveType.title, color = c.fg, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp).semantics { heading() })
            all.forEach { f ->
                DropdownMenuItem(
                    leadingIcon = { Icon(Icons.Outlined.Folder, contentDescription = null, tint = folderColor(f.color), modifier = Modifier.size(18.dp)) },
                    text = { Text(f.name, color = if (f.id == now) c.fg3 else c.fg) },
                    enabled = f.id != now,
                    onClick = { onDismiss(); act { it.fileChat(sessionId, f.id) } },
                )
            }
            if (now != null) DropdownMenuItem(text = { Text("No folder") }, onClick = { onDismiss(); act { it.fileChat(sessionId, null) } })
            DropdownMenuItem(leadingIcon = { Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(18.dp)) }, text = { Text("New folder") }, onClick = { making = true })
        }
    }
    if (making) NameDialog("New folder", "", onDone = { name ->
        making = false
        onDismiss()
        if (name != null) act { it.fileChat(sessionId, it.createChatFolder(name).id) }
    })
}
