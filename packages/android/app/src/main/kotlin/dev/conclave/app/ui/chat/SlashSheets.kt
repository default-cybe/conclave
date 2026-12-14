package dev.conclave.app.ui.chat

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.data.Attachments
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.LoadingBox
import dev.conclave.app.ui.common.ModelPickerSheet
import dev.conclave.app.ui.conversation.ChoiceRow
import dev.conclave.app.ui.conversation.EffortPicker
import dev.conclave.app.ui.conversation.MemoryMode
import dev.conclave.app.ui.conversation.OptionsSheet
import dev.conclave.app.ui.conversation.SwitchRow
import dev.conclave.app.ui.conversation.permissionDetail
import dev.conclave.app.ui.conversation.permissionLabel
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.DesignDirections
import dev.conclave.client.logic.Effort
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.ModelRefs
import dev.conclave.client.logic.Slash
import dev.conclave.client.logic.SlashItem
import dev.conclave.client.logic.SlashSheet
import dev.conclave.client.model.HooksOverview
import dev.conclave.client.model.MemoryEntry
import dev.conclave.client.model.MemoryScope
import dev.conclave.client.model.Message
import dev.conclave.client.model.PermissionMode
import dev.conclave.client.model.Role
import dev.conclave.client.model.Session
import dev.conclave.client.model.SkillDef
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/*
 * The sheets the "/" menu opens over a session (web chat/sheets/SessionSheets.tsx,
 * the same titles and words). /mcp and /context open the session's own
 * Connectors and context sheets, so they are not here.
 */

@Composable
private fun Line(text: String, modifier: Modifier = Modifier) =
    Text(text, style = ConclaveType.body, color = Conclave.colors.fg2, modifier = modifier.padding(horizontal = 20.dp, vertical = 6.dp))

@Composable
private fun Heading(text: String, count: Int? = null) =
    Text(if (count != null) "$text  $count" else text, style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = 2.dp))

@Composable
private fun KV(k: String, v: String) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
        Text(k, style = ConclaveType.body, color = Conclave.colors.fg3, modifier = Modifier.width(110.dp))
        Text(v, style = ConclaveType.body, color = Conclave.colors.fg)
    }
}

class SlashSheetActions(
    val onPick: (SlashItem) -> Unit,
    val onPermission: (PermissionMode) -> Unit,
    val onAgent: (String) -> Unit,
    val onModel: (String) -> Unit,
    val onEffort: (dev.conclave.client.model.ThinkingLevel?) -> Unit,
    val onMemory: (MemoryMode) -> Unit,
    val onDesign: (String?, String?, kotlinx.serialization.json.JsonElement?) -> Unit,
    val onOpenSession: (String) -> Unit,
    val onOpenAgents: (() -> Unit)?,
    val onOpenMemory: (() -> Unit)?,
)

