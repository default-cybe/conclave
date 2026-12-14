package dev.conclave.app.ui.chat

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Build
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SmartToy
import androidx.compose.material.icons.outlined.Terminal
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import dev.conclave.app.ui.common.CodeBox
import dev.conclave.app.ui.motion.Knot
import dev.conclave.app.ui.workflows.LocalOpenWorkflowRun
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.app.ui.theme.LocalExtraColors
import dev.conclave.client.logic.DiffLine
import dev.conclave.client.logic.Diffs
import dev.conclave.client.logic.LineComments
import dev.conclave.client.logic.Syntax
import dev.conclave.app.ui.common.LocalCommentOn
import dev.conclave.client.logic.Paths
import dev.conclave.client.logic.ToolSummary
import dev.conclave.client.model.ToolResultBlock
import dev.conclave.client.model.ToolUseBlock
import dev.conclave.client.model.string
import dev.conclave.client.motion.KnotState
import kotlinx.serialization.json.Json

private val PrettyJson = Json { prettyPrint = true }

/** The folder of the session on screen: tool rows name files relative to it ("src/auth/redirect.ts"). */
val LocalSessionCwd = staticCompositionLocalOf<String?> { null }

private fun toolIcon(name: String): ImageVector = when (name) {
    "Bash" -> Icons.Outlined.Terminal
    "Read" -> Icons.Outlined.Description
    "Edit", "Write", "MultiEdit", "NotebookEdit" -> Icons.Outlined.EditNote
    "Grep", "Glob" -> Icons.Outlined.Search
    "WebFetch", "WebSearch" -> Icons.Outlined.Language
    "Task" -> Icons.Outlined.SmartToy
    else -> Icons.Outlined.Build
}

