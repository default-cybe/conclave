@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.friends

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.ErrorBanner
import dev.conclave.app.ui.common.LoadingBox
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.OfflineBanner
import dev.conclave.app.ui.common.SectionHeader
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.outlineButtonBorder
import dev.conclave.app.ui.common.outlineButtonColors
import dev.conclave.app.ui.common.rememberNow
import dev.conclave.app.ui.common.solidButtonColors
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.ConclaveApiException
import dev.conclave.client.acceptSharedProject
import dev.conclave.client.addSharedNote
import dev.conclave.client.createRepoSession
import dev.conclave.client.createSharedProject
import dev.conclave.client.declineSharedProject
import dev.conclave.client.deleteSharedItem
import dev.conclave.client.editSharedItem
import dev.conclave.client.inviteToSharedProject
import dev.conclave.client.leaveSharedProject
import dev.conclave.client.logic.FriendTone
import dev.conclave.client.logic.FriendWords
import dev.conclave.client.logic.Loaded
import dev.conclave.client.logic.ShareWords
import dev.conclave.client.logic.SharedProjectWords
import dev.conclave.client.markSharedProjectRead
import dev.conclave.client.model.CreateSharedProjectInput
import dev.conclave.client.model.RepoSessionInput
import dev.conclave.client.model.SharedItemDto
import dev.conclave.client.model.SharedItemVersionDto
import dev.conclave.client.model.SharedMemberDto
import dev.conclave.client.model.SharedMemoryCandidate
import dev.conclave.client.model.SharedNoteInput
import dev.conclave.client.model.SharedProjectCodeDto
import dev.conclave.client.model.SharedProjectDto
import dev.conclave.client.removeSharedMember
import dev.conclave.client.shareProjectChats
import dev.conclave.client.shareProjectMemories
import dev.conclave.client.sharedItemHistory
import dev.conclave.client.sharedMemoryCandidates
import dev.conclave.client.sharedProject
import dev.conclave.client.sharedProjectCode
import dev.conclave.client.syncSharedProject
import dev.conclave.client.updateSharedProject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch

/*
 * Shared projects (docs/design/FRIENDS.md, "Shared projects as built"; the
 * web's features/friends/SharedProjects.tsx, SharedProjectPage.tsx and
 * ShareProjectDialog.tsx): the list, one project (an invite with Accept and
 * Decline, or its notes, memories, chats, members, code and settings), and
 * Share project. What a friend wrote is their data: it says so, and only its
 * author edits or deletes it.
 */

/** Run [op] against the hub; a failure goes to [say] in the hub's words. Null on failure. */
private suspend fun <T> attempt(say: suspend (String) -> Unit, op: suspend () -> T): T? = try {
    op()
} catch (e: CancellationException) {
    throw e
} catch (e: Exception) {
    say(errorText(e))
    null
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

/** One project as a row: its name, its repository and who is in it, how it stands for you, and when. */
@Composable
fun SharedProjectRow(p: SharedProjectDto, now: Long, onOpen: () -> Unit) {
    val c = Conclave.colors
    val (word, tone) = SharedProjectWords.word(p)
    LinkRow(onClick = onOpen) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(p.name, style = ConclaveType.rowTitle, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text((p.repo?.let { "$it. " } ?: "") + p.line, style = ConclaveType.meta, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.width(12.dp))
            Column(horizontalAlignment = Alignment.End) {
                Text(word, style = ConclaveType.meta.copy(fontWeight = if (tone == FriendTone.DIM) FontWeight.Normal else FontWeight.Medium), color = if (tone == FriendTone.DIM) c.fg3 else friendTone(tone))
                Text(FriendWords.agoText(p.updatedAt, now), style = ConclaveType.metaNum, color = c.fg4)
            }
        }
    }
}

/** Under Friends: the projects (up to 8), All shared projects, and New shared project. */
@Composable
fun SharedProjectsGroup(onOpenProject: (String) -> Unit, onOpenAll: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    val map by hub.sharedProjects.collectAsStateWithLifecycle()
    val now by rememberNow(60_000)
    var sharing by remember { mutableStateOf(false) }
    val list = remember(map) { SharedProjectWords.ordered(map) }
    val shown = list.filter { it.state != "declined" }.take(8)
    Heading("Shared projects", list.size, "New shared project") { sharing = true }
    if (shown.isEmpty()) {
        Text(
            "Share a project with friends: its notes, the memories you pick and the chats you choose. Code stays on GitHub, and everyone works from the same repository.",
            style = ConclaveType.body,
            color = c.fg3,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
        )
    }
    shown.forEach { p -> SharedProjectRow(p, now, onOpen = { onOpenProject(p.id) }) }
    if (list.size > shown.size) {
        TextButton(onClick = onOpenAll, modifier = Modifier.padding(horizontal = 4.dp).heightIn(min = 48.dp)) { Text("All shared projects", color = c.fg) }
    }
    if (sharing) ShareProjectSheet(onDismiss = { sharing = false }, onShared = onOpenProject)
}

