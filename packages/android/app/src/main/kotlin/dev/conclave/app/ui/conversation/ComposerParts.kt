@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.conversation

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.FolderZip
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.foundation.layout.ime
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.CyberAccess
import dev.conclave.client.logic.Attach
import dev.conclave.client.logic.ContextUse
import dev.conclave.client.logic.Effort
import dev.conclave.client.logic.EffortFollow
import dev.conclave.client.logic.Locations
import dev.conclave.client.logic.Paths
import dev.conclave.client.logic.QuietRowFit
import dev.conclave.client.logic.SessionModes
import dev.conclave.client.logic.Slash
import dev.conclave.client.logic.SlashItem
import dev.conclave.client.logic.SlashSection
import dev.conclave.client.logic.Start
import dev.conclave.client.model.Attachment
import dev.conclave.client.model.FileEntry
import dev.conclave.client.model.Device
import dev.conclave.client.model.ModelEffort
import dev.conclave.client.model.PermissionMode
import dev.conclave.client.model.SessionMode
import dev.conclave.client.model.ThinkingLevel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/*
 * Parts of the composer, shaped like Claude Code's (docs/DESIGN.md 40, web
 * features/conversation/ComposerParts.tsx): under the box one quiet row,
 * the permission mode (and Code's folder and device, one chip) at the left,
 * the model with its effort as one picker ("Opus 5.5 Medium"), one Options
 * chip for the style, agent and memory (design review #6) and a small
 * context ring at the right. "+" holds
 * the files and add-ons, "/" the commands. The sheets' rows live here
 * too, so every screen's "+" reads the same. The files over the field are
 * one row that scrolls sideways at a fixed height (AttachmentStrip).
 */

/** The permission modes in words, as the session's sheet and Code say them. */
fun permissionLabel(p: PermissionMode): String = when (p) {
    PermissionMode.DEFAULT -> "Ask"
    PermissionMode.ACCEPT_EDITS -> "Accept edits"
    PermissionMode.PLAN -> "Plan only"
    PermissionMode.BYPASS -> "Bypass"
}

/** One line on what a permission mode does. */
fun permissionDetail(p: PermissionMode): String = when (p) {
    PermissionMode.DEFAULT -> "Asks before commands and edits"
    PermissionMode.ACCEPT_EDITS -> "Edits files, asks before commands"
    PermissionMode.PLAN -> "Reads and plans, changes nothing"
    PermissionMode.BYPASS -> "Never asks"
}

/** The one line under Ultra (the same words as the web). */
const val ULTRA_LINE = "Plans and runs workflows for real tasks. Uses many more tokens."

/** The chat's "+" switches, with the web's words. */
const val WEB_HELP = "Look things up and cite sources."
const val SECURITY_HELP = "Loads the security agent and its sec-* roles, and checks every network call against scope.yaml. Off brings back the agent you had."

const val SAME_MODEL_HELP = "Delegate, Task and workflow agents, at any depth, run on this conversation's model unless you name another. If its plan is out or refuses, the usual fallback order applies."

/** A device's name, the hub as "homelab (hub)" (Start.placeName), with "offline" after a computer that is away. */
fun deviceLabel(id: String?, devices: List<Device>, hubName: String? = null): String {
    val d = devices.firstOrNull { it.id == id }
    return when {
        id == null -> "Not set"
        id == Start.HUB || d == null || d.online -> Start.placeName(id, devices, hubName)
        else -> "${Start.placeName(id, devices, hubName)}, offline"
    }
}

/** A folder as a row names it: its last part, "Home folder" for ~. */
fun folderLabel(cwd: String?): String = when {
    cwd == null -> "Not set"
    cwd.isBlank() || cwd == "~" || Paths.folderName(cwd).isEmpty() -> "Home folder"
    else -> Paths.folderName(cwd)
}

/** The folder chip's words, "conclave · MacBook"; compact ([QuietRowFit.PLACE_SHORT]) leaves out the hub when [place] is set. */
fun placeWords(place: String?, device: String?, deviceId: String?, level: Int): String =
    if (place != null && level >= QuietRowFit.PLACE_SHORT && deviceId == Start.HUB) place else listOfNotNull(place, device).joinToString(" · ")

// ---------------------------------------------------------------------------
// The quiet row
// ---------------------------------------------------------------------------

/** How far the quiet row's chips compact (QuietRowFit levels); FULL outside a QuietRow. */
val LocalQuietLevel = compositionLocalOf { QuietRowFit.FULL }

