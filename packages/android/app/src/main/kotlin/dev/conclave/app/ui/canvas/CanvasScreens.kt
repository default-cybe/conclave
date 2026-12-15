@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.canvas

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.AccountTree
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.data.CodeDefaults
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.conversation.CodeWhereSheet
import dev.conclave.app.ui.common.EmptyState
import dev.conclave.app.ui.common.ErrorBanner
import dev.conclave.app.ui.common.HubViewModel
import dev.conclave.app.ui.common.LoadingBox
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.MessagesEffect
import dev.conclave.app.ui.common.OfflineBanner
import dev.conclave.app.ui.common.SectionHeader
import dev.conclave.app.ui.common.StateWordText
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.rememberNow
import dev.conclave.app.ui.common.toneColor
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.app.ui.workflows.LaunchDialog
import dev.conclave.client.cancelCanvasRun
import dev.conclave.client.canvasQueue
import dev.conclave.client.deleteWorkflowPreset
import dev.conclave.client.flowGraph
import dev.conclave.client.flowRun
import dev.conclave.client.flows
import dev.conclave.client.newCanvasProgram
import dev.conclave.client.logic.BlockState
import dev.conclave.client.logic.Canvas
import dev.conclave.client.logic.CanvasBlock
import dev.conclave.client.logic.CanvasFile
import dev.conclave.client.logic.CanvasGroup
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.Paths
import dev.conclave.client.logic.StateTone
import dev.conclave.client.logic.WorkflowWords
import dev.conclave.client.model.CanvasQueuedRun
import dev.conclave.client.model.FlowRunStatus
import dev.conclave.client.model.FlowRunView
import dev.conclave.client.model.StartWorkflowInput
import dev.conclave.client.model.WorkflowGraph
import dev.conclave.client.model.WorkflowPreset
import dev.conclave.client.model.WorkflowRunDetail
import dev.conclave.client.model.WorkflowSummary
import dev.conclave.client.queueFlowRun
import dev.conclave.client.queueWorkflowRun
import dev.conclave.client.runFlow
import dev.conclave.client.saveWorkflowPreset
import dev.conclave.client.startWorkflow
import dev.conclave.client.stopFlow
import dev.conclave.client.stopWorkflow
import dev.conclave.client.workflow
import dev.conclave.client.workflowGraph
import dev.conclave.client.workflowPresets
import dev.conclave.client.workflowRun
import dev.conclave.client.workflowRunGraph
import dev.conclave.client.workflowRuns
import dev.conclave.client.workflows
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement

/** How often a live run is read again (the web polls a program at 700 ms; the phone at 2 s). */
private const val POLL_MS = 2_000L

// ---------------------------------------------------------------------------
// The files: programs by folder, then your workflows, library workflows, recent runs
// ---------------------------------------------------------------------------

class CanvasListViewModel(hub: HubRepository) : HubViewModel(hub) {
    val groups = MutableStateFlow<List<CanvasGroup>?>(null)
    val error = MutableStateFlow<String?>(null)
    val refreshing = MutableStateFlow(false)

    /** New was refused with no folder (a member's 400): Code's folder sheet asks for a device and folder. */
    val askFolder = MutableStateFlow(false)
    val creating = MutableStateFlow(false)

    init {
        load()
    }

    /**
     * Canvas's New (POST /api/canvas/programs): the owner's blank program goes to their Canvas
     * folder on the hub; a member names a device and folder of their own, then [onMade] opens it.
     */
    fun newProgram(device: String? = null, cwd: String? = null, onMade: (CanvasFile.Program) -> Unit) {
        if (creating.value) return
        creating.value = true
        viewModelScope.launch {
            try {
                val made = hub.api { it.newCanvasProgram(device, cwd) }
                askFolder.value = false
                load()
                onMade(Canvas.newFile(made))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (device == null && Canvas.asksFolder(e)) askFolder.value = true else say(errorText(e))
            } finally {
                creating.value = false
            }
        }
    }

