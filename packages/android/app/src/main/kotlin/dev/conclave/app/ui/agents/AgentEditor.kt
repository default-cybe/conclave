@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package dev.conclave.app.ui.agents

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.ModelPickerSheet
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.AgentEdit
import dev.conclave.client.model.AgentDef
import dev.conclave.client.model.SessionMode

/** A new agent (web AgentEditor BLANK). */
val BLANK_AGENT = AgentDef(name = "", source = "user", primary = true, mode = SessionMode.AGENT)

/**
 * New, Copy and Edit (web features/agents/AgentEditor.tsx): the name (new
 * ones only), description, model, mode, tools and the instructions. Fields
 * this sheet does not show stay as they are; the hub keeps the scope.
 * [replaces]: a read-only agent whose copy may keep its name.
 */
@Composable
fun AgentEditorSheet(initial: AgentDef, isNew: Boolean, taken: List<String>, replaces: String?, onSave: (AgentDef) -> Unit, onDismiss: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val groups by hub.models.collectAsStateWithLifecycle()
    val c = Conclave.colors
    var d by remember { mutableStateOf(initial) }
    var tools by remember { mutableStateOf(initial.tools.orEmpty().joinToString(", ")) }
    var picking by remember { mutableStateOf(false) }
    val nameError = if (isNew) AgentEdit.nameError(d.name, taken, replaces) else null
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.bgRaise) {
        Column(
            Modifier.fillMaxWidth().navigationBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(if (isNew) "New agent" else "Edit ${initial.name}", style = ConclaveType.title, color = c.fg)
            if (isNew) {
                OutlinedTextField(
                    value = d.name, onValueChange = { d = d.copy(name = it.trim()) }, label = { Text("Name") }, singleLine = true,
                    isError = nameError != null && d.name.isNotEmpty(), supportingText = nameError?.takeIf { d.name.isNotEmpty() }?.let { { Text(it) } },
                    textStyle = CodeStyle, modifier = Modifier.fillMaxWidth(),
                )
                if (replaces != null && d.name == replaces) Text("Saved under the same name, it replaces the original.", style = ConclaveType.meta, color = c.fg3)
            }
            OutlinedTextField(value = d.description, onValueChange = { d = d.copy(description = it) }, label = { Text("Description") }, modifier = Modifier.fillMaxWidth())
            OutlinedButton(onClick = { picking = true }, modifier = Modifier.fillMaxWidth()) { Text(d.model?.let { "Model: $it" } ?: "Model: hub default") }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(SessionMode.AGENT to "Agent", SessionMode.CHAT to "Chat", SessionMode.PLAN to "Plan").forEach { (m, label) ->
                    FilterChip(selected = d.mode == m, onClick = { d = d.copy(mode = m) }, label = { Text(label) })
                }
            }
            OutlinedTextField(
                value = tools, onValueChange = { tools = it }, label = { Text("Tools") }, placeholder = { Text("Empty: every tool") },
                singleLine = true, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = d.prompt, onValueChange = { d = d.copy(prompt = it) }, label = { Text("Instructions") },
                textStyle = CodeStyle, modifier = Modifier.fillMaxWidth().heightIn(min = 160.dp),
            )
            Button(
                onClick = { onSave(d.copy(tools = tools.split(',').map { it.trim() }.filter { it.isNotEmpty() }.ifEmpty { null })) },
                enabled = nameError == null,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            ) { Text("Save") }
        }
    }
    if (picking) ModelPickerSheet("Model", groups, d.model, onPick = { d = d.copy(model = it); picking = false }, onDismiss = { picking = false })
}