/**
 * The row under the box, always one line: [left] (permission mode, folder, device) and [right] (limits,
 * model, Options, ring). The row is measured at each QuietRowFit level and shown at the first that fits;
 * past them the model chip truncates (it reads [LocalQuietLevel]). [left] still scrolls if it is wider.
 */
@Composable
fun QuietRow(left: (@Composable RowScope.() -> Unit)?, right: @Composable RowScope.() -> Unit, modifier: Modifier = Modifier) {
    SubcomposeLayout(modifier.fillMaxWidth()) { c ->
        val width = c.maxWidth
        val loose = c.copy(minWidth = 0, minHeight = 0)
        // a slot per level to measure, then the chosen level again in its own slot: a measurable is measured once,
        // and plain measures, not intrinsics (some chips do not answer intrinsics)
        val parts = { slot: Any, level: Int ->
            subcompose(slot) {
                CompositionLocalProvider(LocalQuietLevel provides level) {
                    Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically) { if (left != null) left() }
                    Row(verticalAlignment = Alignment.CenterVertically, content = right)
                }
            }
        }
        // the left side scrolls, so it is measured within the width; the right side at its full words
        val natural = (0 until QuietRowFit.MEASURED).map { level ->
            val (l, r) = parts(level, level)
            l.measure(loose).width to r.measure(loose.copy(maxWidth = width * 4)).width
        }
        val level = QuietRowFit.level(natural.map { it.first + it.second }, width)
        val (l, r) = parts("show", level)
        // past the levels the model chip (weight) takes what the left leaves; the left keeps 96dp (the shield and
        // the folder's start, scrolling) so the model never drops much under its 96dp floor
        val leftWidth = natural[minOf(level, natural.lastIndex)].first
        val rp = r.measure(loose.copy(maxWidth = (width - minOf(leftWidth, 96.dp.roundToPx())).coerceIn(0, width)))
        val lp = l.measure(loose.copy(maxWidth = (width - rp.width).coerceAtLeast(0)))
        val h = maxOf(40.dp.roundToPx(), lp.height, rp.height)
        layout(width, h) {
            lp.place(0, (h - lp.height) / 2)
            rp.place(width - rp.width, (h - rp.height) / 2)
        }
    }
}

/** A word in the quiet row that opens its picker: fg-3 text and a small chevron, 40dp to touch. */
@Composable
fun QuietChip(
    text: String,
    onClickLabel: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    maxWidth: Dp = 180.dp,
    strong: Boolean = false,
    /** A small dot before the text: Same model for all work is on (the model chip). */
    marked: Boolean = false,
    /** A risky state (Bypass): red words on a red tint, never missed (design review #6). */
    danger: Boolean = false,
    /** Next look's model chip: this model's logo before the words. Null in Classic. */
    logo: String? = null,
) {
    val c = Conclave.colors
    Row(
        modifier
            .heightIn(min = 40.dp)
            .widthIn(max = maxWidth)
            .clip(RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, onClickLabel = onClickLabel, role = Role.Button, onClick = onClick)
            .padding(vertical = if (danger) 8.dp else 0.dp)
            .then(if (danger) Modifier.background(c.fault.copy(alpha = 0.14f), RoundedCornerShape(12.dp)) else Modifier)
            .padding(start = 8.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (marked) {
            Box(Modifier.size(6.dp).clip(CircleShape).background(c.signal))
            Spacer(Modifier.width(6.dp))
        }
        if (logo != null) {
            dev.conclave.app.ui.common.ModelMark(logo, size = 14.dp, brand = true)
            Spacer(Modifier.width(6.dp))
        }
        Text(
            text,
            style = ConclaveType.meta,
            color = if (danger) c.fault else if (strong) c.fg2 else c.fg3,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
        Icon(Icons.Outlined.KeyboardArrowDown, contentDescription = null, modifier = Modifier.size(14.dp), tint = if (danger) c.fault else c.fg3)
    }
}

/**
 * Next look's model chip inside the composer box (web round 2, r7 DESIGN 7.2):
 * the provider logo, the name, then the effort in fg-3 ("Astra High"), 46dp
 * high. The name truncates first; the effort always stays.
 */
@Composable
fun NextModelChip(model: String?, name: String, effort: String, onClickLabel: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, marked: Boolean = false) {
    val c = Conclave.colors
    Row(
        modifier
            .heightIn(min = 46.dp)
            .clip(RoundedCornerShape(12.dp))
            .clickable(enabled = enabled, onClickLabel = onClickLabel, role = Role.Button, onClick = onClick)
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (marked) {
            Box(Modifier.size(6.dp).clip(CircleShape).background(c.signal))
            Spacer(Modifier.width(6.dp))
        }
        if (model != null) {
            dev.conclave.app.ui.common.ModelMark(model, size = 18.dp, brand = true)
            Spacer(Modifier.width(8.dp))
        }
        val style = ConclaveType.body.copy(fontSize = 15.sp)
        Text(name, style = style.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold), color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        if (effort.isNotEmpty()) Text(" $effort", style = style.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.Medium), color = c.fg3, maxLines = 1, softWrap = false)
        Icon(Icons.Outlined.KeyboardArrowDown, contentDescription = null, modifier = Modifier.padding(start = 2.dp).size(16.dp), tint = c.fg3)
    }
}

/** A chip of the quiet row as an icon on a narrow phone: 40dp to touch, [label] for TalkBack, red on a red tint with [danger]. */
@Composable
private fun QuietIcon(icon: ImageVector, label: String, enabled: Boolean, danger: Boolean = false, strong: Boolean = false, onClick: () -> Unit) {
    val c = Conclave.colors
    Box(
        Modifier
            .size(40.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, onClickLabel = label, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.size(32.dp).then(if (danger) Modifier.background(c.fault.copy(alpha = 0.14f), RoundedCornerShape(10.dp)) else Modifier),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(18.dp), tint = if (danger) c.fault else if (strong) c.fg2 else c.fg3)
        }
    }
}