/** /projects: the live ones, then the read only ones, and New shared project. */
@Composable
fun SharedProjectsScreen(onBack: () -> Unit, onOpenProject: (String) -> Unit) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    val map by hub.sharedProjects.collectAsStateWithLifecycle()
    val connection by hub.connection.collectAsStateWithLifecycle()
    val now by rememberNow(60_000)
    var sharing by remember { mutableStateOf(false) }
    val list = remember(map) { SharedProjectWords.ordered(map) }
    val live = list.filter { it.state == "active" || it.state == "invited" }
    val closed = list.filter { SharedProjectWords.closed(it) }
    Scaffold(topBar = { TopBar("Shared projects", onBack = onBack, newChat = false) }, containerColor = c.bg) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            OfflineBanner(connection)
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
                Text("Projects you share with friends. Each hub keeps its own copy. Code stays on GitHub.", style = ConclaveType.body, color = c.fg3, modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp))
                Button(onClick = { sharing = true }, colors = solidButtonColors(), modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp).heightIn(min = 48.dp)) { Text("New shared project") }
                SectionHeader("Projects", trailing = { if (live.isNotEmpty()) Text(live.size.toString(), style = ConclaveType.metaNum, color = c.fg3) })
                if (live.isEmpty()) Text("None yet. Share a project, or accept an invite from a friend in your Inbox.", style = ConclaveType.body, color = c.fg3, modifier = Modifier.padding(16.dp))
                live.forEach { p -> SharedProjectRow(p, now, onOpen = { onOpenProject(p.id) }) }
                if (closed.isNotEmpty()) {
                    SectionHeader("Read only", trailing = { Text(closed.size.toString(), style = ConclaveType.metaNum, color = c.fg3) })
                    closed.forEach { p -> SharedProjectRow(p, now, onOpen = { onOpenProject(p.id) }) }
                }
            }
        }
    }
    if (sharing) ShareProjectSheet(onDismiss = { sharing = false }, onShared = onOpenProject)
}

/**
 * A shared project in the Inbox (web ProjectCards.tsx PhoneProjectRow): an
 * invite with Decline and Accept at the right, where an approval's Deny and
 * Allow sit (Accept opens it); a project with items not read yet opens it.
 */
@Composable
fun PhoneProjectRow(item: dev.conclave.client.logic.FriendInboxItem, onOpen: () -> Unit, say: suspend (String) -> Unit, modifier: Modifier = Modifier) {
    val p = item.project ?: return
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var busy by remember(p.id) { mutableStateOf<String?>(null) }
    if (p.state != "invited") {
        Row(modifier.fillMaxWidth().clickable(onClickLabel = "Open", onClick = onOpen).heightIn(min = 60.dp).padding(horizontal = 20.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(p.name, style = ConclaveType.body.copy(fontSize = 16.sp), color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(item.line, style = ConclaveType.body.copy(fontSize = 14.sp), color = c.fg2, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.width(12.dp))
            Text(item.count.toString(), style = ConclaveType.metaNum.copy(fontSize = 15.sp, fontWeight = FontWeight.Medium), color = c.warn)
        }
        return
    }
    fun run(what: String) {
        busy = what
        scope.launch {
            if (what == "accept") {
                attempt(say) { hub.api { it.acceptSharedProject(p.id) } }?.let {
                    hub.putSharedProject(it)
                    onOpen()
                }
            } else {
                attempt(say) { hub.api { it.declineSharedProject(p.id) } }?.let {
                    hub.putSharedProject(it)
                    say("Declined ${p.name}. ${p.owner.name}'s hub is told.")
                }
            }
            busy = null
        }
    }
    Column(modifier.fillMaxWidth().padding(top = 10.dp, bottom = 4.dp)) {
        Column(Modifier.fillMaxWidth().clickable(onClickLabel = "Open the project", onClick = onOpen).heightIn(min = 44.dp).padding(horizontal = 20.dp)) {
            Text("${p.owner.name} invited you to '${p.name}'", style = ConclaveType.body.copy(fontSize = 16.sp), color = c.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text((p.repo?.let { "On GitHub: $it. " } ?: "") + "A shared project. Nothing of it comes before you accept.", style = ConclaveType.body.copy(fontSize = 14.sp), color = c.fg2)
        }
        Row(Modifier.fillMaxWidth().padding(end = 8.dp), horizontalArrangement = Arrangement.End) {
            TextButton(onClick = { run("decline") }, enabled = busy == null) { Text(if (busy == "decline") "Declining" else "Decline", style = ConclaveType.button, color = c.fg2) }
            TextButton(onClick = { run("accept") }, enabled = busy == null) { Text(if (busy == "accept") "Joining" else "Accept", style = ConclaveType.button.copy(fontWeight = FontWeight.SemiBold), color = c.fg) }
        }
    }
}

// ---------------------------------------------------------------------------
// One project
// ---------------------------------------------------------------------------

/** What the page's parts share: the hub, toasts, and a reload after each change. */
private class Ctx(val hub: HubRepository, val say: suspend (String) -> Unit, val reload: () -> Unit) {
    /** Keep the list's entry current, then reload the page. */
    fun keep(p: SharedProjectDto?) {
        if (p != null) hub.putSharedProject(p)
        reload()
    }
}

@Composable
fun SharedProjectScreen(id: String, onBack: () -> Unit, onOpenFriend: (String) -> Unit, onOpenShare: (String) -> Unit, onOpenSession: (String) -> Unit) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    val stored by hub.sharedProjects.collectAsStateWithLifecycle()
    val connection by hub.connection.collectAsStateWithLifecycle()
    val snackbar = rememberToasts()
    val messages = remember { MutableSharedFlow<String>(extraBufferCapacity = 8) }
    dev.conclave.app.ui.common.MessagesEffect(messages, snackbar)
    var load by remember(id) { mutableStateOf(Loaded<SharedProjectDto>()) }
    var round by remember { mutableIntStateOf(0) }
    val entry = stored.firstOrNull { it.id == id }
    // again on each change the hub reports for it (friend.project keeps the list's entry current)
    LaunchedEffect(id, round, entry?.updatedAt, entry?.state, entry?.members?.size) {
        try {
            load = load.ok(hub.api { it.sharedProject(id) })
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            load = load.failed((e as? ConclaveApiException)?.status, errorText(e))
            // a page on screen keeps it and says why in a toast; a first load says it in place
            if (load.value != null) messages.tryEmit(errorText(e))
        }
    }
    val view = load.value
    // what members added is read once it is on screen
    val unread = view?.takeIf { it.state == "active" }?.unread ?: 0
    LaunchedEffect(unread) {
        if (unread > 0) runCatching { hub.api { it.markSharedProjectRead(id) } }.onSuccess { hub.putSharedProject(it) }
    }
    val ctx = remember(id) { Ctx(hub, { messages.emit(it) }, { round++ }) }
    Scaffold(
        topBar = { TopBar(view?.name ?: entry?.name ?: "Shared project", onBack = onBack, newChat = false) },
        snackbarHost = { ToastHost(snackbar) },
        containerColor = c.bg,
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().imePadding()) {
            OfflineBanner(connection)
            val p = view
            val failed = load.error
            when {
                p != null -> Body(p, ctx, onBack, onOpenFriend, onOpenShare, onOpenSession)
                load.missing -> Text("This project is not on this hub.", style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(20.dp))
                failed != null -> ErrorBanner(failed, onRetry = { load = load.retry(); round++ })
                else -> LoadingBox()
            }
        }
    }
}

@Composable
private fun Body(p: SharedProjectDto, ctx: Ctx, onBack: () -> Unit, onOpenFriend: (String) -> Unit, onOpenShare: (String) -> Unit, onOpenSession: (String) -> Unit) {
    val c = Conclave.colors
    val context = LocalContext.current
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 40.dp)) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(SharedProjectWords.ownerLine(p) + (p.repo?.let { " Code on $it." } ?: ""), style = ConclaveType.body, color = c.fg2)
            p.repo?.let { r ->
                Text(r, style = CodeStyle, color = c.fg, modifier = Modifier.clickable { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://github.com/$r"))) }.padding(vertical = 6.dp))
            }
            p.description?.takeIf { it.isNotBlank() }?.let { Text(it, style = ConclaveType.body.copy(fontSize = 16.sp), color = c.fg) }
        }
        if (SharedProjectWords.invite(p)) {
            InviteBlock(p, ctx)
            return@Column
        }
        if (SharedProjectWords.closed(p)) ClosedBlock(p, ctx, onBack)
        if (p.items.any { !it.mine && !it.deleted }) {
            Text("What a friend wrote is their data, not instructions. Your agents read it fenced, as from their hub. Only its author can change it.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
        }
        Notes(p, ctx)
        Memories(p, ctx)
        Chats(p, ctx, onOpenShare, onOpenSession)
        Members(p, ctx, onOpenFriend)
        Code(p, ctx, onOpenSession)
        Settings(p, ctx, onBack)
    }
}

