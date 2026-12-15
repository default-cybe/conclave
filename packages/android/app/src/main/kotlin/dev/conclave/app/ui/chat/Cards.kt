@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.chat

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material.icons.outlined.Timelapse
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.conclave.app.ui.common.CodeBox
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.rememberNow
import dev.conclave.app.ui.common.outlineButtonBorder
import dev.conclave.app.ui.common.outlineButtonColors
import dev.conclave.app.ui.common.solidButtonColors
import dev.conclave.app.ui.motion.Motion
import dev.conclave.app.ui.motion.Swap
import dev.conclave.app.ui.motion.reducedMotion
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.app.ui.theme.LocalExtraColors
import dev.conclave.client.logic.ApprovalChoice
import dev.conclave.client.logic.ApprovalFlow
import dev.conclave.client.logic.Asks
import dev.conclave.client.logic.QuestionFlow
import dev.conclave.client.logic.Diffs
import dev.conclave.client.logic.Paths
import dev.conclave.client.logic.Inbox
import dev.conclave.client.model.ApprovalRequest
import dev.conclave.client.model.ApprovalResponse
import dev.conclave.client.model.QuestionRequest
import dev.conclave.client.model.Todo
import dev.conclave.client.model.TodoStatus
import dev.conclave.client.motion.Gap
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

private val PrettyJson = Json { prettyPrint = true }

/** The box an approval or a question sits in at the end of the transcript: a hairline, 20dp corners. */
private val PromptShape = RoundedCornerShape(20.dp)

/**
 * An approval at the end of the transcript, like a permission prompt
 * (MOBILE-V2 5): the question ("Run this command?", "Edit redirect.ts?"),
 * the command or file in a mono block, the agent's reason under it in
 * curly quotes, then full width buttons: Allow once, Allow for this chat,
 * Deny. "Waiting 2 min" under the title counts up, an edit's changes are
 * a tap away ("Show the changes"), and Always allow (asked first, with the
 * rule it saves) and the call's details are in the more menu. A decision
 * confirms in place before the prompt goes.
 *
 * A subagent's or a workflow agent's request shows in the chat the owner is
 * in (Asks.kt): a quiet line above the box says who asks ("Subagent email
 * asks"), and the session answer reads "Allow for this subagent", as it
 * applies to the session that asked.
 */