/** The permission mode at the left of the quiet row; a tap lists the four with a line each. Bypass is a red chip. */
@Composable
fun PermissionChip(value: PermissionMode, onChange: (PermissionMode) -> Unit, enabled: Boolean = true) {
    var open by remember { mutableStateOf(false) }
    if (value == PermissionMode.BYPASS && LocalQuietLevel.current >= QuietRowFit.BYPASS_ICON) {
        QuietIcon(Icons.Outlined.Shield, "Permission: Bypass", enabled, danger = true) { open = true }
    } else {
        QuietChip(permissionLabel(value), onClickLabel = "Permissions, ${permissionLabel(value)}", onClick = { open = true }, enabled = enabled, danger = value == PermissionMode.BYPASS)
    }
    if (open) {
        OptionsSheet("Permissions", onDismiss = { open = false }) {
            PermissionMode.entries.forEach { p ->
                ChoiceRow(permissionLabel(p), selected = value == p, detail = permissionDetail(p), onClick = {
                    open = false
                    onChange(p)
                })
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Effort, in the model's picker
// ---------------------------------------------------------------------------

/**
 * The Effort row on top of the model picker, one compact line (design review
 * #7): "Effort", the levels the model has (ModelInfo.effort) with the one it
 * runs at marked, and with [follow] (a session's agent) set by hand, "Reset"
 * back to the agent's level. The model's default is named for TalkBack.
 */
@Composable
fun EffortPicker(effort: ModelEffort, value: ThinkingLevel?, follow: EffortFollow?, onEffort: (ThinkingLevel?) -> Unit) {
    val c = Conclave.colors
    val levels = Effort.choices(effort)
    if (levels.isEmpty()) return
    val shown = Effort.running(value, effort, follow)
    val modelDefault = Effort.defaultOf(effort)
    Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 2.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("Effort", style = ConclaveType.meta, color = c.fg3)
        Spacer(Modifier.width(10.dp))
        Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            levels.forEach { level ->
                val word = Effort.label(level, effort)
                EffortChip(word, selected = level == shown, onClick = { onEffort(level) }, about = if (level == modelDefault) "$word, the model's default" else null)
            }
        }
        if (follow != null && value != null) {
            Text(
                "Reset",
                style = ConclaveType.meta,
                color = c.fg2,
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(onClickLabel = "Use ${follow.label}'s effort", role = Role.Button) { onEffort(null) }
                    .padding(horizontal = 8.dp, vertical = 12.dp),
            )
        }
    }
}

/** One level: an outline, the chosen one raised. Neutral ink, never violet (docs/DESIGN.md 13). [about] names it for TalkBack. */
@Composable
private fun EffortChip(label: String, selected: Boolean, onClick: () -> Unit, about: String? = null) {
    val c = Conclave.colors
    val shape = RoundedCornerShape(20.dp)
    Box(
        Modifier
            .heightIn(min = 40.dp)
            .then(if (about != null) Modifier.semantics { contentDescription = about } else Modifier)
            .clip(shape)
            .then(if (selected) Modifier.background(c.bgRaise).border(1.dp, c.edge, shape) else Modifier.border(1.dp, c.rule2, shape))
            .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = ConclaveType.button.copy(fontSize = 14.sp), color = if (selected) c.fg else c.fg3, maxLines = 1)
    }
}

// ---------------------------------------------------------------------------
// The context ring
// ---------------------------------------------------------------------------

/** A 16dp ring filled by the share of the context window in use, amber past 80%; a tap says the numbers. */
@Composable
fun ContextRing(use: ContextUse, onClick: () -> Unit, enabled: Boolean = true) {
    val c = Conclave.colors
    val track = c.rule2
    val ink = if (use.high) c.warn else c.fg3
    val share = use.share.toFloat()
    Box(
        Modifier
            .size(40.dp)
            .clip(CircleShape)
            .clickable(enabled = enabled, onClickLabel = "Show the context", role = Role.Button, onClick = onClick)
            .semantics { contentDescription = use.label },
        contentAlignment = Alignment.Center,
    ) {
        Canvas(Modifier.size(16.dp)) {
            val stroke = 1.75.dp.toPx()
            val inset = stroke / 2f
            val ring = Size(size.width - stroke, size.height - stroke)
            drawArc(color = track, startAngle = 0f, sweepAngle = 360f, useCenter = false, topLeft = Offset(inset, inset), size = ring, style = Stroke(width = stroke))
            if (share > 0f) {
                drawArc(color = ink, startAngle = -90f, sweepAngle = 360f * share, useCenter = false, topLeft = Offset(inset, inset), size = ring, style = Stroke(width = stroke, cap = StrokeCap.Round))
            }
        }
    }
}

/** What the ring stands for: the context against the window, the tokens and the cost, and Usage. */
@Composable
fun ContextSheet(use: ContextUse, onUsage: (() -> Unit)?, onDismiss: () -> Unit) {
    val c = Conclave.colors
    OptionsSheet("Context", onDismiss) {
        FactRow("Context", use.contextLine)
        if (use.session) {
            FactRow("Tokens", use.tokensLine)
            FactRow("Cost", use.costLine)
        }
        if (onUsage != null) {
            HorizontalDivider(thickness = 1.dp, color = c.rule, modifier = Modifier.padding(top = 8.dp))
            OptionRow("Usage", null, onClick = {
                onDismiss()
                onUsage()
            })
        }
    }
}

@Composable
private fun FactRow(name: String, value: String) {
    val c = Conclave.colors
    Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).padding(horizontal = 20.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(name, style = ConclaveType.body, color = c.fg3, modifier = Modifier.weight(1f))
        Text(value, style = ConclaveType.body.copy(fontFeatureSettings = "tnum"), color = c.fg)
    }
}

