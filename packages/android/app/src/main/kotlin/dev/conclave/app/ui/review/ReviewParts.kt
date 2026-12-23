@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.review

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.conclave.app.ui.common.CodeBox
import dev.conclave.app.ui.common.Segmented
import dev.conclave.app.ui.common.StateWordText
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.outlineButtonBorder
import dev.conclave.app.ui.common.outlineButtonColors
import dev.conclave.app.ui.common.toneColor
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.DiffRow
import dev.conclave.client.logic.ReviewDesk
import dev.conclave.client.logic.ReviewImportException
import dev.conclave.client.logic.ReviewImports
import dev.conclave.client.logic.ReviewReport
import dev.conclave.client.logic.ReviewTools
import dev.conclave.client.logic.StateTone
import dev.conclave.client.logic.ToolResult
import dev.conclave.client.model.ReviewRow
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException

/** The counts as one bar of state colors with the words under it (web StatusBar; no tiles). */
@Composable
fun ReviewStatusBar(slices: List<ReviewDesk.Slice>, totals: Boolean, modifier: Modifier = Modifier) {
    val c = Conclave.colors
    val all = slices.sumOf { it.count }
    val words = slices.joinToString(", ") { "${it.count} ${it.label}" }
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(2.dp)).background(c.rule)
                .semantics { contentDescription = "${if (totals) "Totals in the file" else "Status"}: $words" },
            horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            slices.filter { it.count > 0 }.forEach { s ->
                Box(Modifier.weight(s.count.toFloat()).fillMaxHeight().background(toneColor(s.tone)))
            }
        }
        Row(Modifier.padding(top = 8.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            Text(if (totals) "Totals in the file" else "$all ${if (all == 1L) "row" else "rows"}", style = ConclaveType.meta, color = c.fg3)
            slices.forEach { s ->
                Row {
                    Text("${s.count} ", style = ConclaveType.meta, color = c.fg)
                    StateWordText(s.label, s.tone)
                }
            }
        }
    }
}

/** One finding as a list row: title, the place and session under it, the state word at the right. */
@Composable
fun ReviewRowLine(title: String, meta: List<String>, state: String, tone: StateTone, selected: Boolean = false, onClick: () -> Unit) {
    val c = Conclave.colors
    Row(
        Modifier.fillMaxWidth().background(if (selected) c.bgRaise else c.bg).clickable(onClickLabel = "Open evidence", role = androidx.compose.ui.semantics.Role.Button, onClick = onClick).heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = ConclaveType.rowTitle, color = c.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val m = meta.filter { it.isNotBlank() }
            if (m.isNotEmpty()) Text(m.joinToString(" · "), style = ConclaveType.meta, color = c.fg3, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.width(12.dp))
        StateWordText(state, tone)
    }
}

/** A labelled choice as a text button with a menu (filters on a phone: no chips). */
@Composable
fun <T> ChoiceMenu(label: String, value: T, options: List<Pair<T, String>>, onChange: (T) -> Unit, modifier: Modifier = Modifier) {
    val c = Conclave.colors
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        TextButton(onClick = { open = true }) {
            Text("$label: ", style = ConclaveType.meta, color = c.fg3)
            Text(options.firstOrNull { it.first == value }?.second ?: "", style = ConclaveType.meta, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { (v, words) ->
                DropdownMenuItem(text = { Text(words, maxLines = 2, overflow = TextOverflow.Ellipsis) }, onClick = {
                    open = false
                    onChange(v)
                })
            }
        }
    }
}

/** A plain text field for notes; at most [ReviewDesk.NOTE_MAX] characters, counted when near. */
@Composable
fun NoteField(label: String, value: String, onChange: (String) -> Unit, enabled: Boolean = true) {
    val c = Conclave.colors
    OutlinedTextField(
        value = value,
        onValueChange = { onChange(it.take(ReviewDesk.NOTE_MAX)) },
        label = { Text(label) },
        enabled = enabled,
        minLines = 2,
        maxLines = 8,
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
        supportingText = if (value.length > ReviewDesk.NOTE_MAX - 400) ({ Text("${value.length} / ${ReviewDesk.NOTE_MAX}", color = c.fg3) }) else null,
        modifier = Modifier.fillMaxWidth(),
    )
}