@Composable
fun ApprovalPrompt(
    approval: ApprovalRequest,
    /** Sends the answer; returns when the request finished, false when it failed. */
    onDecide: suspend (ApprovalResponse) -> Boolean,
    modifier: Modifier = Modifier,
    /** The session's folder, so a file reads relative to it. */
    cwd: String? = null,
    /** Called with the approval's id the moment a decision is tapped, so the list holds it while it confirms. */
    onConfirm: (String) -> Unit = {},
    /** The conversation the prompt shows in: a subagent's request there says who asks, above it. */
    viewing: String? = null,
) {
    val c = Conclave.colors
    val reduced = reducedMotion()
    var menu by remember { mutableStateOf(false) }
    var details by remember { mutableStateOf(false) }
    var changes by remember { mutableStateOf(false) }
    val now by rememberNow(1_000)
    val scope = rememberCoroutineScope()
    var flow by remember(approval.id) { mutableStateOf(ApprovalFlow()) }
    val decided = flow.decided
    val confirmAlways = flow.confirmingAlways
    val edge by animateColorAsState(
        when (decided) {
            null -> c.rule2
            ApprovalChoice.DENY -> c.fg3
            else -> c.ok
        },
        tween(if (reduced) 0 else Gap.CONFIRM_MS, easing = Motion.Ease),
        label = "approval-edge",
    )
    fun send(next: Pair<ApprovalFlow, Boolean>, r: ApprovalResponse) {
        flow = next.first
        if (!next.second) return
        onConfirm(approval.id)
        scope.launch { flow = flow.settled(onDecide(r)) }
    }
    fun decide(d: ApprovalChoice, r: ApprovalResponse) = send(flow.decide(d), r)
    val title = remember(approval.tool, approval.summary, approval.input) { Inbox.approvalTitle(approval.tool, approval.summary, approval.input) }
    val subject = remember(approval.tool, approval.summary, approval.input, cwd) { Inbox.approvalSubject(approval.tool, approval.summary, approval.input, cwd) }
    val (_, line) = remember(approval.tool, approval.summary, approval.input) { Inbox.approvalLines(approval.tool, approval.summary, approval.input) }
    val reason = remember(approval.input, line) { Inbox.approvalReason(approval.input, line) }
    // a push or a pull request is said in words, and asks each time (docs/DESIGN.md 30)
    val mono = Inbox.approvalMono(approval.tool)
    val wider = Inbox.approvalWider(approval.tool, approval.noAlways)
    val from = viewing?.let { Asks.fromLine(approval, it) }
    // a command shows itself; an edit's changes open in a sheet (the web's editDiff)
    val diff = remember(approval.input) { if (approval.input.containsKey("command")) null else Inbox.approvalDiff(approval.input) }
    Column(modifier.fillMaxWidth()) {
        if (from != null) AskFromLine(from)
        Column(
            Modifier.fillMaxWidth().clip(PromptShape).background(c.bgRaise).border(1.dp, edge, PromptShape).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(title, style = ConclaveType.title, color = c.fg)
                    Text(Inbox.waitWords(now - approval.createdAt), style = ConclaveType.metaNum, color = c.warn)
                }
                Box {
                    IconButton(onClick = { menu = true }, modifier = Modifier.size(48.dp)) {
                        Icon(Icons.Outlined.MoreHoriz, contentDescription = "More choices", tint = c.fg3, modifier = Modifier.size(20.dp))
                    }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        if (wider) {
                            DropdownMenuItem(text = { Text("Always allow…") }, enabled = decided == null, onClick = {
                                menu = false
                                flow = flow.askAlways()
                            })
                        }
                        DropdownMenuItem(text = { Text(if (details) "Hide details" else "Details") }, onClick = {
                            menu = false
                            details = !details
                        })
                    }
                }
            }
            if (mono) {
                // the command or the file, in mono, scrolling sideways when long
                Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(c.bgSunk).horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 10.dp)) {
                    Text(subject, style = CodeStyle.copy(fontSize = 14.sp, lineHeight = 20.sp), color = c.fg, softWrap = false)
                }
            } else {
                Text(subject, style = ConclaveType.body.copy(fontSize = 16.sp), color = c.fg)
            }
            if (diff != null) {
                TextButton(onClick = { changes = true }, modifier = Modifier.heightIn(min = 44.dp)) {
                    Text("Show the changes", style = ConclaveType.body.copy(fontSize = 15.sp), color = c.fg2)
                }
            }
            // the agent's own words for it, quoted
            if (reason != null) Text(reason, style = ConclaveType.body, color = c.fg2)
            if (details) {
                CodeBox(PrettyJson.encodeToString(JsonObject.serializer(), approval.input), maxLines = 30)
                approval.suggestedRule?.let { Text("Always allow adds the rule $it", style = ConclaveType.meta, color = c.fg3) }
            }
            val open = decided == null
            Column(Modifier.fillMaxWidth().padding(top = 2.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = { decide(ApprovalChoice.ONCE, ApprovalResponse.allowOnce()) },
                    enabled = open || decided == ApprovalChoice.ONCE,
                    colors = solidButtonColors(),
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                ) { Confirmed(decided == ApprovalChoice.ONCE || decided == ApprovalChoice.ALWAYS, "Allow once", if (decided == ApprovalChoice.ALWAYS) "Always allowed" else "Allowed") }
                if (wider) {
                    OutlinedButton(
                        onClick = { decide(ApprovalChoice.SESSION, ApprovalResponse.allowSession()) },
                        enabled = open || decided == ApprovalChoice.SESSION,
                        colors = outlineButtonColors(),
                        border = outlineButtonBorder(),
                        modifier = Modifier.fillMaxWidth().height(48.dp),
                    ) { Confirmed(decided == ApprovalChoice.SESSION, Asks.sessionLabel(approval), Asks.sessionDone(approval)) }
                }
                OutlinedButton(
                    onClick = { decide(ApprovalChoice.DENY, ApprovalResponse.deny()) },
                    enabled = open || decided == ApprovalChoice.DENY,
                    colors = outlineButtonColors(),
                    border = outlineButtonBorder(),
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                ) { Confirmed(decided == ApprovalChoice.DENY, "Deny", "Denied") }
            }
        }
    }
    if (confirmAlways) {
        ConfirmDialog(
            title = "Always allow this?",
            text = "Conclave saves this rule to the hub's permissions and stops asking when a session matches it.",
            confirmLabel = "Always allow",
            onConfirm = { send(flow.confirmAlways(), ApprovalResponse.allowAlways(approval.suggestedRule)) },
            onDismiss = { flow = flow.cancelAlways() },
        ) {
            CodeBox(Inbox.alwaysRule(approval.tool, approval.suggestedRule), modifier = Modifier.padding(top = 12.dp))
            Text("Remove it later in Settings, Permissions.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 12.dp))
        }
    }
    if (changes && diff != null) {
        ModalBottomSheet(onDismissRequest = { changes = false }) {
            Column(Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 16.dp)) {
                Text(Paths.fileName(subject), style = ConclaveType.title, color = c.fg, modifier = Modifier.padding(bottom = 12.dp))
                DiffView(remember(diff) { Diffs.parse(diff) })
            }
        }
    }
}

/** Who asks, quiet, above a subagent's prompt: "Subagent email asks". */
@Composable
private fun AskFromLine(text: String) {
    Text(text, style = ConclaveType.meta, color = Conclave.colors.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 4.dp, bottom = 6.dp))
}

/** A decision's label that swaps to its confirmed words with a check (Swap, 120ms). */
@Composable
private fun Confirmed(on: Boolean, label: String, done: String, color: Color = Color.Unspecified) {
    Swap(on = on, off = { Text(label, color = color) }) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.Check, contentDescription = null, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(6.dp))
            Text(done)
        }
    }
}