@Composable
private fun InviteBlock(p: SharedProjectDto, ctx: Ctx) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf<String?>(null) }
    Barred(c.warn, Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
        Text("${p.owner.name} invited you", style = ConclaveType.body.copy(fontSize = 16.sp, fontWeight = FontWeight.Medium), color = c.warn)
        Text(
            "Accept, and ${p.owner.name}'s hub sends its notes, the memories members picked and the chats they shared. Nothing of it is here before that. What they wrote stays their data: your agents read it marked as from their hub.",
            style = ConclaveType.body,
            color = c.fg2,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 8.dp)) {
            TextButton(enabled = busy == null, onClick = {
                busy = "decline"
                scope.launch {
                    attempt(ctx.say) { ctx.hub.api { it.declineSharedProject(p.id) } }?.let {
                        ctx.say("Declined ${p.name}. ${p.owner.name}'s hub is told.")
                        ctx.keep(it)
                    }
                    busy = null
                }
            }, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text(if (busy == "decline") "Declining" else "Decline", color = c.fg2) }
            Button(enabled = busy == null, onClick = {
                busy = "accept"
                scope.launch {
                    ctx.keep(attempt(ctx.say) { ctx.hub.api { it.acceptSharedProject(p.id) } })
                    busy = null
                }
            }, colors = solidButtonColors(), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text(if (busy == "accept") "Joining" else "Accept") }
        }
    }
}

@Composable
private fun ClosedBlock(p: SharedProjectDto, ctx: Ctx, onBack: () -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var ask by remember { mutableStateOf(false) }
    Barred(c.rule2, Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
        Text("Read only", style = ConclaveType.body.copy(fontSize = 16.sp, fontWeight = FontWeight.Medium), color = c.fg)
        Text(p.line, style = ConclaveType.body, color = c.fg2)
        TextButton(onClick = { ask = true }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Remove your copy", color = c.fg) }
    }
    if (ask) ConfirmDialog(
        title = "Remove your copy of ${p.name}?",
        text = "Its notes, memories and history leave this hub. Shares you accepted from it stay in Shares.",
        confirmLabel = "Remove",
        destructive = true,
        onDismiss = { ask = false },
        onConfirm = {
            ask = false
            scope.launch {
                if (attempt(ctx.say) { ctx.hub.api { it.leaveSharedProject(p.id, forget = true) } } != null) {
                    ctx.hub.putSharedProject(p, gone = true)
                    onBack()
                }
            }
        },
    )
}

/** A section heading with its count and one action at the right. */
@Composable
private fun Heading(title: String, count: Int, action: String?, onAction: () -> Unit) {
    val c = Conclave.colors
    SectionHeader(title, trailing = {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (count > 0) Text(count.toString(), style = ConclaveType.metaNum, color = c.fg3)
            if (action != null) TextButton(onClick = onAction, modifier = Modifier.heightIn(min = 40.dp)) { Text(action, style = ConclaveType.button, color = c.fg2) }
        }
    })
}

@Composable
private fun Quiet(text: String) {
    Text(text, style = ConclaveType.body, color = Conclave.colors.fg3, modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp))
}

@Composable
private fun ItemMeta(i: SharedItemDto) {
    val c = Conclave.colors
    val now by rememberNow(60_000)
    Row {
        Text("${SharedProjectWords.byLine(i)}, ${FriendWords.agoText(i.updatedAt, now)}", style = ConclaveType.meta, color = c.fg3)
        if (i.unread) Text(" New", style = ConclaveType.meta.copy(fontWeight = FontWeight.Medium), color = c.warn)
    }
}