    fun load() {
        viewModelScope.launch {
            refreshing.value = true
            try {
                val folders = Canvas.folderSessions(hub.sessions.value)
                // a folder on a device that is offline answers an error: it lists nothing, the rest still do
                val programs = folders.map { s ->
                    async { runCatching { hub.api { it.flows(s.id) } }.getOrDefault(emptyList()).map { CanvasFile.Program(it.name, s.device, s.cwd, s.id) } }
                }
                // caught inside, so a failed list is this screen's error and does not cancel the scope
                val library = async { runCatching { hub.api { it.workflows() } } }
                val runs = async { runCatching { hub.api { it.workflowRuns(limit = 8) } }.getOrDefault(emptyList()) }
                val files = programs.awaitAll().flatten() + Canvas.workflowFiles(library.await().getOrThrow(), runs.await())
                val devices = hub.devices.value.associateBy { it.id }
                groups.value = Canvas.groups(files) { f -> "${Paths.folderName(f.cwd).ifBlank { f.cwd }}, ${devices[f.device]?.name?.ifBlank { null } ?: f.device}" }
                error.value = null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error.value = errorText(e)
            } finally {
                refreshing.value = false
            }
        }
    }
}

/** Canvas's start: every file, grouped as the web's sidebar. A row opens its canvas. */
@Composable
fun CanvasListScreen(onOpen: (CanvasFile) -> Unit) {
    val hub = LocalAppContainer.current.hub
    val vm: CanvasListViewModel = viewModel(key = "canvas-list") { CanvasListViewModel(hub) }
    val groups by vm.groups.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val refreshing by vm.refreshing.collectAsStateWithLifecycle()
    val askFolder by vm.askFolder.collectAsStateWithLifecycle()
    val creating by vm.creating.collectAsStateWithLifecycle()
    val toasts = rememberToasts()
    MessagesEffect(vm.messages, toasts)
    var where by remember { mutableStateOf(CodeDefaults()) }
    val c = Conclave.colors
    Scaffold(
        topBar = {
            TopBar("Canvas", actions = { TextButton(onClick = { vm.newProgram(onMade = onOpen) }, enabled = !creating) { Text("New") } })
        },
        snackbarHost = { ToastHost(toasts) },
    ) { padding ->
        PullToRefreshBox(isRefreshing = refreshing && groups != null, onRefresh = { vm.load() }, modifier = Modifier.padding(padding).fillMaxSize()) {
            val list = groups
            when {
                list == null && error != null -> Column { ErrorBanner(error.orEmpty(), onRetry = { vm.load() }) }
                list == null -> LoadingBox()
                list.isEmpty() -> LazyColumn(Modifier.fillMaxSize()) {
                    item {
                        EmptyState(
                            Icons.Outlined.AccountTree,
                            "No programs or workflows yet",
                            "New makes a blank program. Add its blocks on the web, or ask the agent in a Code session for one.",
                        )
                    }
                }
                else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
                    for (g in list) {
                        item(key = "h:${g.label}") { SectionHeader(g.label) }
                        items(g.files, key = { f -> "${g.label}:${Canvas.webPath(f)}" }) { f ->
                            Row(
                                Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable { onOpen(f) }.padding(horizontal = 16.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    f.title,
                                    modifier = Modifier.weight(1f),
                                    style = if (f is CanvasFile.Program) CodeStyle else ConclaveType.rowTitle,
                                    color = c.fg,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                if (f is CanvasFile.Workflow && f.live) StateWordText("running", StateTone.SIGNAL)
                                else if (f is CanvasFile.Workflow && f.failed) StateWordText("failed", StateTone.FAULT)
                            }
                        }
                    }
                }
            }
        }
    }
    if (askFolder) {
        // Code's own device and folder sheet; the hub refuses its own computer to a member in plain words
        CodeWhereSheet(
            d = where,
            onChange = { where = it },
            onDone = { vm.newProgram(where.device, where.cwd, onOpen) },
            onDismiss = { vm.askFolder.value = false },
            done = if (creating) "Creating" else "Create",
        )
    }
}

