package dev.conclave.app.ui.extensions

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.CodeBox
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.ExtSource
import dev.conclave.client.ExtensionWords
import dev.conclave.client.InventoryItem
import dev.conclave.client.extSources
import dev.conclave.client.extensionsInventory
import dev.conclave.client.logic.ExtFormat
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put

/** What turning a source on loads, and from where (web Sources.tsx SOURCE_LOADS). */
private val SOURCE_LOADS = mapOf(
    "claude" to "Loads skills, agents, commands, plugins and hooks from ~/.claude (and settings.json), plus CLAUDE.md and .claude/ in your projects. A new hub turns it on only when ~/.claude has some of these.",
)
private val COMPAT_WORD = mapOf("codex" to "Codex", "opencode" to "OpenCode", "gemini" to "Gemini CLI", "claudeCode" to "Claude Code")
private val CLI_ROWS = listOf("claude" to "Claude Code", "codex" to "Codex", "opencode" to "OpenCode", "gemini" to "Gemini CLI")

private fun orList(items: List<String>) = if (items.size <= 1) items.joinToString("") else items.dropLast(1).joinToString(", ") + " or " + items.last()

private fun addsWords(s: ExtSource): String = ExtensionWords.andList(
    listOfNotNull(
        s.counts.agents.takeIf { it > 0 }?.let { ExtFormat.plural(it, "agent") },
        s.counts.skills.takeIf { it > 0 }?.let { ExtFormat.plural(it, "skill") },
        s.counts.commands.takeIf { it > 0 }?.let { ExtFormat.plural(it, "command") },
    ),
)

internal data class Conflict(val kind: String, val name: String, val winner: InventoryItem?, val shadowed: List<InventoryItem>)

/** Names defined more than once, with the copy in use and the shadowed ones (web Sources.tsx Conflicts). */
internal fun conflicts(items: List<InventoryItem>): List<Conflict> =
    items.groupBy { it.kind to it.name }.values.filter { it.size > 1 }
        .map { v -> Conflict(v[0].kind, v[0].name, v.firstOrNull { it.active }, v.filter { !it.active }) }
        .sortedWith(compareBy({ it.kind }, { it.name }))

/** Extensions > Sources (web Sources.tsx): load order with the compat switches, conflicts, and sync to other CLIs. */
@Composable
internal fun SourcesTab(hub: HubRepository, cwd: String?, say: (String) -> Unit) {
    val src = rememberLoad(cwd) { hub.api { it.extSources(cwd) } }
    val inv = rememberLoad(cwd) { hub.api { it.extensionsInventory(cwd) } }
    LoadOrder(hub, src, say) { src.reload(); inv.reload() }
    Conflicts(hub, inv)
    Sync(hub) { src.reload(); inv.reload() }
}

@Composable
private fun LoadOrder(hub: HubRepository, src: Loaded<List<ExtSource>>, say: (String) -> Unit, onChanged: () -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    // keep the chosen value until fresh data arrives, so the switch never flips back for a moment
    val pending = remember(src.value) { mutableStateMapOf<String, Boolean>() }
    Heading("Load order", src.value?.size?.toString())
    val list = src.value
    if (list == null) {
        src.error?.let { Failed("sources", it, src.reload) } ?: Text("Loading.", style = ConclaveType.meta, color = c.fg3)
        return
    }
    list.forEachIndexed { i, s ->
        val toggle = (s.toggle as? JsonPrimitive)?.contentOrNull
        val on = toggle?.let { pending[it] } ?: s.on
        val adds = addsWords(s)
        Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), verticalAlignment = Alignment.Top) {
            Text("${i + 1}", style = ConclaveType.metaNum, color = c.fg3, modifier = Modifier.width(24.dp))
            Column(Modifier.weight(1f)) {
                Text(s.label, style = ConclaveType.rowTitle, color = if (on) c.fg else c.fg2)
                SOURCE_LOADS[s.id]?.let { Text(it, style = ConclaveType.meta, color = c.fg2) }
                Text(if (on) (if (adds.isNotEmpty()) "Adds $adds" else "Nothing found here") else "Off, nothing is read", style = ConclaveType.meta, color = c.fg3)
                if (s.paths.isNotEmpty()) Text(s.paths.joinToString(", ") { shortPath(it) }, style = CodeStyle, color = c.fg3)
                when {
                    toggle != null -> Unit
                    s.toggle is JsonArray -> Text(
                        "${if (s.on) "On while" else "Off until"} ${orList((s.toggle as JsonArray).mapNotNull { (it as? JsonPrimitive)?.contentOrNull }.map { COMPAT_WORD[it] ?: it })} is on",
                        style = ConclaveType.meta, color = c.fg3,
                    )
                    else -> Text("Always on", style = ConclaveType.meta, color = c.fg3)
                }
            }
            if (toggle != null) {
                Switch(checked = on, onCheckedChange = { v ->
                    pending[toggle] = v
                    scope.launch {
                        try {
                            hub.api { it.updateConfig(buildJsonObject { put("compat", buildJsonObject { put(toggle, v) }) }) }
                            onChanged()
                        } catch (e: Exception) {
                            pending.remove(toggle)
                            say(errorText(e))
                        }
                    }
                })
            }
        }
        HorizontalDivider(color = c.rule2)
    }
}