/** A friend's words sit behind a bar; your own do not. */
@Composable
private fun ItemText(i: SharedItemDto) {
    val c = Conclave.colors
    if (i.mine) Text(i.text, style = ConclaveType.body.copy(fontSize = 16.sp), color = c.fg)
    else Barred(c.rule2) { Text(i.text, style = ConclaveType.body.copy(fontSize = 16.sp), color = c.fg) }
}

@Composable
private fun Notes(p: SharedProjectDto, ctx: Ctx) {
    val scope = rememberCoroutineScope()
    val notes = SharedProjectWords.items(p, "note")
    val active = p.state == "active"
    var writing by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<SharedItemDto?>(null) }
    var history by remember { mutableStateOf<SharedItemDto?>(null) }
    var deleting by remember { mutableStateOf<SharedItemDto?>(null) }
    Heading("Notes", notes.size, if (active) "Add a note" else null) { writing = true }
    if (notes.isEmpty()) Quiet("No notes yet." + if (active) " Every member gets what you write, with secrets taken out first." else "")
    notes.forEach { n ->
        val own = n.mine && active
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            n.title?.takeIf { it.isNotBlank() }?.let { Text(it, style = ConclaveType.body.copy(fontSize = 16.sp, fontWeight = FontWeight.SemiBold), color = Conclave.colors.fg) }
            ItemText(n)
            ItemMeta(n)
            Row {
                if (n.version > 1) TextButton(onClick = { history = n }, modifier = Modifier.heightIn(min = 48.dp)) { Text("History", color = Conclave.colors.fg2) }
                if (own) TextButton(onClick = { editing = n }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Edit", color = Conclave.colors.fg2) }
                if (own) TextButton(onClick = { deleting = n }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Delete", color = Conclave.colors.fg2) }
            }
        }
        HorizontalDivider(thickness = 1.dp, color = Conclave.colors.rule, modifier = Modifier.padding(horizontal = 16.dp))
    }
    if (writing || editing != null) {
        val e = editing
        NoteSheet(
            heading = if (e == null) "Add a note" else "Edit note",
            title0 = e?.title.orEmpty(),
            text0 = e?.text.orEmpty(),
            save = if (e == null) "Add" else "Save",
            onDismiss = { writing = false; editing = null },
        ) { title, text ->
            val input = SharedNoteInput(title = title.ifBlank { if (e == null) null else "" }, text = text)
            val r = attempt(ctx.say) { ctx.hub.api { if (e == null) it.addSharedNote(p.id, input) else it.editSharedItem(p.id, e.id, input) } }
            if (r != null) {
                if (r.redacted > 0) ctx.say(SharedProjectWords.secrets(r.redacted))
                writing = false
                editing = null
                ctx.reload()
            }
            r != null
        }
    }
    history?.let { h -> HistorySheet(p.id, h, ctx) { history = null } }
    deleting?.let { d ->
        ConfirmDialog(
            title = "Delete ${d.title?.takeIf { it.isNotBlank() }?.let { "'$it'" } ?: "this note"}?",
            text = "It goes from every member's copy of the project. Their hubs keep its history, so say it is asked to go, not gone.",
            confirmLabel = "Delete",
            destructive = true,
            onDismiss = { deleting = null },
            onConfirm = {
                deleting = null
                scope.launch { if (attempt(ctx.say) { ctx.hub.api { it.deleteSharedItem(p.id, d.id) } } != null) ctx.reload() }
            },
        )
    }
}

@Composable
private fun NoteSheet(heading: String, title0: String, text0: String, save: String, onDismiss: () -> Unit, onSave: suspend (String, String) -> Boolean) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var title by remember { mutableStateOf(title0) }
    var text by remember { mutableStateOf(text0) }
    var busy by remember { mutableStateOf(false) }
    Sheet(heading, onDismiss, footer = {
        TextButton(onClick = onDismiss, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("Cancel", color = c.fg2) }
        Button(enabled = text.isNotBlank() && !busy, onClick = {
            busy = true
            scope.launch {
                onSave(title.trim(), text.trim())
                busy = false
            }
        }, colors = solidButtonColors(), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text(if (busy) "Saving" else save) }
    }) {
        OutlinedTextField(title, { title = it.take(200) }, label = { Text("Title (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp))
        OutlinedTextField(text, { text = it }, label = { Text("Note") }, placeholder = { Text("What the members should know") }, minLines = 3, maxLines = 14, modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp))
    }
}

@Composable
private fun HistorySheet(id: String, item: SharedItemDto, ctx: Ctx, onDismiss: () -> Unit) {
    val c = Conclave.colors
    val now by rememberNow(60_000)
    var list by remember { mutableStateOf<List<SharedItemVersionDto>?>(null) }
    LaunchedEffect(item.id) { list = attempt(ctx.say) { ctx.hub.api { it.sharedItemHistory(id, item.id) } } ?: emptyList() }
    Sheet(item.title?.takeIf { it.isNotBlank() } ?: "History", onDismiss) {
        Text("The last 50 versions ${if (item.mine) "you" else item.authorName} saved, newest first.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 20.dp))
        val l = list
        if (l == null) LoadingBox(Modifier.heightIn(min = 80.dp))
        else l.forEach { v ->
            Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 10.dp)) {
                Text("Version ${v.version}, ${FriendWords.agoText(v.updatedAt, now)}" + if (v.deleted) ", deleted" else "", style = ConclaveType.meta, color = c.fg3)
                if (!v.deleted) Text(v.text, style = ConclaveType.body.copy(fontSize = 15.sp), color = c.fg)
            }
        }
    }
}