// ---------------------------------------------------------------------------
// "/" and "+"
// ---------------------------------------------------------------------------

/** The box over the field that the "/" and "@" menus list in: about half the screen at most, then it scrolls (web Composer.tsx). */
@Composable
private fun MenuBox(label: String, content: @Composable () -> Unit) {
    val c = Conclave.colors
    val shape = RoundedCornerShape(16.dp)
    // half of what the keyboard leaves, so a long list never runs under the top bar
    val density = LocalDensity.current
    val ime = with(density) { androidx.compose.foundation.layout.WindowInsets.ime.getBottom(density).toDp() }
    val max = (LocalConfiguration.current.screenHeightDp.dp - ime) * 0.48f
    Column(
        Modifier
            .fillMaxWidth()
            .padding(bottom = 6.dp)
            .clip(shape)
            .background(c.bgRaise)
            .border(1.dp, c.rule2, shape)
            .heightIn(max = max)
            .verticalScroll(rememberScrollState())
            .semantics { contentDescription = label }
            .padding(vertical = 4.dp),
    ) { content() }
}

@Composable
private fun MenuRow(label: String, onClick: () -> Unit, content: @Composable RowScope.() -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 44.dp)
            .clickable(onClickLabel = label, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}

/**
 * The "/" menu (web chat/Composer.tsx): a heading over each section
 * (Commands, Skills, Custom) when [headings], "Show 19 more commands" on
 * the more row, the argument hint and where a skill comes from. A tap picks.
 */
