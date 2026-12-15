package dev.conclave.app.ui.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.Tasks
import dev.conclave.client.model.Todo
import dev.conclave.client.model.TodoStatus

/**
 * The plan above the composer (the web's TodoStrip): one line, "4 of 5
 * Pinning HS256 and handling empty tokens", that opens to the numbered
 * steps. Nothing when there is no plan or it is all done.
 */
@Composable
fun TodoStrip(todos: List<Todo>, modifier: Modifier = Modifier) {
    val c = Conclave.colors
    val (count, active) = Tasks.todoStrip(todos) ?: return
    var open by remember { mutableStateOf(false) }
    Column(modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 40.dp)
                .clickable(onClickLabel = if (open) "Hide the plan" else "Show the plan") { open = !open }
                .semantics { stateDescription = if (open) "expanded" else "collapsed" },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(count, style = ConclaveType.meta, color = c.fg3)
            Spacer(Modifier.width(12.dp))
            Text(
                active ?: "Next step queued",
                style = ConclaveType.meta,
                color = if (active != null) c.fg else c.fg3,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            Text(if (open) "⌄" else "›", style = ConclaveType.meta, color = c.fg4)
        }
        if (open) {
            HorizontalDivider(thickness = 1.dp, color = c.rule)
            // a long plan scrolls in its own box, so the composer under it keeps its room
            Column(Modifier.fillMaxWidth().heightIn(max = 168.dp).verticalScroll(rememberScrollState())) {
                todos.forEachIndexed { i, t ->
                    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                        Text("${i + 1}", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.widthIn(min = 20.dp))
                        Text(
                            if (t.status == TodoStatus.IN_PROGRESS) t.activeForm ?: t.content else t.content,
                            style = ConclaveType.meta,
                            color = if (t.status == TodoStatus.COMPLETED) c.fg3 else c.fg,
                            modifier = Modifier.weight(1f).padding(horizontal = 8.dp),
                        )
                        Text(
                            when (t.status) {
                                TodoStatus.COMPLETED -> "done"
                                TodoStatus.IN_PROGRESS -> "now"
                                TodoStatus.PENDING -> ""
                            },
                            style = ConclaveType.meta,
                            color = if (t.status == TodoStatus.IN_PROGRESS) c.signal else c.fg3,
                        )
                    }
                }
            }
        }
    }
}
