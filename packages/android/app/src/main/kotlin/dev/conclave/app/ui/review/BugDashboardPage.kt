package dev.conclave.app.ui.review

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.ui.common.LoadingBox
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.MessagesEffect
import dev.conclave.app.ui.common.StateWordText
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.BugBoard
import dev.conclave.client.logic.CweNames
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.SecurityProjects
import dev.conclave.client.logic.Start
import dev.conclave.client.model.SecurityBug
import dev.conclave.client.model.SecurityRetest

private val PAD = Modifier.padding(horizontal = 16.dp)

/** The Bug dashboard (web BugDashboard.tsx): every bug you found and where its report stands. Read only: a change is asked for in a chat. */
@Composable
fun BugDashboardPage(onBack: () -> Unit) {
    val c = Conclave.colors
    val hub = LocalAppContainer.current.hub
    val me by hub.me.collectAsState()
    val vm: BugsViewModel = viewModel(key = "bugs") { BugsViewModel(hub) }
    val list by vm.list.collectAsState()
    LifecycleResumeEffect(Unit) {
        vm.refresh()
        onPauseOrDispose {}
    }
    val toasts = rememberToasts()
    MessagesEffect(vm.messages, toasts)
    Scaffold(topBar = { TopBar("Bug dashboard", onBack = onBack) }, snackbarHost = { ToastHost(toasts) }, containerColor = c.bg) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            if (!Start.modeOn(me?.preferences, "security")) Notice("Security is off in Settings.", "Turn it on", onAction = vm::turnOn)
            when (list.load) {
                Load.IDLE, Load.LOADING -> LoadingBox()
                Load.UNAVAILABLE -> Quiet("This hub has no Bug dashboard yet. Update the hub to see your bugs here.", Modifier.padding(16.dp))
                Load.ERROR -> Notice("The bugs could not be read: ${list.error}.", "Try again", onAction = vm::refresh)
                Load.READY -> {
                    list.error?.let { Notice("The last read failed, so this may be old: $it.", "Try again", warn = true, onAction = vm::refresh) }
                    if (list.items.isEmpty()) {
                        Quiet("No bugs yet. Tell the Security agent about one, for example: add the acme invoice bug, high, CWE-639, reported today.", Modifier.padding(16.dp))
                    } else {
                        Bugs(list.items)
                    }
                }
            }
        }
    }
}

@Composable
private fun Bugs(bugs: List<SecurityBug>) {
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    var sort by rememberSaveable { mutableStateOf(BugBoard.Sort.STATUS) }
    val filters = BugBoard.filters(bugs)
    // the last bug of the picked status can move on between reads
    val status = picked.takeIf { p -> filters.any { it.status == p } }
    val shown = BugBoard.shown(bugs, status, query, sort)
    LazyColumn(Modifier.fillMaxSize()) {
        item(key = "filters") {
            Quiet(BugBoard.summary(bugs), PAD)
            LinkTabs(status, filters.map { Triple(it.status, it.label, it.count) }, { picked = it })
            OutlinedTextField(query, { query = it }, placeholder = { Text("Search bugs") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp))
            ChoiceMenu("Sort", sort, BugBoard.Sort.entries.map { it to it.label }, { sort = it }, Modifier.padding(horizontal = 4.dp))
            if (shown.isEmpty()) Quiet("No bugs match.", Modifier.padding(16.dp))
        }
        items(shown, key = { "b:" + it.id }) { BugRow(it) }
        item(key = "end") { Box(Modifier.heightIn(min = 32.dp)) }
    }
}

/** One bug, here and in a project's Bugs tab. A tap opens the rest under it. A bug's text can quote a hostile target: always plain text. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BugRow(bug: SecurityBug, retests: List<SecurityRetest> = emptyList()) {
    val c = Conclave.colors
    val uri = LocalUriHandler.current
    var open by rememberSaveable(bug.id) { mutableStateOf(false) }
    val (severity, severityTone) = BugBoard.severity(bug.severity)
    val (status, statusTone) = BugBoard.status(bug.status)
    val weakness = CweNames.of(bug.cwe)
    val link = BugBoard.link(bug)
    val reference = BugBoard.reference(bug)
    val more = retests.isNotEmpty() || weakness != null || link != null || listOf(bug.note, bug.reward, bug.reportedAt).any { it.isNotEmpty() }
    val toggle = if (!more) Modifier else Modifier
        .clickable(onClickLabel = if (open) "Hide details" else "Show details", role = Role.Button) { open = !open }
        .semantics { stateDescription = if (open) "Expanded" else "Collapsed" }
    Column(Modifier.fillMaxWidth()) {
        Row(toggle.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(bug.title, style = ConclaveType.rowTitle, color = c.fg)
                val place = listOf(bug.target, bug.vendor).filter { it.isNotEmpty() }.joinToString(", ")
                if (place.isNotEmpty()) Quiet(place)
                retests.firstOrNull()?.let { Quiet("Retested ${Format.relative(it.at)}: ${SecurityProjects.retestWord(it.result).first}") }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        StateWordText(severity, severityTone)
                        BugBoard.cvss(bug)?.let { Text(it, style = ConclaveType.metaNum, color = c.fg3) }
                    }
                    StateWordText(status, statusTone)
                    if (bug.cwe.isNotEmpty()) Text(bug.cwe, style = ConclaveType.meta, color = c.fg2)
                }
                if (reference.isNotEmpty()) Text(reference, style = ConclaveType.code, color = c.fg3)
            }
            if (more) Icon(if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, contentDescription = null, tint = c.fg3, modifier = Modifier.size(20.dp))
        }
        if (more && open) {
            Column(PAD.padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (bug.note.isNotEmpty()) Text(bug.note, style = ConclaveType.body, color = c.fg2)
                listOf("Weakness" to weakness.orEmpty(), "Reported" to bug.reportedAt, "Reward" to bug.reward).forEach { (label, value) ->
                    if (value.isNotEmpty()) Text("$label: $value", style = ConclaveType.meta, color = c.fg2)
                }
            }
            if (link != null) TextButton(onClick = { runCatching { uri.openUri(link) } }, modifier = Modifier.padding(horizontal = 4.dp)) { Text("Open $reference") }
            if (retests.isNotEmpty()) {
                Quiet("Retests", PAD)
                Retests(retests)
            }
        }
        HorizontalDivider(PAD, thickness = 1.dp, color = c.rule)
    }
}
