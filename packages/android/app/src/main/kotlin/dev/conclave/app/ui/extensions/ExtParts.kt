@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.extensions

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.StateTone
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

/** A full-height bottom sheet with a title, a quiet line under it and a scrolling body (the web's Drawer on a phone). */
@Composable
internal fun ExtSheet(title: String, sub: String? = null, onDismiss: () -> Unit, body: @Composable ColumnScope.() -> Unit) {
    val c = Conclave.colors
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.navigationBarsPadding().padding(horizontal = 16.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, style = ConclaveType.title, color = c.fg)
            if (!sub.isNullOrBlank()) Text(sub, style = ConclaveType.meta, color = c.fg3)
            body()
            Spacer(Modifier.heightIn(min = 32.dp))
        }
    }
}

/** A text action, like the web's TextAction. */
@Composable
internal fun Act(label: String, enabled: Boolean = true, color: Color? = null, onClick: () -> Unit) {
    TextButton(onClick = onClick, enabled = enabled) { Text(label, color = if (enabled) color ?: Conclave.colors.fg2 else Conclave.colors.fg3) }
}

/** An overflow menu: label to action; a null action is a disabled line. */
@Composable
internal fun MoreMenu(label: String, items: List<Pair<String, (() -> Unit)?>>) {
    var open by remember { mutableStateOf(false) }
    Box {
    IconButton(onClick = { open = true }, modifier = Modifier.semantics { contentDescription = label }) { Text("⋯", color = Conclave.colors.fg2) }
    DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
        items.forEach { (text, run) ->
            DropdownMenuItem(text = { Text(text) }, enabled = run != null, onClick = { open = false; run?.invoke() })
        }
    }
    }
}

@Composable
internal fun toneColor(t: StateTone): Color {
    val c = Conclave.colors
    return when (t) {
        StateTone.OK -> c.ok
        StateTone.FAULT -> c.fault
        StateTone.WARN -> c.warn
        StateTone.DIM -> c.fg3
        else -> c.fg2
    }
}

private val loose = Json { ignoreUnknownKeys = true }

/** Parses a JSON object as typed; returns the object or the error words the web shows. */
internal fun parseObject(text: String, shape: String): Pair<JsonObject?, String?> = try {
    val v = loose.parseToJsonElement(text.ifBlank { "{}" })
    if (v is JsonObject) v to null else null to "The input must be a JSON object, like $shape."
} catch (e: Exception) {
    null to "Not valid JSON. Fix it, or set it back to {}."
}

internal fun pretty(o: JsonObject?): String = if (o == null) "{}" else Json { prettyPrint = true }.encodeToString(JsonObject.serializer(), o)
