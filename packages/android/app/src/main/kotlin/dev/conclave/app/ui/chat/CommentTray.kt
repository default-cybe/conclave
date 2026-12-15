package dev.conclave.app.ui.chat

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.LineComment
import dev.conclave.client.logic.LineComments

/**
 * The comments left on diff lines (web CommentTray.tsx), over the composer:
 * one quiet line ("3 comments on the diff", Send to agent) that opens to the
 * list, each comment editable and removable. Send to agent posts them as one
 * message: "Queue for agent" while a turn runs, "Sending" while it goes.
 */
@Composable
fun CommentTray(
    list: List<LineComment>,
    running: Boolean,
    sending: Boolean,
    onSend: () -> Unit,
    onEdit: (String, String) -> Unit,
    onRemove: (String) -> Unit,
) {
    if (list.isEmpty()) return
    val c = Conclave.colors
    var open by rememberSaveable { mutableStateOf(false) }
    Surface(
        color = c.bgRaise,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(1.dp, c.rule),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp).semantics { contentDescription = "Comments on the diff" },
    ) {
        Column {
            Row(Modifier.padding(start = 12.dp, end = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    LineComments.trayWords(list),
                    style = ConclaveType.body,
                    color = c.fg2,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier
                        .weight(1f)
                        .heightIn(min = 44.dp)
                        .clickable { open = !open }
                        .semantics { stateDescription = if (open) "Open" else "Closed" }
                        .padding(vertical = 12.dp),
                )
                Button(onClick = onSend, enabled = !sending) {
                    Text(if (sending) "Sending" else if (running) "Queue for agent" else "Send to agent")
                }
            }
            if (open) {
                HorizontalDivider(thickness = 1.dp, color = c.rule)
                Column(Modifier.heightIn(max = 280.dp).verticalScroll(rememberScrollState()).padding(horizontal = 12.dp)) {
                    list.forEachIndexed { i, item ->
                        Item(item, onEdit, onRemove)
                        if (i < list.lastIndex) HorizontalDivider(thickness = 1.dp, color = c.rule)
                    }
                }
            }
        }
    }
}

@Composable
private fun Item(item: LineComment, onEdit: (String, String) -> Unit, onRemove: (String) -> Unit) {
    val c = Conclave.colors
    val place = LineComments.place(item)
    var editing by rememberSaveable(item.id) { mutableStateOf(false) }
    var text by rememberSaveable(item.id) { mutableStateOf(item.text) }
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(place, style = CodeStyle.copy(fontSize = ConclaveType.meta.fontSize), color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            if (!editing) {
                TextButton(onClick = { text = item.text; editing = true }, modifier = Modifier.semantics { contentDescription = "Edit the comment on $place" }) {
                    Text("Edit", style = ConclaveType.meta, color = c.fg3)
                }
            }
            Box(
                Modifier.size(40.dp).clickable(onClickLabel = "Remove") { onRemove(item.id) }.semantics { contentDescription = "Remove the comment on $place" },
                contentAlignment = Alignment.Center,
            ) { Icon(Icons.Outlined.Close, contentDescription = null, tint = c.fg3, modifier = Modifier.size(16.dp)) }
        }
        if (editing) {
            OutlinedTextField(value = text, onValueChange = { text = it }, minLines = 2, maxLines = 8, modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Comment on $place" })
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                OutlinedButton(onClick = { onEdit(item.id, text); editing = false }) { Text("Save") }
                TextButton(onClick = { text = item.text; editing = false }) { Text("Cancel") }
            }
        } else {
            Text(item.text, style = ConclaveType.body, color = c.fg)
        }
    }
}