@Composable
fun SlashSheets(sheet: SlashSheet, s: Session, items: List<SlashItem>, skills: List<SkillDef>, messages: List<Message>, a: SlashSheetActions, onClose: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val c = Conclave.colors
    if (sheet != SlashSheet.MODEL) OptionsSheet(sheet.title, onDismiss = onClose) {
        if (sheet != SlashSheet.HELP) Text(s.title.ifBlank { "This session" } + ", " + dev.conclave.client.logic.Paths.shortPath(s.cwd), style = ConclaveType.meta, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 20.dp))
        when (sheet) {
            SlashSheet.HELP -> {
                Slash.sectionsOf(items).forEach { (section, list) ->
                    Heading(section.words, list.size)
                    list.forEach { it -> ChoiceRow("/" + it.name + (it.arg?.let { g -> " $g" } ?: ""), selected = false, detail = it.description, onClick = { a.onPick(it) }) }
                }
            }
            SlashSheet.PERMISSIONS -> {
                Heading("This session")
                PermissionMode.entries.forEach { p ->
                    ChoiceRow(permissionLabel(p), selected = p == s.permissionMode, detail = permissionDetail(p), onClick = { if (p != s.permissionMode) a.onPermission(p) })
                }
                Heading("This project")
                Line("Rules in .claude/settings.json and .conclave/settings.json of ${dev.conclave.client.logic.Paths.shortPath(s.cwd)} apply once the folder is trusted.")
            }
            SlashSheet.AGENTS -> {
                val agents by hub.agents.collectAsStateWithLifecycle()
                agents.filter { it.primary != false || it.name == s.agent }
                    .sortedWith(compareBy({ it.name != s.agent }, { it.name }))
                    .forEach { ag ->
                        ChoiceRow(ag.name, selected = ag.name == s.agent, detail = ag.description.ifBlank { null }, onClick = {
                            if (ag.name != s.agent) a.onAgent(ag.name)
                            onClose()
                        })
                    }
                a.onOpenAgents?.let { open -> TextButton(onClick = { onClose(); open() }, modifier = Modifier.padding(horizontal = 12.dp)) { Text("Edit agents") } }
            }
            SlashSheet.SKILLS -> {
                Line("Run one with /name and what it should do. The agent loads it through the Skill tool.")
                if (skills.isEmpty()) Line("No skills yet.")
                skills.sortedBy { it.name }.forEach { k ->
                    ChoiceRow("/" + k.name, selected = false, detail = k.description, onClick = { a.onPick(SlashItem(k.name, k.description, "[args]", dev.conclave.client.logic.SlashSection.SKILLS)) })
                }
            }
            SlashSheet.HOOKS -> {
                var ov by remember { mutableStateOf<HooksOverview?>(null) }
                LaunchedEffect(s.id) { ov = runCatching { hub.api { it.hooks(if (s.device == "local") s.cwd else null) } }.getOrDefault(HooksOverview()) }
                val o = ov
                val used = o?.events?.filter { it.groups.isNotEmpty() }.orEmpty()
                when {
                    o == null -> LoadingBox()
                    used.isEmpty() -> Line("No hooks run in this session.")
                    else -> used.forEach { e ->
                        Heading(e.event, e.groups.sumOf { it.hooks.size })
                        e.groups.forEach { g ->
                            g.hooks.forEach { h ->
                                val what = h.command ?: h.prompt ?: h.type
                                Text(listOfNotNull(g.matcher?.ifBlank { null }, what).joinToString("  "), style = CodeStyle, color = if (g.active) c.fg2 else c.fg3, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp))
                            }
                        }
                    }
                }
            }
            SlashSheet.MODEL -> Unit // the model picker below
            SlashSheet.MEMORY -> {
                val on = s.chat?.memory != false
                SwitchRow("Use memory in this session", "Read what it knows about you and this project, and save what it learns. Off leaves no trace.", on) { v -> a.onMemory(if (v) MemoryMode.SAVE else MemoryMode.OFF) }
                var all by remember { mutableStateOf<List<MemoryEntry>?>(null) }
                LaunchedEffect(s.id) { all = runCatching { hub.api { it.memories() } }.getOrDefault(emptyList()) }
                val ids = messages.flatMap { m -> (m.meta?.get("recalled") ?: m.meta?.get("memories")).let { r -> (r as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.content }.orEmpty() } }.toSet()
                val list = all.orEmpty()
                val used = list.filter { it.id in ids || it.sourceSessionId == s.id }
                val here = list.filter { m -> val k = m.scopeKey; m.scope == MemoryScope.PROJECT && k != null && (s.cwd == k || s.cwd.startsWith("$k/") || k.startsWith(s.cwd + "/")) }.sortedByDescending { it.updatedAt }.take(12)
                MemoryList("Used in this session", used, "Nothing from memory was used yet.")
                MemoryList("For this folder", here, "No notes for this project yet.")
                a.onOpenMemory?.let { open -> TextButton(onClick = { onClose(); open() }, modifier = Modifier.padding(horizontal = 12.dp)) { Text("Open Memory") } }
            }
            SlashSheet.COST -> {
                val st = s.stats
                val base = st.inputTokens + st.cacheReadTokens
                KV("Cost", if (st.costUsd > 0) Format.usd(st.costUsd) else "plan")
                KV("Tokens in", Format.tokens(base))
                KV("Tokens out", Format.tokens(st.outputTokens))
                KV("From cache", "${if (base > 0) Math.round(st.cacheReadTokens * 100.0 / base) else 0}%")
                val byModel = messages.filter { it.role == Role.ASSISTANT && it.usage != null }.groupBy { it.model ?: s.model }
                if (byModel.isNotEmpty()) Heading("By model")
                byModel.forEach { (ref, ms) ->
                    val input = ms.sumOf { it.usage!!.inputTokens + (it.usage!!.cacheReadTokens ?: 0) + (it.usage!!.cacheWriteTokens ?: 0) }
                    val out = ms.sumOf { it.usage!!.outputTokens }
                    val cost = ms.sumOf { it.usage!!.costUsd ?: 0.0 }
                    KV(ModelRefs.displayName(ref), "${if (ms.size == 1) "1 reply" else "${ms.size} replies"}, ${Format.tokens(input)} in, ${Format.tokens(out)} out${if (cost > 0) ", " + Format.usd(cost) else ""}")
                }
                Line(if (st.messages == 1L) "1 message so far. Usage by day and model is on the Usage page." else "${st.messages} messages so far. Usage by day and model is on the Usage page.")
            }
            SlashSheet.STATUS -> {
                val devices by hub.devices.collectAsStateWithLifecycle()
                val info by hub.hubInfo.collectAsStateWithLifecycle()
                val d = devices.firstOrNull { it.id == s.device }
                KV("Model", ModelRefs.displayName(s.model) + (s.chat?.thinking?.let { ", effort " + it.label.lowercase() } ?: ""))
                KV("Agent", s.agent)
                KV("Mode", s.mode.name.lowercase().replaceFirstChar { it.uppercase() })
                KV("Permissions", permissionLabel(s.permissionMode))
                KV("Device", (d?.name ?: s.device) + if (d?.online == false) ", offline" else ", online")
                KV("Folder", s.cwd)
                KV("Memory", if (s.chat?.memory == false) "Off for this session" else "On")
                KV("Hub", info?.let { "${it.name}, ${it.version}" } ?: "Unknown")
                KV("Session", s.id)
                KV("Started", Format.relative(s.createdAt))
            }
            SlashSheet.RESUME -> {
                val sessions by hub.sessions.collectAsStateWithLifecycle()
                val list = sessions.filter { it.id != s.id && !it.isIncognito && it.parentId == null && !it.isChat }.sortedByDescending { it.updatedAt }
                val same = list.filter { it.cwd == s.cwd && it.device == s.device }.take(12)
                val rest = (list - same.toSet()).take(15)
                if (list.isEmpty()) Line("No other sessions yet.")
                if (same.isNotEmpty()) Heading("In ${dev.conclave.client.logic.Paths.shortPath(s.cwd)}", same.size)
                same.forEach { o -> ChoiceRow(o.title.ifBlank { "New session" }, false, detail = Format.relative(o.updatedAt), onClick = { onClose(); a.onOpenSession(o.id) }) }
                if (rest.isNotEmpty()) Heading("Recent", rest.size)
                rest.forEach { o -> ChoiceRow(o.title.ifBlank { "New session" }, false, detail = Format.relative(o.updatedAt), onClick = { onClose(); a.onOpenSession(o.id) }) }
            }
            SlashSheet.DESIGN -> DesignBody(s, a.onDesign, onClose)
            SlashSheet.MCP, SlashSheet.CONTEXT -> Unit
        }
    }
    if (sheet == SlashSheet.MODEL) {
        val groups by hub.models.collectAsStateWithLifecycle()
        val agents by hub.agents.collectAsStateWithLifecycle()
        val e = hub.modelInfo(s.model)?.effort?.takeIf { Effort.choices(it).isNotEmpty() }
        ModelPickerSheet(
            "Model",
            groups,
            s.model,
            onPick = { m -> onClose(); a.onModel(m) },
            onDismiss = onClose,
            header = e?.let { ef -> { EffortPicker(ef, s.chat?.thinking, Effort.follow(s.agent, agents.firstOrNull { it.name == s.agent }?.thinking, s.model), a.onEffort) } },
        )
    }
}