@Composable
private fun Conflicts(hub: HubRepository, inv: Loaded<List<InventoryItem>>) {
    val c = Conclave.colors
    var compare by remember { mutableStateOf<Conflict?>(null) }
    val items = inv.value
    val list = remember(items) { conflicts(items.orEmpty()) }
    Heading("Conflicts", items?.let { list.size.toString() })
    if (items == null) {
        inv.error?.let { Failed("the inventory", it, inv.reload) } ?: Text("Loading.", style = ConclaveType.meta, color = c.fg3)
        return
    }
    if (list.isEmpty()) Text("No name is defined twice.", style = ConclaveType.body, color = c.fg2)
    list.forEach { k ->
        Column(Modifier.fillMaxWidth().padding(vertical = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(if (k.kind == "command") "/${k.name}" else k.name, style = CodeStyle, color = c.fg)
                Text("  ${k.kind}", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.weight(1f))
                if (k.winner?.path != null && k.shadowed.any { it.path != null }) Act("Compare files") { compare = k }
            }
            k.winner?.let { w -> Text("In use: ${ExtensionWords.scopeWord(w.scope)}${w.path?.let { ", ${shortPath(it)}" } ?: ""}", style = ConclaveType.meta, color = c.fg2) }
            k.shadowed.forEach { s -> Text("Shadowed: ${ExtensionWords.scopeWord(s.scope)}${s.path?.let { ", ${shortPath(it)}" } ?: ""}", style = ConclaveType.meta, color = c.fg3) }
            if (k.shadowed.any { it.source == "builtin" }) Text("Your copy replaces the built-in one. Delete it to get the shipped version back.", style = ConclaveType.meta, color = c.fg3)
        }
        HorizontalDivider(color = c.rule2)
    }
    compare?.let { k ->
        val files = listOfNotNull(k.winner, *k.shadowed.toTypedArray()).filter { it.path != null }
        ExtSheet((if (k.kind == "command") "/" else "") + k.name, "Defined in ${files.size} places. The first one is in use.", { compare = null }) {
            files.forEach { f ->
                val text = rememberLoad(f.path) { hub.api { it.readDeviceFile("local", f.path!!) }.content }
                Text("${if (f.active) "In use" else "Shadowed"}, ${ExtensionWords.sourceWord(f.source, f.plugin)}", style = ConclaveType.meta, color = if (f.active) c.fg else c.fg2)
                Text(shortPath(f.path!!), style = CodeStyle, color = c.fg3)
                text.error?.let { Text("Could not read the file. $it", style = ConclaveType.meta, color = c.fault) }
                text.value?.let { CodeBox(it.ifEmpty { "(empty file)" }, wrap = true, maxLines = 40) }
            }
        }
    }
}