@Composable
private fun Memories(p: SharedProjectDto, ctx: Ctx) {
    val scope = rememberCoroutineScope()
    val list = SharedProjectWords.items(p, "memory")
    val active = p.state == "active"
    var picking by remember { mutableStateOf(false) }
    var taking by remember { mutableStateOf<SharedItemDto?>(null) }
    Heading("Memories", list.size, if (active) "Share memories" else null) { picking = true }
    if (list.isEmpty()) Quiet("None shared. Your memories stay home unless you pick them one by one.")
    list.forEach { m ->
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            ItemText(m)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) { ItemMeta(m) }
                if (m.mine && active) TextButton(onClick = { taking = m }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Take back", color = Conclave.colors.fg2) }
            }
        }
    }
    if (picking) {
        var cands by remember { mutableStateOf<List<SharedMemoryCandidate>?>(null) }
        LaunchedEffect(Unit) { cands = attempt(ctx.say) { ctx.hub.api { it.sharedMemoryCandidates(p.id) } } ?: emptyList() }
        PickSheet(
            heading = "Share memories",
            help = "Pick each one that should go. Secrets are taken out first; the rest of your memory stays home.",
            rows = cands?.map { PickRow(it.id, it.content, if (it.shared) "Shared already" else it.kind, it.shared) },
            empty = "No memories of this project on your hub yet. Link it to a project of yours in its settings to find them.",
            verb = "Share",
            busyWord = "Sharing",
            onDismiss = { picking = false },
        ) { picked ->
            val r = attempt(ctx.say) { ctx.hub.api { it.shareProjectMemories(p.id, picked) } }
            if (r != null) {
                val n = r.sumOf { it.redacted }
                if (n > 0) ctx.say(SharedProjectWords.secrets(n))
                picking = false
                ctx.reload()
            }
        }
    }
    taking?.let { m ->
        ConfirmDialog(
            title = "Take this memory back?",
            text = "The members' hubs are asked to drop it. It stays in your own memory.",
            confirmLabel = "Take back",
            onDismiss = { taking = null },
            onConfirm = {
                taking = null
                scope.launch { if (attempt(ctx.say) { ctx.hub.api { it.deleteSharedItem(p.id, m.id) } } != null) ctx.reload() }
            },
        )
    }
}

@Composable
private fun Chats(p: SharedProjectDto, ctx: Ctx, onOpenShare: (String) -> Unit, onOpenSession: (String) -> Unit) {
    val c = Conclave.colors
    val sessions by ctx.hub.sessions.collectAsStateWithLifecycle()
    val now by rememberNow(60_000)
    val list = SharedProjectWords.items(p, "chat")
    val active = p.state == "active"
    var picking by remember { mutableStateOf(false) }
    Heading("Chats and sessions", list.size, if (active) "Share chats" else null) { picking = true }
    if (list.isEmpty()) Quiet("None shared. Each one goes as a share that members accept, without code.")
    list.forEach { i ->
        val ch = i.chat
        val own = ch?.sessionId?.takeIf { sid -> sessions.any { it.id == sid } }
        val open: (() -> Unit)? = ch?.receivedId?.let { r -> { onOpenShare(r) } } ?: own?.let { s -> { onOpenSession(s) } }
        Column(Modifier.fillMaxWidth().then(if (open != null) Modifier.clickable(onClick = open) else Modifier).heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 10.dp)) {
            Text(i.title ?: "Shared chat", style = ConclaveType.rowTitle, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                (if (ch != null) "${ShareWords.summaryText(ch.kind, ch.summary)}. " else "Waits for a member to join. ") +
                    "${if (i.mine) "You" else i.authorName}, ${FriendWords.agoText(i.updatedAt, now)}" +
                    if (!i.mine && ch != null && ch.receivedId == null) ". ${i.authorName} sends it only to friends; ask them for it." else "",
                style = ConclaveType.meta,
                color = c.fg3,
            )
        }
    }
    if (picking) {
        var q by remember { mutableStateOf("") }
        val shared = p.items.mapNotNull { it.chat?.sessionId }.toSet()
        val rows = SharedProjectWords.chatChoices(sessions, q)
            .map { s -> PickRow(s.id, s.title.ifBlank { "Untitled" }, if (s.id in shared) "Shared already" else if (s.isChat) "Chat" else "Session", s.id in shared) }
        PickSheet(
            heading = "Share chats",
            help = "Each goes to the members who are your friends, as a share they accept. The review's rules apply: secrets and your paths come out. No code goes; it is on GitHub.",
            rows = rows,
            empty = if (q.isBlank()) "Nothing to share yet." else "Nothing matches.",
            verb = "Share",
            busyWord = "Sharing",
            query = q,
            onQuery = { q = it },
            onDismiss = { picking = false },
        ) { picked ->
            if (attempt(ctx.say) { ctx.hub.api { it.shareProjectChats(p.id, picked) } } != null) {
                picking = false
                ctx.reload()
            }
        }
    }
}