/**
 * A question at the end of the transcript (MOBILE-V2 5), as the web's phone
 * card: the question, with "1 of 2" beside it when one request asks several
 * (they step one at a time), its options as full width outlined rows (a tap
 * answers; when it asks for several, taps pick and Send answers), then an
 * "Other answer" field with its send arrow. A subagent's question says who
 * asks above it, as an approval does.
 */
@Composable
fun QuestionPrompt(
    request: QuestionRequest,
    /** Sends the answers; returns when the request finished, false when it failed. */
    onAnswer: suspend (Map<String, String>) -> Boolean,
    modifier: Modifier = Modifier,
    /** The conversation the prompt shows in: a subagent's question there says who asks, above it. */
    viewing: String? = null,
) {
    val scope = rememberCoroutineScope()
    var flow by remember(request.id) { mutableStateOf(QuestionFlow(request.questions.size)) }
    val step = flow.step
    val multi = flow.picked
    val reply = flow.reply
    val busy = flow.sending
    val q = request.questions.getOrNull(step) ?: return
    val total = request.questions.size
    fun commit(value: String) {
        val (next, send) = flow.answer(q.question, value)
        flow = next
        if (send != null) scope.launch { flow = flow.settled(onAnswer(send)) }
    }
    val c = Conclave.colors
    val from = viewing?.let { Asks.fromLine(request, it) }
    Column(modifier.fillMaxWidth()) {
        if (from != null) AskFromLine(from)
        Column(
            Modifier.fillMaxWidth().clip(PromptShape).background(c.bgRaise).border(1.dp, c.rule2, PromptShape).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            q.header?.let { Text(it, style = ConclaveType.meta, color = c.fg3) }
            val counter = Inbox.questionStep(step, total)
            Text(
                buildAnnotatedString {
                    append(q.question)
                    if (counter != null) withStyle(SpanStyle(color = c.fg3, fontSize = 14.sp, fontWeight = FontWeight.Normal)) { append("  $counter") }
                },
                style = ConclaveType.body.copy(fontSize = 16.sp, fontWeight = FontWeight.SemiBold),
                color = c.fg,
            )
            q.options.forEach { opt ->
                val on = opt.label in multi
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .border(1.dp, if (on) c.fg else c.rule2, RoundedCornerShape(12.dp))
                        .selectable(selected = on, enabled = !busy, role = if (q.multiSelect) Role.Checkbox else Role.Button, onClick = {
                            if (q.multiSelect) {
                                flow = flow.pick(opt.label)
                            } else {
                                commit(opt.label)
                            }
                        })
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(opt.label, style = ConclaveType.body.copy(fontSize = 16.sp, fontWeight = FontWeight.Medium), color = if (busy) c.fg3 else c.fg)
                        opt.description?.let { Text(it, style = ConclaveType.body.copy(fontSize = 14.sp), color = c.fg3) }
                    }
                    if (on) Icon(Icons.Outlined.Check, contentDescription = null, tint = c.fg, modifier = Modifier.size(18.dp))
                }
            }
            if (q.multiSelect) {
                Button(
                    enabled = multi.isNotEmpty() && !busy,
                    colors = solidButtonColors(),
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                    onClick = { commit(multi.joinToString(", ")) },
                ) { Text(if (busy) "Sending" else "Send") }
            }
            val canSend = reply.isNotBlank() && !busy
            OutlinedTextField(
                value = reply,
                onValueChange = { flow = flow.type(it) },
                placeholder = { Text("Other answer") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { if (canSend) commit(reply.trim()) }),
                trailingIcon = {
                    IconButton(onClick = { commit(reply.trim()) }, enabled = canSend) {
                        Icon(Icons.Outlined.ArrowUpward, contentDescription = "Send the answer", tint = if (canSend) c.fg else c.fg3)
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

@Composable
fun TodoSheet(todos: List<Todo>, onDismiss: () -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
            Text("Todo list", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
            LazyColumn {
                items(todos) { t ->
                    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        val (icon, tint) = when (t.status) {
                            TodoStatus.COMPLETED -> Icons.Outlined.CheckCircle to LocalExtraColors.current.success
                            TodoStatus.IN_PROGRESS -> Icons.Outlined.Timelapse to MaterialTheme.colorScheme.primary
                            TodoStatus.PENDING -> Icons.Outlined.RadioButtonUnchecked to MaterialTheme.colorScheme.outline
                        }
                        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
                        Spacer(Modifier.width(12.dp))
                        Text(
                            if (t.status == TodoStatus.IN_PROGRESS) t.activeForm ?: t.content else t.content,
                            style = MaterialTheme.typography.bodyLarge,
                            textDecoration = if (t.status == TodoStatus.COMPLETED) TextDecoration.LineThrough else null,
                            color = if (t.status == TodoStatus.COMPLETED) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                        )
                    }
                }
            }
            Spacer(Modifier.size(24.dp))
        }
    }
}
