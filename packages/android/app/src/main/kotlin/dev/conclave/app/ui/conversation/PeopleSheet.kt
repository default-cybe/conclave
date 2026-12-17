@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package dev.conclave.app.ui.conversation

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.contacts
import dev.conclave.client.inviteChatParticipant
import dev.conclave.client.logic.ChatPeople
import dev.conclave.client.model.ChatParticipant
import dev.conclave.client.model.Contact
import dev.conclave.client.removeChatParticipant
import dev.conclave.client.updateChatParticipant
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * People in a shared chat (web features/chat/shared.tsx PeopleSheet, iOS
 * Chat/PeopleViews.swift): who is in it or invited; the owner invites someone
 * (viewer or participant, joined-only history by default), changes access or
 * history, cancels an invite or removes someone. The hub checks every change.
 * [onPeople]: the rows after each load, so the chat's composer follows (Just talk).
 */
@Composable
fun PeopleSheet(chatId: String, onDismiss: () -> Unit, onPeople: (List<ChatParticipant>) -> Unit = {}) {
    val hub = LocalAppContainer.current.hub
    val me by hub.me.collectAsStateWithLifecycle()
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var rows by remember { mutableStateOf<List<ChatParticipant>?>(null) }
    var contacts by remember { mutableStateOf<List<Contact>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var access by remember { mutableStateOf("participant") }
    var history by remember { mutableStateOf("joined") }

    fun run(block: suspend () -> Unit) {
        busy = true
        scope.launch {
            try {
                block()
                rows = hub.api { it.chatParticipants(chatId) }.also(onPeople)
                error = null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = errorText(e)
            } finally {
                busy = false
            }
        }
    }
    LaunchedEffect(chatId) {
        run { contacts = runCatching { hub.api { it.contacts() } }.getOrDefault(emptyList()) }
    }
    val all = rows.orEmpty()
    val owner = ChatPeople.ownerView(all, me?.id)

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.bgRaise) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("People", style = ConclaveType.title, color = c.fg)
            error?.let { Text(it, style = ConclaveType.meta, color = c.fault) }
            if (rows == null && error == null) Text("Loading.", style = ConclaveType.meta, color = c.fg3)
            val shown = ChatPeople.shown(all)
            if (rows != null && shown.isEmpty()) Text("Only you are in this chat.", style = ConclaveType.meta, color = c.fg3)
            shown.forEach { r ->
                Column(Modifier.fillMaxWidth()) {
                    Text(r.name.ifBlank { r.accountId }, style = ConclaveType.body, color = c.fg)
                    Text(ChatPeople.line(r), style = ConclaveType.meta, color = c.fg3)
                    if (owner) {
                        FlowRow {
                            val other = if (r.access == "viewer") "participant" else "viewer"
                            TextButton(enabled = !busy, onClick = { run { hub.api { it.updateChatParticipant(chatId, r.accountId, access = other) } } }) { Text("Make ${ChatPeople.role(other).lowercase()}") }
                            val h = if (r.history == "all") "joined" else "all"
                            TextButton(enabled = !busy, onClick = { run { hub.api { it.updateChatParticipant(chatId, r.accountId, history = h) } } }) {
                                Text(if (h == "all") "Show earlier messages" else "Hide earlier messages")
                            }
                            TextButton(enabled = !busy, onClick = { run { hub.api { it.removeChatParticipant(chatId, r.accountId) } } }) {
                                Text(if (r.state == "invited") "Cancel invite" else "Remove", color = c.fault)
                            }
                        }
                    }
                }
            }
            val free = ChatPeople.invitable(contacts, shown)
            if (owner && free.isNotEmpty()) {
                Text("Invite", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 8.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = access == "participant", onClick = { access = "participant" }, label = { Text("Participant") })
                    FilterChip(selected = access == "viewer", onClick = { access = "viewer" }, label = { Text("Viewer") })
                    FilterChip(selected = history == "all", onClick = { history = if (history == "all") "joined" else "all" }, label = { Text("Earlier messages too") })
                }
                free.forEach { ct ->
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text(ct.name, style = ConclaveType.body, color = c.fg, modifier = Modifier.weight(1f))
                        // each invite asks again: earlier messages go back to off once one went out
                        TextButton(enabled = !busy, onClick = { run { hub.api { it.inviteChatParticipant(chatId, ct.party, access, history) }; history = "joined" } }) { Text("Invite") }
                    }
                }
            }
        }
    }
}