/**
 * Notes and remediation of one hub row: edited in place, saved over the
 * row's revision. When someone saved first, their words show with Use theirs
 * and Keep mine; nothing typed is lost.
 */
@Composable
fun HubNoteEditor(row: ReviewRow, vm: ReviewRowsViewModel) {
    val c = Conclave.colors
    val drafts by vm.drafts.collectAsState()
    val saving = row.id in vm.saving.collectAsState().value
    val error = vm.saveError.collectAsState().value[row.id]
    val d = drafts[row.id] ?: NoteDraft.of(row)
    // a newer save from elsewhere while you typed (web HubNotes)
    val conflict = d.dirty && row.revision > d.rev
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        NoteField("Notes", d.note, { vm.edit(row, note = it) })
        NoteField("Remediation", d.fix, { vm.edit(row, fix = it) })
        if (conflict) {
            Column(Modifier.fillMaxWidth().background(c.bgRaise, RoundedCornerShape(6.dp)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("These notes were saved elsewhere while you typed. Nothing was overwritten.", style = ConclaveType.body, color = c.warn)
                Text("Saved version, revision ${row.revision}", style = ConclaveType.meta, color = c.fg3)
                Text("Notes", style = ConclaveType.meta, color = c.fg3)
                CodeBox(row.note.ifEmpty { "Empty" }, maxLines = 12)
                Text("Remediation", style = ConclaveType.meta, color = c.fg3)
                CodeBox(row.fix.ifEmpty { "Empty" }, maxLines = 12)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { vm.keepMine(row) }, enabled = !saving, colors = outlineButtonColors(), border = outlineButtonBorder()) { Text("Keep mine and save") }
                    TextButton(onClick = { vm.discard(row.id) }) { Text("Use the saved version", color = c.fg2) }
                }
            }
        } else {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { vm.save(row) }, enabled = d.dirty && !saving, colors = outlineButtonColors(), border = outlineButtonBorder()) { Text("Save notes") }
                if (d.dirty && !saving) TextButton(onClick = { vm.discard(row.id) }) { Text("Discard changes", color = c.fg2) }
            }
            val word = when {
                saving -> "Saving…"
                error != null -> error
                d.dirty -> "Not saved yet."
                row.revision > 0 -> "Saved on the hub."
                else -> "Saved on your hub with this finding. Every device of yours sees it."
            }
            Text(word, style = ConclaveType.meta, color = if (error != null) c.fault else c.fg3)
        }
    }
}

/** Notes kept on this phone only (an imported row, an older hub, an incognito session). */
@Composable
fun LocalNoteEditor(note: ReviewDesk.Note?, onNote: (ReviewDesk.Note) -> Unit, why: String) {
    val c = Conclave.colors
    val n = note ?: ReviewDesk.Note()
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        NoteField("Notes", n.note, { onNote(n.copy(note = it)) })
        NoteField("Remediation", n.fix, { onNote(n.copy(fix = it)) })
        Text(why, style = ConclaveType.meta, color = c.fg3)
    }
}

/** A heading with its rule, as the web desk's Part. */
@Composable
fun ReviewPart(title: String, meta: String? = null, action: Pair<String, () -> Unit>? = null) {
    val c = Conclave.colors
    Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 16.dp)) {
        Row(verticalAlignment = if (action == null) Alignment.Bottom else Alignment.CenterVertically) {
            Text(title, style = ConclaveType.body.copy(fontWeight = FontWeight.SemiBold), color = c.fg, modifier = Modifier.semantics { heading() })
            if (meta != null) {
                Spacer(Modifier.width(8.dp))
                Text(meta, style = ConclaveType.meta, color = c.fg3)
            }
            if (action != null) {
                Spacer(Modifier.weight(1f))
                TextButton(onClick = action.second) { Text(action.first) }
            }
        }
        HorizontalDivider(Modifier.padding(top = 6.dp), thickness = 1.dp, color = c.rule)
    }
}

fun copyText(context: Context, label: String, text: String) {
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(label, text))
}

/**
 * Opens a SARIF, garak or KTAP file with the system picker and reads it on
 * this phone: refused over 2 MiB before reading, parsed off the main thread,
 * never sent anywhere. Returns the launcher's start.
 */
