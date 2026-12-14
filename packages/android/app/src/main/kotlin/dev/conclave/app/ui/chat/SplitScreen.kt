package dev.conclave.app.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.LocalViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.SectionHeader
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.ColumnStores
import dev.conclave.client.logic.Panel
import dev.conclave.client.logic.Split

/**
 * Side by side (web SplitPage, iPad SplitPage): two to four sessions as
 * columns on a tablet, each its own transcript, approvals and composer with
 * Remove over it. A phone has no columns: the picked sessions are rows that
 * open each one. The list is the account's (PATCH /api/me splitView).
 */
@Composable
fun SplitScreen(onBack: () -> Unit, onOpen: (String) -> Unit) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    val me by hub.me.collectAsStateWithLifecycle()
    val sessions by hub.sessions.collectAsStateWithLifecycle()
    val ids = remember(me, sessions) { Split.shown(me?.preferences?.splitView, sessions) }
    val byId = remember(sessions) { sessions.associateBy { it.id } }
    // each column's models live while it shows: a removed one stops taking events and marking replies seen
    val stores: SplitStores = viewModel(key = "split-columns") { SplitStores() }
    SideEffect { stores.columns.keep(ids) }
    Box(Modifier.fillMaxSize()) {
        // the window's width, as AppRoot's for the side panel: a 1024dp tablet gets columns next to the panel
        val columns = Split.columns(LocalConfiguration.current.screenWidthDp)
        Scaffold(topBar = {
            TopBar("Side by side", onBack = onBack, actions = {
                if (columns) Text("${ids.size} of ${Split.MAX}", style = ConclaveType.metaNum, color = c.fg3, modifier = Modifier.padding(end = 8.dp))
                AddSession(ids)
            })
        }) { padding ->
            if (!columns) {
                Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState())) {
                    Text("The sessions you watch side by side on an iPad or a computer.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
                    if (ids.isEmpty()) {
                        Text("On an iPad or a computer, pick sessions to watch side by side. They show here too.", style = ConclaveType.body, color = c.fg3, modifier = Modifier.padding(16.dp))
                    } else {
                        SectionHeader("Sessions")
                        ids.forEach { id ->
                            val s = byId[id]
                            Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable { onOpen(id) }.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text(s?.let(Panel::title) ?: id, style = ConclaveType.rowTitle, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    s?.agent?.let { Text(it, style = ConclaveType.meta, color = c.fg3) }
                                }
                            }
                        }
                    }
                }
            } else if (ids.isEmpty()) {
                Text("Pick two to four sessions to watch and steer side by side. Each column keeps its own composer and approvals.", style = ConclaveType.body, color = c.fg3, modifier = Modifier.padding(padding).padding(32.dp))
            } else {
                Row(Modifier.padding(padding).fillMaxSize()) {
                    ids.forEachIndexed { i, id ->
                        if (i > 0) Box(Modifier.width(1.dp).fillMaxHeight().background(c.rule))
                        key(id) {
                            Column(Modifier.weight(1f).fillMaxHeight()) {
                                Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), horizontalArrangement = androidx.compose.foundation.layout.Arrangement.End) {
                                    TextButton(onClick = { hub.saveSplit(Split.remove(ids, id)) }) { Text("Remove") }
                                }
                                Box(Modifier.weight(1f)) {
                                    val owner = remember(stores, id) { object : ViewModelStoreOwner { override val viewModelStore = stores.columns.of(id) } }
                                    CompositionLocalProvider(LocalViewModelStoreOwner provides owner) {
                                        ChatScreen(sessionId = id, onBack = { hub.saveSplit(Split.remove(ids, id)) }, onOpenChat = onOpen)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** One ViewModelStore per column, kept across rotation, cleared when the column goes or the page closes. */
class SplitStores : ViewModel() {
    val columns = ColumnStores(make = ::ViewModelStore, clear = ViewModelStore::clear)

    override fun onCleared() = columns.clearAll()
}

/** Add session: the recent sessions not on screen yet; when full the leftmost column makes room. */
@Composable
private fun AddSession(ids: List<String>) {
    val hub = LocalAppContainer.current.hub
    val sessions by hub.sessions.collectAsStateWithLifecycle()
    val picks = remember(sessions, ids) { Split.picks(sessions, ids) }
    var open by remember { mutableStateOf(false) }
    Box {
        // a quiet top-bar action as Devices' Pair, so the title keeps its room on a phone
        TextButton(onClick = { open = true }, enabled = picks.isNotEmpty()) { Text("Add session", color = Conclave.colors.fg2) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            if (ids.size >= Split.MAX) Text("The leftmost column makes room.", style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
            picks.forEach { s ->
                DropdownMenuItem(text = { Text(Panel.title(s), maxLines = 1, overflow = TextOverflow.Ellipsis) }, onClick = {
                    open = false
                    hub.saveSplit(Split.add(ids, s.id))
                })
            }
        }
    }
}