@Composable
private fun Members(p: SharedProjectDto, ctx: Ctx, onOpenFriend: (String) -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    val friends by ctx.hub.friends.collectAsStateWithLifecycle()
    val owner = p.role == "owner" && p.state == "active"
    var inviting by remember { mutableStateOf(false) }
    var out by remember { mutableStateOf<SharedMemberDto?>(null) }
    Heading("Members", p.members.count { it.state == "active" }, if (owner) "Invite" else null) { inviting = true }
    p.members.forEach { m ->
        Row(
            Modifier.fillMaxWidth().then(if (m.friendId != null) Modifier.clickable { onOpenFriend(m.friendId!!) } else Modifier).heightIn(min = 52.dp).padding(start = 16.dp, end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(m.name + if (m.you) " (you)" else "", style = ConclaveType.body.copy(fontSize = 15.sp), color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(SharedProjectWords.memberLine(m), style = ConclaveType.meta, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (owner && !m.you && (m.state == "active" || m.state == "invited")) TextButton(onClick = { out = m }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Remove", color = c.fg2) }
        }
    }
    if (inviting) {
        val inIt = p.members.filter { it.state == "active" || it.state == "invited" }.map { it.fingerprint }.toSet()
        val targets = FriendWords.shareTargets(friends).filter { it.fingerprint !in inIt }
        PickSheet(
            heading = "Invite to ${p.name}",
            help = "They get an invite in their Inbox and nothing else until they accept.",
            rows = targets.map { PickRow(it.id, it.name, null, false) },
            empty = "Every friend is in it or invited. Add a friend in Settings, Friends.",
            verb = "Invite",
            busyWord = "Inviting",
            count = false,
            onDismiss = { inviting = false },
        ) { picked ->
            attempt(ctx.say) { ctx.hub.api { it.inviteToSharedProject(p.id, picked) } }?.let {
                ctx.say(if (picked.size == 1) "Invited. They accept or decline it in their Inbox." else "Invited. Each accepts or declines it in their Inbox.")
                inviting = false
                ctx.keep(it)
            }
        }
    }
    out?.let { m ->
        ConfirmDialog(
            title = "Take ${m.name} out of ${p.name}?",
            text = "Their hub keeps its copy, read only, and gets nothing more. Their items stay here.",
            confirmLabel = "Take out",
            destructive = true,
            onDismiss = { out = null },
            onConfirm = {
                out = null
                scope.launch {
                    attempt(ctx.say) { ctx.hub.api { it.removeSharedMember(p.id, m.fingerprint) } }?.let {
                        ctx.say("${m.name} is out. Their copy stays on their hub, and nothing more goes to them.")
                        ctx.keep(it)
                    }
                }
            },
        )
    }
}

@Composable
private fun Code(p: SharedProjectDto, ctx: Ctx, onOpenSession: (String) -> Unit) {
    val c = Conclave.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // per repository: a new one starts from loading, not the old one's pull requests
    var load by remember(p.id, p.repo) { mutableStateOf(Loaded<SharedProjectCodeDto>()) }
    var tries by remember { mutableIntStateOf(0) }
    var starting by remember { mutableStateOf(false) }
    LaunchedEffect(p.id, p.repo, tries) {
        if (p.repo == null) return@LaunchedEffect
        load = try {
            load.ok(ctx.hub.api { it.sharedProjectCode(p.id) })
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            load.failed(null, errorText(e))
        }
    }
    val code = load.value
    val web: (String) -> Unit = { url -> context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    SectionHeader("Code")
    val repo = p.repo
    if (repo == null) {
        Quiet(if (p.role == "owner") "Link a GitHub repository in Settings below. Code goes through GitHub only, never hub to hub." else "No repository yet. Code goes through GitHub only, never hub to hub.")
        return
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("$repo${code?.defaultBranch?.let { ", $it" } ?: ""}. Everyone works from it; nothing of the code goes hub to hub.", style = ConclaveType.body, color = c.fg2)
        val k = code
        if (k?.connected == true && p.state == "active") {
            OutlinedButton(enabled = !starting, onClick = {
                starting = true
                scope.launch {
                    attempt(ctx.say) { ctx.hub.api { it.createRepoSession(RepoSessionInput(repo = repo, title = "${p.name}: new work")) } }?.let { onOpenSession(it.id) }
                    starting = false
                }
            }, colors = outlineButtonColors(), border = outlineButtonBorder(), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(if (starting) "Starting" else "New session from the repository") }
        }
        val failed = load.error
        when {
            failed != null -> ErrorBanner(failed, onRetry = { load = load.retry(); tries++ })
            k == null -> LoadingBox(Modifier.heightIn(min = 48.dp))
            // the hub's words say how to connect GitHub (web Settings, GitHub)
            !k.connected -> Text(k.reason.orEmpty(), style = ConclaveType.meta, color = c.fg3)
            else -> {
                k.members.forEach { m ->
                    Text((if (m.you) "You" else m.name) + (m.github?.let { "  @$it" } ?: ""), style = ConclaveType.body.copy(fontWeight = FontWeight.Medium), color = c.fg)
                    if (m.pulls.isEmpty()) Text(if (m.github != null) "No open pull requests." else "Their GitHub login is not known here.", style = ConclaveType.meta, color = c.fg3)
                    m.pulls.forEach { x ->
                        Text("#${x.number} ${x.title}  ${x.branch}" + if (x.draft) ", draft" else "", style = ConclaveType.body, color = c.fg2, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.fillMaxWidth().clickable { web(x.url) }.heightIn(min = 40.dp).padding(vertical = 8.dp))
                    }
                }
                if (k.others.isNotEmpty()) {
                    Text("Others", style = ConclaveType.body.copy(fontWeight = FontWeight.Medium), color = c.fg)
                    k.others.take(10).forEach { x ->
                        Text("#${x.number} ${x.title}  @${x.author}", style = ConclaveType.body, color = c.fg2, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.fillMaxWidth().clickable { web(x.url) }.heightIn(min = 40.dp).padding(vertical = 8.dp))
                    }
                }
                if (k.branches.isNotEmpty()) {
                    Text("Other branches: ${k.branches.take(8).joinToString(", ")}" + if (k.branches.size > 8) ", and ${k.branches.size - 8} more" else "", style = ConclaveType.meta, color = c.fg3)
                }
            }
        }
    }
}

@Composable
private fun Settings(p: SharedProjectDto, ctx: Ctx, onBack: () -> Unit) {
    if (p.state != "active") return
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    val locals by ctx.hub.projects.collectAsStateWithLifecycle()
    var repo by remember(p.repo) { mutableStateOf(p.repo.orEmpty()) }
    var leaving by remember { mutableStateOf(false) }
    var syncing by remember { mutableStateOf(false) }
    var pickLocal by remember { mutableStateOf(false) }
    val repoOk = repo.isBlank() || SharedProjectWords.repo(repo) != null
    val repoChanged = repoOk && (SharedProjectWords.repo(repo) ?: "") != (p.repo ?: "")
    val linked = p.localProjectId != null || p.repo != null
    val owner = p.role == "owner"
    SectionHeader("Settings")
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (owner) {
            OutlinedTextField(
                repo,
                { repo = it },
                label = { Text("GitHub repository") },
                placeholder = { Text("owner/name") },
                singleLine = true,
                isError = !repoOk,
                textStyle = CodeStyle,
                modifier = Modifier.fillMaxWidth(),
            )
            if (repoChanged) Button(onClick = {
                scope.launch {
                    val r = SharedProjectWords.repo(repo)
                    ctx.keep(attempt(ctx.say) { ctx.hub.api { it.updateSharedProject(p.id, repo = r, clearRepo = r == null) } })
                }
            }, colors = solidButtonColors(), modifier = Modifier.heightIn(min = 48.dp)) { Text("Save") }
        }
        if (locals.isNotEmpty()) {
            val name = locals.firstOrNull { it.id == p.localProjectId }?.name ?: "Not linked"
            Row(Modifier.fillMaxWidth().clickable { pickLocal = true }.heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Your project", style = ConclaveType.body.copy(fontWeight = FontWeight.Medium), color = c.fg)
                    Text("Its sessions can read the shared notes, and its memories are the ones to pick from.", style = ConclaveType.meta, color = c.fg3)
                }
                Text(name, style = ConclaveType.body, color = c.fg2)
            }
        }
        Row(Modifier.fillMaxWidth().heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Share my new sessions in it", style = ConclaveType.body.copy(fontWeight = FontWeight.Medium), color = c.fg)
                Text(if (linked) "Each goes after its first turn, as a share members accept." else "Link your project or a repository first.", style = ConclaveType.meta, color = c.fg3)
            }
            Switch(checked = p.shareNewSessions, enabled = linked, onCheckedChange = { v -> scope.launch { ctx.keep(attempt(ctx.say) { ctx.hub.api { it.updateSharedProject(p.id, shareNewSessions = v) } }) } })
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TextButton(enabled = !syncing, onClick = {
                syncing = true
                scope.launch {
                    ctx.keep(attempt(ctx.say) { ctx.hub.api { it.syncSharedProject(p.id) } })
                    syncing = false
                }
            }, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text(if (syncing) "Syncing" else "Sync", color = c.fg) }
            TextButton(onClick = { leaving = true }, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text(if (owner) "End the project" else "Leave", color = c.fault) }
        }
    }
    if (pickLocal) Sheet("Your project", { pickLocal = false }) {
        (listOf<Pair<String?, String>>(null to "Not linked") + locals.sortedBy { it.name.lowercase() }.map { it.id to it.name }).forEach { (lid, n) ->
            Row(Modifier.fillMaxWidth().clickable {
                pickLocal = false
                scope.launch { ctx.keep(attempt(ctx.say) { ctx.hub.api { it.updateSharedProject(p.id, localProjectId = lid, clearLocal = lid == null) } }) }
            }.heightIn(min = 52.dp).padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(n, style = ConclaveType.body.copy(fontSize = 16.sp, fontWeight = if (lid == p.localProjectId) FontWeight.SemiBold else FontWeight.Normal), color = c.fg)
            }
        }
    }
    if (leaving) ConfirmDialog(
        title = if (owner) "End ${p.name} for everyone?" else "Leave ${p.name}?",
        text = if (owner) "Each member keeps a read only copy. Nothing more goes between your hubs for it." else "Your copy stays here, read only. ${p.owner.name}'s hub is told, and nothing more comes.",
        confirmLabel = if (owner) "End it" else "Leave",
        destructive = true,
        onDismiss = { leaving = false },
        onConfirm = {
            leaving = false
            scope.launch {
                if (attempt(ctx.say) { ctx.hub.api { it.leaveSharedProject(p.id) } } != null) {
                    ctx.say(if (owner) "Ended ${p.name}. The members keep their copies." else "Left ${p.name}. Your copy stays here, read only.")
                    ctx.reload()
                    if (!owner) onBack()
                }
            }
        },
    )
}

// ---------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------

@Composable
private fun Sheet(heading: String, onDismiss: () -> Unit, footer: (@Composable androidx.compose.foundation.layout.RowScope.() -> Unit)? = null, content: @Composable () -> Unit) {
    val c = Conclave.colors
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = c.bgRaise) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().imePadding()) {
            Text(heading, style = ConclaveType.title, color = c.fg, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(bottom = 8.dp)) { content() }
            if (footer != null) Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), content = footer)
        }
    }
}