@Composable
private fun Sync(hub: HubRepository, onSynced: () -> Unit) {
    val c = Conclave.colors
    val scope = rememberCoroutineScope()
    val devices by hub.devices.collectAsStateWithLifecycle()
    val list = remember(devices) { devices.sortedWith(compareBy<dev.conclave.client.model.Device> { if (it.id == "local") 0 else 1 }.thenBy { it.name }) }
    var device by remember { mutableStateOf("local") }
    val dev = devices.firstOrNull { it.id == device }
    val installed = dev?.info?.clis.orEmpty()
    val picked = remember { mutableStateMapOf<String, Boolean>() }
    var result by remember { mutableStateOf<Triple<Boolean, List<String>, String>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    // detected installs are pre-checked, Claude Code always; keyed on what is installed so a heartbeat keeps the picks
    val found = CLI_ROWS.filter { installed[it.first] != null }.joinToString(",") { it.first }
    LaunchedEffect(device, found) {
        picked.clear()
        CLI_ROWS.forEach { (cli, _) -> picked[cli] = cli == "claude" || installed[cli] != null }
        result = null
        error = null
    }
    val offline = dev != null && !dev.online
    fun run(dryRun: Boolean) {
        val only = CLI_ROWS.map { it.first }.filter { picked[it] == true }
        if (only.isEmpty()) { error = "Pick at least one CLI."; return }
        busy = if (dryRun) "preview" else "sync"
        error = null
        scope.launch {
            try {
                val r = hub.api { it.syncToClis(if (device == "local") null else device, only, dryRun) }
                result = Triple(dryRun, r.written, dev?.name ?: device)
                if (!dryRun) onSynced()
            } catch (e: Exception) {
                val msg = errorText(e)
                error = if (Regex("offline", RegexOption.IGNORE_CASE).containsMatchIn(msg)) "${dev?.name ?: device} is offline. Start the Conclave daemon there, or pick another device."
                else "Could not sync. ${ExtensionWords.sentence(msg)} Try again, or pick another device."
                result = null
            } finally {
                busy = null
            }
        }
    }
    Heading("Sync to other CLIs")
    Text("Copies the skills and agents you made in Conclave into each CLI's own folders on a device, so the same set works everywhere.", style = ConclaveType.body, color = c.fg2)
    Text(
        "Skills go to ~/.claude/skills and ~/.agents/skills. Agents go out in each CLI's own format. Conclave only overwrites files it created: each copy gets a .conclave-managed marker.",
        style = ConclaveType.meta, color = c.fg3,
    )
    Text("Device", style = ConclaveType.meta, color = c.fg2, modifier = Modifier.padding(top = 8.dp))
    list.forEach { d ->
        Row(Modifier.fillMaxWidth().clickable { device = d.id }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(d.name, style = ConclaveType.body, color = c.fg)
                Text(listOfNotNull(if (d.id == "local") "The hub" else d.info?.hostname, if (d.online) null else "offline").joinToString(", "), style = ConclaveType.meta, color = c.fg3)
            }
            if (d.id == device) Text("✓", color = c.fg)
        }
    }
    Text("CLIs", style = ConclaveType.meta, color = c.fg2, modifier = Modifier.padding(top = 8.dp))
    CLI_ROWS.forEach { (cli, label) ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked = picked[cli] == true, onCheckedChange = { picked[cli] = it })
            Column {
                Text(label, style = ConclaveType.body, color = c.fg)
                Text(installed[cli]?.let { "$it installed" } ?: "not installed", style = ConclaveType.meta, color = c.fg3)
            }
        }
    }
    Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedButton(onClick = { run(true) }, enabled = busy != "sync" && !offline) { Text(if (busy == "preview") "Checking" else "Preview") }
        Button(onClick = { run(false) }, enabled = busy != "preview" && !offline) { Text(if (busy == "sync") "Syncing" else "Sync") }
    }
    if (offline && error == null) Text("${dev!!.name} is offline. Preview and Sync need it online. Start the Conclave daemon there, or pick another device.", style = ConclaveType.meta, color = c.fg3)
    error?.let { Text(it, style = ConclaveType.body, color = c.fault) }
    result?.let { (dryRun, written, name) -> SyncResult(dryRun, written, name) }
}

/** Written files grouped by folder; skills by their skills/ folder (web Sources.tsx SyncResult). */
internal fun syncGroups(written: List<String>): List<Pair<String, List<String>>> {
    val m = LinkedHashMap<String, MutableList<String>>()
    for (f in written.filterNot { it.endsWith(".conclave-managed") }) {
        val short = shortPath(f)
        val parts = short.split('/')
        val skill = parts.indexOf("skills")
        val dir = if (skill >= 0) parts.take(skill + 1).joinToString("/") else parts.dropLast(1).joinToString("/")
        m.getOrPut(dir) { mutableListOf() } += short.substring(dir.length + 1)
    }
    return m.map { it.key to it.value }
}

@Composable
private fun SyncResult(dryRun: Boolean, written: List<String>, device: String) {
    val c = Conclave.colors
    HorizontalDivider(color = c.rule, modifier = Modifier.padding(top = 12.dp))
    if (written.isEmpty()) {
        Text("Nothing to write on $device. Sync copies skills and agents you made in Conclave, in ~/.conclave, and files another tool owns are skipped.", style = ConclaveType.body, color = c.fg2)
        return
    }
    val groups = syncGroups(written)
    val files = groups.sumOf { it.second.size }
    val markers = written.size - files
    Text(
        (if (dryRun) "Preview: ${ExtFormat.plural(files, "file")} would be written on $device." else "Wrote ${ExtFormat.plural(files, "file")} on $device.") +
            if (markers > 0) " Plus ${ExtFormat.plural(markers, "marker file")} (.conclave-managed) so a later sync knows ${if (markers == 1) "it is" else "they are"} Conclave's." else "",
        style = ConclaveType.body, color = c.fg,
    )
    groups.forEach { (dir, names) ->
        Text("$dir/", style = CodeStyle, color = c.fg3, modifier = Modifier.padding(top = 6.dp))
        Text(names.joinToString(", "), style = CodeStyle, color = c.fg)
    }
    if (dryRun) Text("Nothing was written. Press Sync to write these files.", style = ConclaveType.meta, color = c.fg3)
}