@Composable
fun rememberReportPicker(onReport: (name: String, ReviewReport) -> Unit, onError: (name: String, String) -> Unit): () -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val open = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val name = displayName(context, uri) ?: "The file"
            try {
                val report = withContext(Dispatchers.IO) {
                    val size = fileSize(context, uri)
                    if (size != null && size > ReviewImports.MAX_BYTES) throw ReviewImportException("Report is larger than 2 MiB")
                    val bytes = (context.contentResolver.openInputStream(uri) ?: throw IOException("The file could not be read.")).use { input ->
                        // read at most one byte past the limit, so a file whose size was not told is still refused
                        val out = java.io.ByteArrayOutputStream()
                        val buf = ByteArray(64 * 1024)
                        while (out.size() <= ReviewImports.MAX_BYTES) {
                            val n = input.read(buf, 0, minOf(buf.size, ReviewImports.MAX_BYTES + 1 - out.size()))
                            if (n < 0) break
                            out.write(buf, 0, n)
                        }
                        if (out.size() > ReviewImports.MAX_BYTES) throw ReviewImportException("Report is larger than 2 MiB")
                        out.toByteArray()
                    }
                    withContext(Dispatchers.Default) { ReviewImports.parse(bytes.decodeToString()) }
                }
                onReport(name, report)
            } catch (e: CancellationException) {
                throw e
            } catch (e: ReviewImportException) {
                onError(name, e.message ?: "unreadable")
            } catch (e: Exception) {
                onError(name, errorText(e))
            }
        }
    }
    return { open.launch(arrayOf("application/json", "application/sarif+json", "text/plain", "application/octet-stream", "*/*")) }
}

private fun displayName(context: Context, uri: Uri): String? = runCatching {
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
}.getOrNull()

private fun fileSize(context: Context, uri: Uri): Long? = runCatching {
    context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { c -> if (c.moveToFirst() && !c.isNull(0)) c.getLong(0) else null }
}.getOrNull()

/** Save a Markdown draft through the system's file picker; [text] is read when the place is picked. */
@Composable
fun rememberDraftSaver(text: () -> String, onDone: (String) -> Unit): (String) -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/markdown")) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        val body = text()
        scope.launch {
            val said = try {
                withContext(Dispatchers.IO) {
                    context.contentResolver.openOutputStream(uri)?.use { it.write(body.toByteArray()) } ?: throw IOException("Could not write the file.")
                }
                "Saved the review draft."
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                "Could not save the draft. ${errorText(e)}"
            }
            onDone(said)
        }
    }
    return { name -> save.launch(name) }
}

private enum class Tool { JSON, TIME, DIFF }

/**
 * Local tools (web LocalTools.tsx): a JSON formatter, a time converter and
 * a side-by-side diff. Everything runs on this phone: nothing is sent or
 * saved, and the inputs go when the sheet closes.
 */
@Composable
fun LocalToolsSheet(onDismiss: () -> Unit) {
    val c = Conclave.colors
    var tool by remember { mutableStateOf(Tool.JSON) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.bgRaise) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Local tools", style = ConclaveType.title, color = c.fg)
            Text("Runs only on this phone. Nothing is sent or saved, and it clears on close.", style = ConclaveType.meta, color = c.fg3)
            Segmented(tool, listOf(Tool.JSON to "JSON", Tool.TIME to "Time", Tool.DIFF to "Diff"), { tool = it }, Modifier.fillMaxWidth())
            when (tool) {
                Tool.JSON -> JsonTool()
                Tool.TIME -> TimeTool()
                Tool.DIFF -> DiffTool()
            }
        }
    }
}

private val NO_AUTOCORRECT = KeyboardOptions(autoCorrectEnabled = false, capitalization = KeyboardCapitalization.None)

@Composable
private fun ToolError(text: String) {
    Text(text, style = ConclaveType.meta, color = Conclave.colors.fault, modifier = Modifier.semantics { contentDescription = text })
}