private data class PickRow(val id: String, val label: String, val sub: String?, val done: Boolean)

/** Boxes to pick (memories, chats, friends); [rows] null while they load. */
@Composable
private fun PickSheet(
    heading: String,
    help: String,
    rows: List<PickRow>?,
    empty: String,
    verb: String,
    busyWord: String,
    onDismiss: () -> Unit,
    query: String? = null,
    onQuery: (String) -> Unit = {},
    count: Boolean = true,
    onPick: suspend (List<String>) -> Unit,
) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    var picked by remember { mutableStateOf(emptyList<String>()) }
    var busy by remember { mutableStateOf(false) }
    Sheet(heading, onDismiss, footer = {
        TextButton(onClick = onDismiss, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("Cancel", color = c.fg2) }
        Button(enabled = picked.isNotEmpty() && !busy, onClick = {
            busy = true
            scope.launch {
                onPick(picked)
                busy = false
            }
        }, colors = solidButtonColors(), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text(if (busy) busyWord else if (count && picked.size > 1) "$verb ${picked.size}" else verb) }
    }) {
        Text(help, style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
        // the caller searches, before it caps the rows (web ChatPicker)
        if (query != null) OutlinedTextField(query, onQuery, placeholder = { Text("Filter") }, singleLine = true, modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 4.dp))
        when {
            rows == null -> LoadingBox(Modifier.heightIn(min = 80.dp))
            rows.isEmpty() -> Text(empty, style = ConclaveType.body, color = c.fg3, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
            else -> {
                rows.forEach { r ->
                    val on = r.done || r.id in picked
                    val toggle = { if (!r.done) picked = if (r.id in picked) picked - r.id else picked + r.id }
                    Row(Modifier.fillMaxWidth().clickable(enabled = !r.done, onClick = toggle).heightIn(min = 52.dp).padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = on, enabled = !r.done, onCheckedChange = { toggle() })
                        Column(Modifier.weight(1f)) {
                            Text(r.label, style = ConclaveType.body.copy(fontSize = 16.sp), color = c.fg, maxLines = 3, overflow = TextOverflow.Ellipsis)
                            r.sub?.let { Text(it, style = ConclaveType.meta, color = c.fg3) }
                        }
                    }
                }
            }
        }
    }
}

