@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package dev.conclave.app.ui.workflows

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.chat.DiffView
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.SectionHeader
import dev.conclave.app.ui.common.Segmented
import dev.conclave.app.ui.common.StateWordText
import dev.conclave.app.ui.common.solidButtonColors
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.Diffs
import dev.conclave.client.logic.Paths
import dev.conclave.client.logic.StateTone
import dev.conclave.client.logic.WorkflowLimits
import dev.conclave.client.logic.WorkflowWords
import dev.conclave.client.model.WorkflowCall
import dev.conclave.client.model.WorkflowRun
import dev.conclave.client.model.WorkflowRunDetail
import dev.conclave.client.model.WorktreeState
import dev.conclave.client.model.repo
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

/** The calls waiting on a route (web RunLimits.tsx WaitStrip): "6 waiting on Claude plans, backing off 40 s." */
@Composable
internal fun WaitStrip(run: WorkflowRun, modifier: Modifier = Modifier) {
    val lines = WorkflowLimits.waitStrip(run.waits)
    if (lines.isEmpty()) return
    Text(lines.joinToString(". ") + ".", style = ConclaveType.meta, color = Conclave.colors.warn, modifier = modifier)
}

/**
 * A live run's own limits (web RunLimits.tsx RunControls), kept in its meta and
 * live at once: other families when busy, priority on the routes, and agents at
 * once. Unset follows the hub.
 */
@Composable
internal fun RunControlsRow(run: WorkflowRun, hubOverflow: Boolean, onSet: (kotlinx.serialization.json.JsonObject) -> Unit) {
    val c = Conclave.colors
    val ctl = run.controls
    var text by remember(run.id, ctl?.concurrency) { mutableStateOf(ctl?.concurrency?.toString().orEmpty()) }
    val n = WorkflowLimits.runConcurrency(text)
    val valid = n != WorkflowLimits.INVALID
    val dirty = valid && n != ctl?.concurrency
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Other families when busy", style = ConclaveType.body, color = c.fg3, modifier = Modifier.weight(1f))
            val on = ctl?.overflow ?: hubOverflow
            Switch(checked = on, onCheckedChange = { v -> onSet(buildJsonObject { put("overflow", if (v == hubOverflow) JsonNull else JsonPrimitive(v)) }) })
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Priority", style = ConclaveType.body, color = c.fg3, modifier = Modifier.weight(1f))
            Segmented(
                value = ctl?.priority ?: "normal",
                options = listOf("low" to "Low", "normal" to "Normal", "high" to "High"),
                onChange = { v -> onSet(buildJsonObject { put("priority", if (v == "normal") JsonNull else JsonPrimitive(v)) }) },
                // Segmented fills the row by itself and would squeeze the label to one letter a line
                modifier = Modifier.weight(2.5f),
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("At once", style = ConclaveType.body, color = c.fg3, modifier = Modifier.weight(1f))
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                placeholder = { Text("No cap") },
                singleLine = true,
                isError = !valid,
                textStyle = CodeStyle,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.width(110.dp),
            )
            if (dirty) {
                Spacer(Modifier.width(8.dp))
                Button(onClick = { onSet(buildJsonObject { put("concurrency", n?.let { JsonPrimitive(it) } ?: JsonNull) }) }, colors = solidButtonColors()) { Text("Save") }
            }
        }
    }
}

/**
 * A race's winner (web Race.tsx): who won and why, the other racers, its diff,
 * and Keep winner. Keeping applies the winner's branch to the run's checkout
 * (or opens a pull request from the repo session's branch); only then are the
 * other racers' branches deleted. Nothing happens without the owner.
 */