@Composable
private fun JsonTool() {
    var text by remember { mutableStateOf("") }
    var out by remember { mutableStateOf<ToolResult<String>?>(null) }
    OutlinedTextField(text, { text = it.take(ReviewTools.JSON_MAX_CHARS + 1) }, label = { Text("JSON") }, textStyle = ConclaveType.code, keyboardOptions = NO_AUTOCORRECT, minLines = 4, maxLines = 10, modifier = Modifier.fillMaxWidth())
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedButton(onClick = { out = ReviewTools.formatJson(text, 2) }, colors = outlineButtonColors(), border = outlineButtonBorder()) { Text("Format") }
        TextButton(onClick = { out = ReviewTools.formatJson(text, 0) }) { Text("Minify", color = Conclave.colors.fg2) }
    }
    when (val o = out) {
        is ToolResult.Err -> ToolError(o.error)
        is ToolResult.Ok -> CodeBox(o.value, maxLines = 40)
        null -> Unit
    }
}

@Composable
private fun TimeTool() {
    val c = Conclave.colors
    var text by remember { mutableStateOf("") }
    Row(verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(text, { text = it.take(ReviewTools.TIME_MAX_CHARS + 1) }, label = { Text("Unix time or date") }, placeholder = { Text("1700000000 or 2026-01-31T12:00:00Z") }, singleLine = true, textStyle = ConclaveType.code, keyboardOptions = NO_AUTOCORRECT, modifier = Modifier.weight(1f))
        TextButton(onClick = { text = (System.currentTimeMillis() / 1000).toString() }) { Text("Now", color = c.fg2) }
    }
    if (text.isBlank()) return
    when (val r = ReviewTools.convertTime(text)) {
        is ToolResult.Err -> ToolError(r.error)
        is ToolResult.Ok -> SelectionContainer {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                listOf("UTC" to r.value.iso, "Local" to r.value.local, "Seconds" to r.value.seconds.toString(), "Millis" to r.value.millis.toString()).forEach { (k, v) ->
                    Row {
                        Text(k, style = ConclaveType.code, color = c.fg3, modifier = Modifier.width(72.dp))
                        Text(v, style = ConclaveType.code, color = c.fg)
                    }
                }
            }
        }
    }
}

@Composable
private fun DiffTool() {
    val c = Conclave.colors
    var a by remember { mutableStateOf("") }
    var b by remember { mutableStateOf("") }
    var out by remember { mutableStateOf<ToolResult<List<DiffRow>>?>(null) }
    OutlinedTextField(a, { a = it.take(ReviewTools.DIFF_MAX_CHARS + 1) }, label = { Text("Original") }, textStyle = ConclaveType.code, keyboardOptions = NO_AUTOCORRECT, minLines = 3, maxLines = 8, modifier = Modifier.fillMaxWidth())
    OutlinedTextField(b, { b = it.take(ReviewTools.DIFF_MAX_CHARS + 1) }, label = { Text("Changed") }, textStyle = ConclaveType.code, keyboardOptions = NO_AUTOCORRECT, minLines = 3, maxLines = 8, modifier = Modifier.fillMaxWidth())
    OutlinedButton(onClick = { out = ReviewTools.sideBySide(a, b) }, colors = outlineButtonColors(), border = outlineButtonBorder()) { Text("Compare") }
    when (val o = out) {
        is ToolResult.Err -> ToolError(o.error)
        is ToolResult.Ok -> if (o.value.all { it.kind == "same" }) {
            Text("No differences.", style = ConclaveType.meta, color = c.fg3)
        } else {
            Column(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
                o.value.forEach { r ->
                    val del = r.kind == "changed" || r.kind == "removed"
                    val add = r.kind == "changed" || r.kind == "added"
                    Row {
                        DiffCell(r.left?.no, r.left?.text, if (del) c.delBg else null)
                        DiffCell(r.right?.no, r.right?.text, if (add) c.addBg else null)
                    }
                }
            }
        }
        null -> Unit
    }
}

@Composable
private fun DiffCell(no: Int?, text: String?, tint: androidx.compose.ui.graphics.Color?) {
    val c = Conclave.colors
    Row(Modifier.width(260.dp).background(tint ?: c.bgRaise).padding(horizontal = 4.dp, vertical = 1.dp)) {
        Text(no?.toString() ?: "", style = ConclaveType.code, color = c.fg3, modifier = Modifier.width(32.dp))
        Text(text ?: "", style = ConclaveType.code, color = c.fg)
    }
}