/** One tool call: a summary line, expandable to input and output (or a colored diff for edits). */
@Composable
fun ToolCard(use: ToolUseBlock, result: ToolResultBlock?, running: Boolean, progress: String?) {
    var expanded by rememberSaveable(use.id) { mutableStateOf(false) }
    val cwd = LocalSessionCwd.current
    val summary = remember(use.name, use.input, cwd) {
        if (use.name.isBlank()) "Preparing a tool call" else ToolSummary.of(use.name, use.input, cwd)
    }
    // a file: its verb, then the path with the folders cut before the name
    val file = remember(use.name, use.input, cwd) { ToolSummary.file(use.name, use.input, cwd) }
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column {
            Row(
                Modifier.fillMaxWidth().clickable { expanded = !expanded }.padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(toolIcon(use.name), contentDescription = null, modifier = Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.width(10.dp))
                if (file != null && !expanded) {
                    FileSummary(file.first, file.second, Modifier.weight(1f))
                } else {
                    Text(
                        summary,
                        style = CodeStyle,
                        maxLines = if (expanded) 4 else 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                }
                Spacer(Modifier.width(8.dp))
                // State as a word (spec 10.17). A running tool shows the still working Knot: the turn's
                // live line already has the one that moves, and rows never animate a Knot.
                when {
                    result?.isError == true -> Text("failed", style = ConclaveType.meta, color = Conclave.colors.fault)
                    result != null -> Text("done", style = ConclaveType.meta, color = Conclave.colors.fg3)
                    running -> Row(verticalAlignment = Alignment.CenterVertically) {
                        Knot(KnotState.TOOL, size = 12.dp, still = true, surface = MaterialTheme.colorScheme.surfaceContainerLow)
                        Spacer(Modifier.width(6.dp))
                        Text("running", style = ConclaveType.meta, color = Conclave.colors.signal)
                    }
                }
                Spacer(Modifier.width(4.dp))
                Icon(if (expanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, contentDescription = null, modifier = Modifier.size(18.dp))
            }
            // a Workflow call opens its run: phases, agents and the result
            val openRun = LocalOpenWorkflowRun.current
            val runId = result?.meta?.workflowRunId
            if (use.name == "Workflow" && runId != null && openRun != null) {
                TextButton(onClick = { openRun(runId) }, modifier = Modifier.padding(start = 30.dp)) { Text("Open run") }
            }
            if (running && !progress.isNullOrBlank()) {
                Text(
                    progress.lines().lastOrNull { it.isNotBlank() } ?: progress,
                    style = CodeStyle,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(start = 40.dp, end = 12.dp, bottom = 8.dp),
                )
            }
            if (expanded) {
                Column(Modifier.padding(start = 12.dp, end = 12.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    val diff = remember(use, result) { if (Diffs.isEditTool(use.name)) Diffs.forTool(use, result) else null }
                    if (diff != null) {
                        DiffView(diff, path = use.input.string("file_path") ?: use.input.string("path") ?: result?.meta?.path)
                    } else {
                        Label("Input")
                        val input = remember(use.input, use.partialInput) {
                            if (use.input.isEmpty() && use.partialInput.isNotEmpty()) use.partialInput
                            else PrettyJson.encodeToString(kotlinx.serialization.json.JsonObject.serializer(), use.input)
                        }
                        CodeBox(input, maxLines = 40)
                    }
                    if (result != null) {
                        Label(if (result.isError) "Error" else "Output")
                        OutputView(result)
                    }
                    result?.meta?.let { meta ->
                        val parts = buildList {
                            meta.exitCode?.let { add("exit $it") }
                            meta.durationMs?.let { add("${it} ms") }
                            if (meta.truncated == true) add("truncated")
                            if (meta.external == true) add("run by the harness")
                        }
                        if (parts.isNotEmpty()) Text(parts.joinToString(", "), style = ConclaveType.metaNum, color = Conclave.colors.fg3)
                    }
                }
            }
        }
    }
}

/**
 * "Read src/auth/redirect.ts" on one line. When the row is too narrow the
 * folders give way first ("src/au…redirect.ts"), the file name last: the
 * name is measured before the weighted folders.
 */
@Composable
private fun FileSummary(verb: String, path: String, modifier: Modifier = Modifier) {
    val (folders, name) = remember(path) { Paths.split(path) }
    Row(modifier) {
        Text("$verb ", style = CodeStyle, maxLines = 1)
        if (folders.isNotEmpty()) {
            Text(folders, style = CodeStyle, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        }
        Text(name, style = CodeStyle, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun Label(text: String) {
    Text(text, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun OutputView(result: ToolResultBlock) {
    var all by remember(result) { mutableStateOf(false) }
    val text = remember(result) { result.text }
    val lines = remember(text) { text.lines() }
    val limit = 60
    CodeBox(if (all || lines.size <= limit) text else lines.take(limit).joinToString("\n"), wrapToggle = true)
    if (!all && lines.size > limit) {
        TextButton(onClick = { all = true }) { Text("Show all ${lines.size} lines") }
    }
}

/**
 * A diff (web Code.tsx Diff): the line numbers (fg3), a sign gutter and
 * syntax colours, added and removed rows tinted. Long lines wrap, as the
 * web does on a phone. Where the session on screen takes comments
 * ([LocalCommentOn]) each number is a button: it opens a comment box under
 * the line, and with the box still empty a tap on another number picks the
 * range (touch has no Shift). [path] names the file the comment is on.
 */
@Composable
fun DiffView(lines: List<DiffLine>, path: String? = null, maxLines: Int = 200) {
    val extra = LocalExtraColors.current
    val c = Conclave.colors
    val commentOn = LocalCommentOn.current.takeIf { path != null }
    var all by remember(lines) { mutableStateOf(false) }
    val numbered = remember(lines) { Diffs.number(lines).filter { it.kind != DiffLine.Kind.META } }
    val shown = if (all) numbered else numbered.take(maxLines)
    // the picked lines, as indexes into what is shown; the box opens under the last
    var pick by remember(lines) { mutableStateOf<IntRange?>(null) }
    var from by remember(lines) { mutableStateOf(-1) }
    var note by remember(lines) { mutableStateOf("") }
    val close = { pick = null; from = -1; note = "" }
    val choose = { i: Int ->
        val p = pick
        when {
            p != null && p.first == i && p.last == i -> close()
            p != null && note.isBlank() -> pick = minOf(from, i)..maxOf(from, i)
            else -> { from = i; pick = i..i }
        }
    }
    val syn = remember(c) { mapOf(Syntax.Tok.KEYWORD to c.synKw, Syntax.Tok.STRING to c.synStr, Syntax.Tok.NUMBER to c.synNum, Syntax.Tok.TYPE to c.synType, Syntax.Tok.COMMENT to c.fg3) }
    Surface(
        shape = RoundedCornerShape(5.dp),
        color = extra.codeBg,
        border = BorderStroke(1.dp, c.rule),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(vertical = 6.dp)) {
            shown.forEachIndexed { i, line ->
                if (line.kind == DiffLine.Kind.HUNK) {
                    Text(Diffs.hunkLabel(line.text), style = CodeStyle, color = c.fg3, modifier = Modifier.padding(horizontal = 10.dp, vertical = 2.dp))
                    return@forEachIndexed
                }
                val picked = pick?.contains(i) == true
                val bg = when (line.kind) {
                    DiffLine.Kind.ADD -> extra.diffAddBg
                    DiffLine.Kind.DEL -> extra.diffDelBg
                    else -> Color.Transparent
                }
                val body = if (line.kind == DiffLine.Kind.CONTEXT) line.text.removePrefix(" ") else line.text.drop(1)
                val styled = remember(body, path, syn) {
                    buildAnnotatedString {
                        append(body.ifEmpty { " " })
                        Syntax.spans(body, path).forEach { addStyle(SpanStyle(color = syn.getValue(it.tok)), it.start, it.end) }
                    }
                }
                val no = line.number?.toString().orEmpty()
                Row(Modifier.fillMaxWidth().background(bg).height(IntrinsicSize.Min)) {
                    // a picked line has the signal rule at its left edge
                    Box(Modifier.width(2.dp).fillMaxHeight().background(if (picked) c.signal else Color.Transparent))
                    val num = Modifier.width(34.dp).padding(end = 4.dp)
                    if (commentOn != null) {
                        Text(
                            no,
                            style = CodeStyle,
                            color = if (picked) c.fg else c.fg3,
                            textAlign = TextAlign.End,
                            modifier = num.clickable(onClickLabel = "Comment on line $no") { choose(i) }.semantics { contentDescription = "Comment on line $no"; selected = picked },
                        )
                    } else {
                        Text(no, style = CodeStyle, color = c.fg3, textAlign = TextAlign.End, modifier = num)
                    }
                    Text(
                        when (line.kind) { DiffLine.Kind.ADD -> "+"; DiffLine.Kind.DEL -> "−"; else -> "" },
                        style = CodeStyle,
                        color = when (line.kind) { DiffLine.Kind.ADD -> extra.diffAddFg; DiffLine.Kind.DEL -> extra.diffDelFg; else -> c.fg4 },
                        textAlign = TextAlign.Center,
                        modifier = Modifier.width(14.dp),
                    )
                    Text(styled, style = CodeStyle, color = c.fg, modifier = Modifier.weight(1f).padding(end = 10.dp))
                }
                val p = pick
                if (commentOn != null && p != null && i == p.last) {
                    val span = LineComments.spanWords(LineComments.span(shown.subList(p.first, p.last + 1)))
                    Column(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp)) {
                        OutlinedTextField(
                            value = note,
                            onValueChange = { note = it },
                            minLines = 2,
                            maxLines = 8,
                            placeholder = { Text(if (p.first == p.last) "Comment on $span. Tap another number for a range." else "Comment on $span") },
                            modifier = Modifier.fillMaxWidth().semantics { contentDescription = "Comment on $span" },
                        )
                        Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            Button(onClick = {
                                if (note.isNotBlank()) {
                                    commentOn(path!!, shown.subList(p.first, p.last + 1), note)
                                    close()
                                }
                            }, enabled = note.isNotBlank()) { Text("Add comment") }
                            TextButton(onClick = close) { Text("Cancel") }
                        }
                    }
                }
            }
        }
    }
    if (!all && numbered.size > maxLines) {
        TextButton(onClick = { all = true }) { Text("Show all ${numbered.size} lines") }
    }
}