@Composable
internal fun RaceSection(detail: WorkflowRunDetail, vm: RunViewModel) {
    val race = remember(detail.result) { WorkflowLimits.raceOf(detail.result) } ?: return
    val c = Conclave.colors
    val hub = LocalAppContainer.current.hub
    val sessions by hub.sessions.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var diff by remember { mutableStateOf<String?>(null) }
    var confirm by remember { mutableStateOf<String?>(null) }
    val run = detail.run
    fun callOf(seq: Int?) = seq?.let { s -> detail.calls.firstOrNull { it.seq == s } }
    val win = race.arms.firstOrNull { it.seq != null && it.seq == race.winner }
    val winCall = callOf(race.winner)
    val state = winCall?.worktree?.state
    val others = race.arms.filter { it !== win }
    val open = others.count { callOf(it.seq)?.worktree?.state == WorktreeState.KEPT }
    val repo = sessions.firstOrNull { it.id == run.sessionId }?.repo
    Column {
        SectionHeader("Winner")
        if (win == null) {
            Text("No racer passed the check, so there is nothing to keep. Each change is still on its branch below.", style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
        } else {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(win.arm, style = ConclaveType.title, color = c.fg)
                Text(WorkflowLimits.winnerLine(win, winCall?.worktree?.branch), style = ConclaveType.meta, color = c.fg3)
                race.reasons.forEach { Text(it, style = ConclaveType.body, color = c.fg2) }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    when {
                        state == WorktreeState.KEPT -> {
                            TextButton(onClick = { scope.launch { diff = vm.diff(win.seq ?: return@launch) } }) { Text("Diff") }
                            if (repo != null) OutlinedButton(onClick = { confirm = "pr" }) { Text("Open pull request") }
                            Button(onClick = { confirm = "apply" }, colors = solidButtonColors()) { Text("Keep winner") }
                        }
                        // applied, but the pull request did not open: try it again; the merge is not redone
                        state == WorktreeState.MERGED && open > 0 && repo != null -> OutlinedButton(onClick = { vm.keep("pr", win.arm) }) { Text("Open pull request") }
                        else -> StateWordText(if (state == WorktreeState.MERGED) "applied" else state?.let { WorkflowLimits.stateWord(it) } ?: "gone", StateTone.DIM)
                    }
                }
            }
        }
        others.forEach { a ->
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)) {
                Text(a.arm, style = ConclaveType.body, color = c.fg2, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Text(WorkflowLimits.armWord(a), style = ConclaveType.meta, color = c.fg3)
            }
        }
    }
    diff?.let { d -> DiffSheet(winCall?.worktree?.branch ?: "Diff", d) { diff = null } }
    val how = confirm
    if (how != null && win != null) {
        ConfirmDialog(
            title = WorkflowLimits.keepTitle(how, win.arm, Paths.folderName(run.cwd)),
            text = WorkflowLimits.keepBody(how, repo?.branch, open),
            confirmLabel = if (how == "pr") "Open pull request" else "Keep winner",
            onConfirm = {
                confirm = null
                vm.keep(how, win.arm)
            },
            onDismiss = { confirm = null },
        )
    }
}

/**
 * Branches a run kept (web Worktrees.tsx): branch, files changed, and the
 * owner's Diff, Merge, Cherry-pick and Discard, each with a confirm.
 */
@Composable
internal fun BranchesSection(detail: WorkflowRunDetail, vm: RunViewModel) {
    val kept = detail.calls.filter { it.worktree != null && it.worktree?.state != WorktreeState.REMOVED }
    if (kept.isEmpty()) return
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var diff by remember { mutableStateOf<Pair<String, String>?>(null) }
    var confirm by remember { mutableStateOf<Pair<WorkflowCall, String>?>(null) }
    Column {
        SectionHeader("Branches", trailing = { Text(kept.size.toString(), style = ConclaveType.metaNum, color = c.fg3) })
        kept.forEach { call ->
            val wt = call.worktree ?: return@forEach
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                Text(wt.branch, style = CodeStyle, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(WorkflowLimits.branchLine(WorkflowWords.callLabel(call), wt.files, wt.commit), style = ConclaveType.meta, color = c.fg3)
                if (wt.state == WorktreeState.KEPT) {
                    FlowRow {
                        TextButton(onClick = { scope.launch { vm.diff(call.seq)?.let { diff = wt.branch to it } } }) { Text("Diff") }
                        TextButton(onClick = { confirm = call to "merge" }) { Text("Merge") }
                        TextButton(onClick = { confirm = call to "cherry-pick" }) { Text("Cherry-pick") }
                        TextButton(onClick = { confirm = call to "discard" }) { Text("Discard", color = c.fault) }
                    }
                } else {
                    StateWordText(WorkflowLimits.stateWord(wt.state), StateTone.DIM)
                }
            }
        }
    }
    diff?.let { (branch, d) -> DiffSheet(branch, d) { diff = null } }
    confirm?.let { (call, action) ->
        val (title, body, label) = WorkflowLimits.branchConfirm(action, call.worktree?.branch.orEmpty())
        ConfirmDialog(
            title = title,
            text = body,
            confirmLabel = label,
            destructive = action == "discard",
            onConfirm = {
                confirm = null
                vm.branch(call, action)
            },
            onDismiss = { confirm = null },
        )
    }
}

@Composable
private fun DiffSheet(title: String, diff: String, onDismiss: () -> Unit) {
    val c = Conclave.colors
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.bgRaise) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(title, style = ConclaveType.title, color = c.fg)
            if (diff.isBlank()) {
                Text("The branch has no changes against where it started.", style = ConclaveType.body, color = c.fg3)
            } else {
                DiffView(remember(diff) { Diffs.parse(diff) })
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}