@Composable
private fun MemoryList(title: String, items: List<MemoryEntry>, empty: String) {
    Heading(title, items.size.takeIf { it > 0 })
    if (items.isEmpty()) Line(empty)
    items.forEach { m -> Line(m.content + "\n" + m.kind.name.lowercase() + ", " + Format.relative(m.updatedAt)) }
}

/** /design (web DesignSheet.tsx): one pick, a page URL or a screenshot for "Match a reference", then Save. */
@Composable
private fun DesignBody(s: Session, onDesign: (String?, String?, kotlinx.serialization.json.JsonElement?) -> Unit, onClose: () -> Unit) {
    val now = remember(s.meta) { DesignDirections.read(s.meta) }
    var pick by remember { mutableStateOf(now?.direction ?: "none") }
    var url by remember { mutableStateOf(now?.url.orEmpty()) }
    // name only: the stored screenshot stays on the hub; picked: name, mediaType and data
    var shot by remember { mutableStateOf<Pair<String, kotlinx.serialization.json.JsonObject?>?>(now?.image?.let { it to null }) }
    var refused by remember { mutableStateOf<String?>(null) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri != null) scope.launch {
            val f = runCatching { Attachments.fromUri(context, uri) }.getOrNull()
            val data = f?.data
            refused = when {
                f == null || data == null || f.mediaType !in setOf("image/png", "image/jpeg", "image/webp", "image/gif") -> "PNG, JPEG, WebP or GIF, 5 MB at most."
                data.length / 4L * 3 > DesignDirections.IMAGE_MAX_BYTES -> "PNG, JPEG, WebP or GIF, 5 MB at most."
                else -> null
            }
            if (refused == null && f != null) shot = (f.name ?: "screenshot") to buildJsonObject {
                put("name", f.name ?: "screenshot")
                put("mediaType", f.mediaType)
                put("data", data)
            }
        }
    }
    val reference = pick == "reference"
    val missing = reference && url.isBlank() && shot == null
    Line("How UI changes in this session should look. The agent gets it as a short brief, and so does a designer it hands work to.")
    ChoiceRow("No direction", pick == "none", detail = "The agent follows the project as it finds it.", onClick = { pick = "none" })
    DesignDirections.ALL.forEach { d ->
        ChoiceRow(d.label, pick == d.id, detail = d.detail, onClick = { pick = d.id })
        if (d.id == "reference" && reference) {
            Column(Modifier.padding(horizontal = 20.dp)) {
                OutlinedTextField(url, { url = it }, label = { Text("Page URL") }, placeholder = { Text("https://example.com") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Row {
                    val sh = shot
                    if (sh != null) {
                        Text(sh.first, style = ConclaveType.body, color = Conclave.colors.fg2, modifier = Modifier.padding(top = 12.dp))
                        Spacer(Modifier.width(8.dp))
                        TextButton(onClick = { shot = null }) { Text("Remove") }
                    } else {
                        TextButton(onClick = { picker.launch("image/*") }) { Text("Add a screenshot") }
                    }
                }
                Text(refused ?: "A URL, a screenshot or both. PNG, JPEG, WebP or GIF, 5 MB at most.", style = ConclaveType.meta, color = Conclave.colors.fg3)
            }
        }
    }
    Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
        TextButton(enabled = !missing, onClick = {
            val sh = shot
            // left out keeps the stored screenshot; null drops it
            val image = if (!reference) null else if (sh == null) JsonNull else sh.second
            onDesign(if (pick == "none") null else pick, if (reference) url.trim().ifEmpty { null } else null, image)
            onClose()
        }) { Text("Save") }
        if (missing) Text("Add a URL or a screenshot to match.", style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = Modifier.padding(top = 14.dp))
    }
}