@Composable
fun SlashMenu(matches: List<SlashItem>, onPick: (SlashItem) -> Unit, headings: Boolean = true) {
    val c = Conclave.colors
    MenuBox("Commands") {
        matches.forEachIndexed { i, s ->
            // a chat's list (no headings) still heads its skills, as the web does
            if ((headings || s.section != SlashSection.COMMANDS) && (i == 0 || matches[i - 1].section != s.section)) {
                if (i > 0) HorizontalDivider(thickness = 1.dp, color = c.rule, modifier = Modifier.padding(top = 4.dp))
                Text(s.section.words, style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(start = 14.dp, end = 14.dp, top = if (i == 0) 4.dp else 8.dp, bottom = 2.dp))
            }
            val more = s.more
            MenuRow(if (more != null) "Show $more more commands" else "Use /${s.name}", onClick = { onPick(s) }) {
                if (more != null) {
                    Text("Show $more more commands", style = ConclaveType.body, color = c.fg2, maxLines = 1)
                    if (s.description.isNotEmpty()) {
                        Spacer(Modifier.width(10.dp))
                        Text(s.description, style = CodeStyle.copy(fontSize = 13.sp), color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    }
                } else {
                    Text("/" + s.name, style = CodeStyle.copy(fontSize = 14.sp), color = c.fg, maxLines = 1)
                    // phones leave out the argument hint and the source, as the web does
                    if (s.description.isNotEmpty()) {
                        Spacer(Modifier.width(10.dp))
                        Text(s.description, style = ConclaveType.meta, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    }
                }
            }
        }
    }
}

/**
 * The device row of the "@" menu and the folder pickers (web DeviceFiles.tsx
 * DeviceRow): [current] first, then the others by name, each with its dot;
 * an offline one is greyed and cannot be picked. Shown with two
 * or more devices; phones never list files, so they are left out.
 */
@Composable
fun DeviceRow(devices: List<Device>, current: String?, value: String?, onPick: (String) -> Unit) {
    val c = Conclave.colors
    val list = Slash.deviceOrder(devices.filter { !Locations.isPhone(it) }, current)
    if (list.size < 2) return
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp, vertical = 2.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        list.forEach { d ->
            val on = d.id == value
            // the session's own device is "here" (web DeviceRow); the hub only when the session runs on it
            val name = d.name.ifBlank { d.id } + if (d.id == current) " (here)" else ""
            Row(
                Modifier
                    .heightIn(min = 36.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (on) c.bgHover else c.bgRaise)
                    .selectable(selected = on, enabled = d.online, role = Role.Tab, onClick = { onPick(d.id) })
                    .semantics { if (!d.online) contentDescription = "$name is offline" }
                    .padding(horizontal = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(6.dp).clip(CircleShape).background(if (d.online) c.ok else c.fg4))
                Spacer(Modifier.width(6.dp))
                Text(name, style = ConclaveType.meta, color = if (on) c.fg else c.fg3, maxLines = 1, modifier = Modifier.then(if (d.online) Modifier else Modifier.alpha(0.5f)))
            }
        }
    }
}

/**
 * "@" files: the path inside the session's folder, a "/" after a folder, a
 * file's size. [top] goes over the rows (the device row); [empty] says why
 * there are none; [attach] marks files that are read and attached (another device).
 */
@Composable
fun FileMenu(files: List<FileEntry>, cwd: String?, onPick: (FileEntry) -> Unit, top: @Composable () -> Unit = {}, empty: String? = null, attach: Boolean = false) {
    val c = Conclave.colors
    MenuBox("Files") {
        top()
        if (files.isEmpty() && empty != null) Text(empty, style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp))
        files.forEach { f ->
            val shown = Slash.relPath(f.path, cwd) + if (f.type == "dir") "/" else ""
            val attaches = attach && f.type == "file"
            MenuRow(if (attaches) "Attach $shown" else "Insert $shown", onClick = { onPick(f) }) {
                Text(shown, style = CodeStyle.copy(fontSize = 14.sp), color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                val size = f.size
                if (f.type == "file" && size != null) Text(sizeLabel(size), style = ConclaveType.metaNum, color = c.fg3, maxLines = 1, modifier = Modifier.padding(start = 8.dp))
                if (attaches) Text("attach", style = ConclaveType.meta, color = c.fg3, maxLines = 1, modifier = Modifier.padding(start = 8.dp))
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Options beside the model: style, agent and memory in one chip (web ComposerParts.tsx OptionsChip)
// ---------------------------------------------------------------------------

/** The style part of Options: the session mode, and Ultra where the session takes it ([onUltra]). */
class StyleOption(val mode: SessionMode, val onMode: (SessionMode) -> Unit, val ultra: Boolean = false, val onUltra: ((Boolean) -> Unit)? = null)

/** The agent part of Options: the ones offered here, the default first (Code: coder, then the custom ones), each with its line. */
class AgentOption(val value: String?, val agents: List<Pair<String, String?>>, val onChange: (String) -> Unit)

/** The memory part of Options: Use and save, Use only, Off. */
class MemoryOption(val value: MemoryMode, val onChange: (MemoryMode) -> Unit)

/** Web search for this chat, on or off: a row in Options, and "No web" on the chip while off. */
class WebOption(val on: Boolean, val onChange: (Boolean) -> Unit)

/**
 * The conversation's switches, in Options since they left the model picker
 * (design review #7). Same model for all work and Security show only with
 * their handler (a conversation that exists); Cyber access only where the
 * model takes a program ([cyberChoices]: Default, then the programs).
 */
class TurnOption(
    val cyberChoices: List<String?> = emptyList(),
    val cyber: String? = null,
    val onCyber: (String?) -> Unit = {},
    val sameModel: Boolean = false,
    val onSameModel: ((Boolean) -> Unit)? = null,
    val security: Boolean = false,
    val onSecurity: ((Boolean) -> Unit)? = null,
) {
    val offered: Boolean get() = cyberChoices.isNotEmpty() || onSameModel != null || onSecurity != null
}

/**
 * "Options" (design review #6): one chip in place of the agent, style and
 * memory chips. Its sheet: Working style (Agent, Chat, Plan, then a "More
 * styles" fold with Jury, Debate, Loop and Ultra, design review #4), the
 * agent, memory, then the conversation's switches ([turn]: Same model for
 * all work, Security, Cyber access; design review #7). The chip says
 * "Options" at the defaults, else the first change ("No memory" first), any
 * risky one (Security), and how many more. The fold starts open while one of
 * those is on; a toggle by hand lasts until the sheet closes.
 */
@Composable
fun OptionsChip(style: StyleOption? = null, agent: AgentOption? = null, memory: MemoryOption? = null, enabled: Boolean = true, turn: TurnOption? = null, web: WebOption? = null) {
    if (style == null && agent == null && memory == null && web == null && turn?.offered != true) return
    val c = Conclave.colors
    var open by remember { mutableStateOf(false) }
    var fold by remember { mutableStateOf<Boolean?>(null) }
    val memoryWord = memory?.value?.takeIf { it != MemoryMode.SAVE }?.let(::memoryWords)
    val changes = SessionModes.optionsChanges(
        style?.mode, style?.ultra == true, style?.onUltra != null, agent?.value, agent?.agents?.firstOrNull()?.first, memoryWord,
        security = turn?.onSecurity != null && turn.security,
        sameModel = turn?.onSameModel != null && turn.sameModel,
        cyber = turn?.cyber?.takeIf { turn.cyberChoices.isNotEmpty() }?.let { CyberAccess.label(it) },
    ) + listOfNotNull(if (web != null && !web.on) "No web" else null) // web search off shows on the chip (web ComposerParts)
    val close = {
        open = false
        fold = null
    }
    if (LocalQuietLevel.current >= QuietRowFit.OPTIONS_ICON) {
        QuietIcon(Icons.Outlined.Tune, "Options", enabled, strong = changes.isNotEmpty()) { open = true }
    } else {
        QuietChip(
            SessionModes.optionsWords(changes),
            onClickLabel = "Options, " + changes.ifEmpty { listOf("all at their defaults") }.joinToString(", "),
            onClick = { open = true },
            enabled = enabled,
            strong = changes.isNotEmpty(),
            maxWidth = 120.dp,
        )
    }
    if (!open) return
    OptionsSheet("Options", onDismiss = close) {
        // a heading per part, with a rule over it after the first
        val section: @Composable (String, Boolean) -> Unit = { title, rule ->
            if (rule) HorizontalDivider(thickness = 1.dp, color = c.rule, modifier = Modifier.padding(top = 6.dp))
            Text(title, style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 4.dp))
        }
        if (style != null) {
            val more = fold ?: SessionModes.moreOpen(style.mode, style.ultra, style.onUltra != null)
            val row: @Composable (SessionMode) -> Unit = { m ->
                ChoiceRow(SessionModes.label(m), selected = m == style.mode, detail = SessionModes.detail(m), onClick = {
                    close()
                    if (m != style.mode) style.onMode(m)
                })
            }
            section(SessionModes.HEADING, false)
            SessionModes.EVERYDAY.forEach { row(it) }
            HorizontalDivider(thickness = 1.dp, color = c.rule, modifier = Modifier.padding(top = 6.dp))
            Row(
                Modifier.fillMaxWidth().clickable(onClickLabel = if (more) "Hide more styles" else "Show more styles") { fold = !more }.heightIn(min = 48.dp).padding(horizontal = 20.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(SessionModes.MORE, style = ConclaveType.body, color = c.fg2, modifier = Modifier.weight(1f))
                Icon(Icons.Outlined.KeyboardArrowDown, contentDescription = null, modifier = Modifier.size(18.dp).rotate(if (more) 180f else 0f), tint = c.fg3)
            }
            if (more) {
                SessionModes.MORE_STYLES.forEach { row(it) }
                // Ultra off keeps the fold open under the row just used
                val onUltra = style.onUltra
                if (onUltra != null) SwitchRow("Ultra", ULTRA_LINE, style.ultra) { on ->
                    fold = true
                    onUltra(on)
                }
            }
        }
        if (agent != null) {
            section("Agent", style != null)
            agent.agents.forEach { (name, detail) ->
                ChoiceRow(name, selected = name == agent.value, detail = detail, onClick = {
                    close()
                    if (name != agent.value) agent.onChange(name)
                })
            }
        }
        if (memory != null) {
            section("Memory", style != null || agent != null)
            MemoryMode.entries.forEach { m ->
                ChoiceRow(m.label, selected = m == memory.value, detail = m.detail, onClick = {
                    close()
                    if (m != memory.value) memory.onChange(m)
                })
            }
        }
        val same = turn?.onSameModel
        val sec = turn?.onSecurity
        if (same != null || sec != null || web != null) {
            section("This conversation", style != null || agent != null || memory != null)
            if (web != null) SwitchRow("Search the web", WEB_HELP, web.on, web.onChange)
            if (same != null) SwitchRow("Same model for all work", SAME_MODEL_HELP, turn.sameModel, same)
            if (sec != null) SwitchRow("Security", SECURITY_HELP, turn.security, sec)
        }
        if (turn != null && turn.cyberChoices.isNotEmpty()) {
            section("Cyber access", true)
            turn.cyberChoices.forEach { p ->
                ChoiceRow(CyberAccess.label(p), selected = p == turn.cyber, onClick = {
                    close()
                    if (p != turn.cyber) turn.onCyber(p)
                })
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Sheet rows
// ---------------------------------------------------------------------------

/** A sheet of the composer's choices, with its title; rows go in [content]. */
@Composable
fun OptionsSheet(title: String, onDismiss: () -> Unit, content: @Composable () -> Unit) {
    val c = Conclave.colors
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = state, containerColor = c.bgRaise) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(bottom = 12.dp)) {
            Text(title, style = ConclaveType.title, color = c.fg, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
            content()
        }
    }
}

/** A row of the options sheet: its name, the value on the right and a chevron. */
@Composable
fun OptionRow(title: String, value: String?, onClick: () -> Unit, valueContent: (@Composable () -> Unit)? = null) {
    val c = Conclave.colors
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).heightIn(min = 52.dp).padding(horizontal = 20.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, style = ConclaveType.rowTitle, color = c.fg, modifier = Modifier.weight(1f))
        when {
            valueContent != null -> valueContent()
            value != null -> Text(value, style = ConclaveType.body, color = c.fg2, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 200.dp))
        }
        Spacer(Modifier.width(8.dp))
        Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, modifier = Modifier.size(16.dp), tint = c.fg3)
    }
}

/** A row with a check on the chosen one. */
@Composable
fun ChoiceRow(label: String, selected: Boolean, onClick: () -> Unit, detail: String? = null) {
    val c = Conclave.colors
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).heightIn(min = 48.dp).padding(horizontal = 20.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(label, style = ConclaveType.body, color = if (selected) c.fg else c.fg2)
            if (detail != null) Text(detail, style = ConclaveType.meta, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (selected) Icon(Icons.Filled.Check, contentDescription = "Selected", modifier = Modifier.size(16.dp), tint = c.fg)
    }
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------

/**
 * The files over the field (docs/design/CHAT-AND-MOTION.md 2.5; the web's
 * ComposerParts.tsx AttachmentStrip): one row of chips, left to right, that
 * scrolls sideways at a fixed height, so the field stays on screen with any
 * number of files. A picture is a thumbnail,
 * another file its name and size; each has an x. Once the row scrolls,
 * "7 files" sits at its right.
 */
@Composable
fun AttachmentStrip(files: List<Attachment>, onRemove: (Attachment) -> Unit, modifier: Modifier = Modifier) {
    if (files.isEmpty()) return
    val c = Conclave.colors
    val scroll = rememberScrollState()
    // a file just added comes into view at the end of the row
    val seen = remember { intArrayOf(files.size) }
    LaunchedEffect(files.size) {
        if (files.size > seen[0]) {
            withFrameNanos { }
            scroll.scrollTo(scroll.maxValue)
        }
        seen[0] = files.size
    }
    Row(modifier.fillMaxWidth().height(STRIP_HEIGHT), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).horizontalScroll(scroll).semantics { contentDescription = "Attachments, ${Attach.filesWord(files.size)}" },
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            files.forEach { a -> AttachmentChip(a, onRemove = { onRemove(a) }) }
        }
        if (scroll.maxValue > 0) {
            Text(Attach.filesWord(files.size), style = ConclaveType.metaNum, color = c.fg3, maxLines = 1, modifier = Modifier.padding(start = 8.dp))
        }
    }
}

/** The strip's height: one row of 48dp chips and room for an x on a thumbnail's corner. */
val STRIP_HEIGHT = 60.dp

/** One file in the strip: a 48dp thumbnail for a picture, else its icon, name and size; an x to take it off. */
@Composable
private fun AttachmentChip(a: Attachment, onRemove: () -> Unit) {
    val c = Conclave.colors
    val image = a.mediaType.startsWith("image/")
    val target = with(LocalDensity.current) { 96.dp.roundToPx() }
    val bitmap by produceState<ImageBitmap?>(null, a.data, target) {
        val data = a.data
        // decoded off the main thread at about the size it shows (Reply.kt)
        value = if (!image || data == null) null else withContext(Dispatchers.Default) { decodeScaled(data, target) }
    }
    val name = a.name ?: a.mediaType
    val shape = RoundedCornerShape(8.dp)
    Box {
        val b = bitmap
        if (b != null) {
            Image(b, contentDescription = name, contentScale = ContentScale.Crop, modifier = Modifier.size(48.dp).clip(shape).border(1.dp, c.rule, shape))
        } else {
            Row(
                Modifier.heightIn(min = 48.dp).widthIn(max = 200.dp).clip(shape).background(c.bgRaise).border(1.dp, c.rule, shape).padding(start = 10.dp, end = 34.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(if (Attach.isZip(a.mediaType, a.name)) Icons.Outlined.FolderZip else Icons.Outlined.Description, contentDescription = null, modifier = Modifier.size(16.dp), tint = c.fg3)
                Spacer(Modifier.width(8.dp))
                Column(Modifier.weight(1f, fill = false)) {
                    Text(name, style = ConclaveType.meta, color = c.fg2, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(sizeLabel(Attach.sizeOf(a)), style = ConclaveType.metaNum, color = c.fg3, maxLines = 1)
                }
            }
        }
        // the x: 20dp to see, 32dp to touch, in the thumbnail's corner or at the chip's end
        Box(
            Modifier
                .align(if (b != null) Alignment.TopEnd else Alignment.CenterEnd)
                .size(32.dp)
                .clip(CircleShape)
                .clickable(onClickLabel = "Remove $name", role = Role.Button, onClick = onRemove),
            contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.size(20.dp).clip(CircleShape).background(c.bgRaise).border(1.dp, c.rule, CircleShape), contentAlignment = Alignment.Center) {
                Icon(Icons.Outlined.Close, contentDescription = "Remove $name", modifier = Modifier.size(12.dp), tint = c.fg3)
            }
        }
    }
}

/** "1.2 MB", "340 KB", "12 B". */
fun sizeLabel(bytes: Long): String = when {
    bytes >= 1_000_000 -> String.format(java.util.Locale.US, "%.1f MB", bytes / 1_000_000.0)
    bytes >= 1_000 -> "${bytes / 1_000} KB"
    else -> "$bytes B"
}

/** A group label inside the sheet ("Effort", "Permission"). */
@Composable
fun OptionLabel(text: String) {
    Text(text, style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = 4.dp))
}

@Composable
fun SwitchRow(title: String, help: String?, checked: Boolean, onChange: (Boolean) -> Unit) = SwitchRow(title, help, checked, true, onChange)

/** [enabled] false: greyed, [help] says why. */
@Composable
fun SwitchRow(title: String, help: String?, checked: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    val c = Conclave.colors
    Row(
        Modifier.fillMaxWidth().clickable(enabled = enabled) { onChange(!checked) }.heightIn(min = 52.dp).padding(horizontal = 20.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = ConclaveType.rowTitle, color = if (enabled) c.fg else c.fg3)
            if (help != null) Text(help, style = ConclaveType.meta, color = c.fg3)
        }
        Spacer(Modifier.width(12.dp))
        Switch(checked = checked, onCheckedChange = onChange, enabled = enabled)
    }
}