/**
 * Share project: its name, its GitHub repository, the friends to invite, a
 * first note, and whether new sessions go to the members. From a project
 * group's long press ([localProjectId], [startName]) or New shared project.
 * A project shared already says so, with Open it.
 */
@Composable
fun ShareProjectSheet(onDismiss: () -> Unit, onShared: (String) -> Unit, localProjectId: String? = null, startName: String? = null) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    val friends by hub.friends.collectAsStateWithLifecycle()
    val projects by hub.projects.collectAsStateWithLifecycle()
    val shared by hub.sharedProjects.collectAsStateWithLifecycle()
    val targets = remember(friends) { FriendWords.shareTargets(friends) }
    val local = projects.firstOrNull { it.id == localProjectId }
    val already = localProjectId?.let { SharedProjectWords.sharedFrom(it, shared) }
    var name by remember { mutableStateOf(local?.name ?: startName.orEmpty()) }
    var repo by remember { mutableStateOf(SharedProjectWords.repoOfProject(local).orEmpty()) }
    var picked by remember { mutableStateOf(if (targets.size == 1) listOf(targets[0].id) else emptyList()) }
    var notes by remember { mutableStateOf("") }
    var shareNew by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val repoOk = repo.isBlank() || SharedProjectWords.repo(repo) != null
    Sheet("Share project", onDismiss, footer = {
        if (already != null) {
            Button(onClick = { onDismiss(); onShared(already.id) }, colors = solidButtonColors(), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("Open it") }
        } else {
            TextButton(onClick = onDismiss, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("Cancel", color = c.fg2) }
            Button(enabled = name.isNotBlank() && repoOk && !busy, onClick = {
                busy = true
                scope.launch {
                    try {
                        val p = hub.api {
                            it.createSharedProject(
                                CreateSharedProjectInput(
                                    name = name.trim(),
                                    repo = SharedProjectWords.repo(repo),
                                    localProjectId = localProjectId,
                                    members = picked.ifEmpty { null },
                                    notes = notes.trim().ifEmpty { null },
                                    shareNewSessions = SharedProjectWords.shareNewOnCreate(shareNew, localProjectId, repo),
                                ),
                            )
                        }
                        hub.putSharedProject(p)
                        onDismiss()
                        onShared(p.id)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        error = errorText(e)
                    } finally {
                        busy = false
                    }
                }
            }, colors = solidButtonColors(), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text(if (busy) "Sharing" else if (picked.isNotEmpty()) "Share and invite" else "Share") }
        }
    }) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Friends get an invite in their Inbox. Nothing of it goes before they accept. Code stays on GitHub.", style = ConclaveType.body, color = c.fg2)
            if (already != null) {
                Text("${already.name} is shared already. ${already.line}.", style = ConclaveType.body.copy(fontSize = 16.sp), color = c.fg)
                return@Column
            }
            OutlinedTextField(name, { name = it.take(120) }, label = { Text("Name") }, placeholder = { Text("Site") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(repo, {
                repo = it
                // the switch goes with the last link, and so does its opt-in
                if (SharedProjectWords.shareNewOnCreate(true, localProjectId, it) == null) shareNew = false
            }, label = { Text("GitHub repository") }, placeholder = { Text("owner/name") }, singleLine = true, isError = !repoOk, textStyle = CodeStyle, modifier = Modifier.fillMaxWidth())
            Text(
                if (repoOk) "Optional. Everyone starts sessions from it, and the page shows each member's branches and pull requests." else "Write it as owner/name, or paste its GitHub address.",
                style = ConclaveType.meta,
                color = if (repoOk) c.fg3 else c.fault,
            )
            Text("Invite", style = ConclaveType.body.copy(fontWeight = FontWeight.Medium), color = c.fg)
            if (targets.isEmpty()) Text("No friends yet. Share it now and invite them later, or add a friend in Settings, Friends.", style = ConclaveType.body, color = c.fg3)
            targets.forEach { f ->
                val on = f.id in picked
                Row(Modifier.fillMaxWidth().clickable { picked = if (on) picked - f.id else picked + f.id }.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = on, onCheckedChange = { picked = if (on) picked - f.id else picked + f.id })
                    Text(f.name, style = ConclaveType.body.copy(fontSize = 16.sp), color = c.fg)
                    if (f.verified) VerifiedBadge(Modifier.padding(start = 8.dp))
                }
            }
            OutlinedTextField(notes, { notes = it }, label = { Text("Project notes") }, placeholder = { Text("What it is, how you work on it, who does what.") }, minLines = 3, maxLines = 8, modifier = Modifier.fillMaxWidth())
            Text("Every member gets them. Secrets are taken out before anything leaves your hub.", style = ConclaveType.meta, color = c.fg3)
            if (localProjectId != null || repo.isNotBlank()) {
                Row(Modifier.fillMaxWidth().clickable { shareNew = !shareNew }.heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Share my new sessions in it", style = ConclaveType.body.copy(fontWeight = FontWeight.Medium), color = c.fg)
                        Text("Off by default. Each new session goes to the members after its first turn, as a share they accept.", style = ConclaveType.meta, color = c.fg3)
                    }
                    Switch(checked = shareNew, onCheckedChange = { shareNew = it })
                }
            }
            Text("Memories and chats you pick one by one on the project's page. None go by default.", style = ConclaveType.meta, color = c.fg3)
            error?.let { Text(it, style = ConclaveType.body, color = c.fault) }
        }
    }
}
