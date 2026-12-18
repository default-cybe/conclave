package dev.conclave.app.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Chat
import androidx.compose.material.icons.outlined.AccountTree
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.outlined.Terminal
import androidx.compose.material.icons.outlined.VerifiedUser
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import androidx.compose.runtime.rememberCoroutineScope
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.conversation.LocalOpenSession
import dev.conclave.app.ui.theme.LocalNext
import dev.conclave.client.logic.Drawer
import dev.conclave.client.logic.Start
import dev.conclave.client.logic.StartMode
import dev.conclave.client.model.Session
import kotlinx.coroutines.launch

/** The one Assistant chat: the listed home thread, else the hub's (made on the first ask); null on a hub without it. */
internal suspend fun assistantHome(hub: HubRepository): Session? =
    Drawer.homeOf(hub.sessions.value) ?: runCatching { hub.api { it.assistantHome() } }.getOrNull()?.also { hub.putSession(it) }

/** The compact switch's glyphs (web ModeSwitch MODE_ICONS). */
private fun iconOf(m: StartMode): ImageVector = when (m) {
    StartMode.CHAT -> Icons.AutoMirrored.Outlined.Chat
    StartMode.ASSISTANT -> Icons.Outlined.Event
    StartMode.CODE -> Icons.Outlined.Terminal
    StartMode.SECURITY -> Icons.Outlined.VerifiedUser
}

/**
 * Chat, Assistant, Code, Security, Canvas (docs/DESIGN.md 15, web
 * features/home/ModeSwitch.tsx). On a phone it is a row of tabs, an icon
 * over a word each (only the open one's word when they do not all fit);
 * [compact] (the tablet's panel and its folded strip, [vertical]) is a row of
 * icon buttons, the open one raised. Security and Canvas are left out when they
 * are off in Settings, unless one is in use; More modes then opens Settings
 * ([onMore]). Canvas starts no conversation: [onCanvas] opens its list, and
 * [canvas] says it is the one open.
 */
@Composable
fun ModeSwitch(
    mode: StartMode,
    onChange: (StartMode) -> Unit,
    modifier: Modifier = Modifier,
    canvas: Boolean = false,
    onCanvas: (() -> Unit)? = null,
    onMore: (() -> Unit)? = null,
    compact: Boolean = false,
    vertical: Boolean = false,
) {
    val hub = LocalAppContainer.current.hub
    val me by hub.me.collectAsStateWithLifecycle()
    val prefs = me?.preferences
    // Next look: Assistant is one chat, so picking it opens that chat where something can open it (web openAssistantChat)
    val open = LocalOpenSession.current
    val scope = rememberCoroutineScope()
    val pick: (StartMode) -> Unit = if (LocalNext.current == null || open == null) onChange else { m ->
        onChange(m)
        if (m == StartMode.ASSISTANT) scope.launch { assistantHome(hub)?.let { open(it.id) } }
    }
    val modes = Start.shownModes(prefs, if (canvas) null else mode)
    val showCanvas = onCanvas != null && (Start.modeOn(prefs, "canvas") || canvas)
    val more = onMore != null && Start.moreModes(prefs)
    if (compact) {
        CompactSwitch(mode, canvas, modes, showCanvas, more, pick, onCanvas, onMore, vertical, modifier)
    } else {
        ModeTabs(mode, canvas, modes, showCanvas, more, pick, onCanvas, onMore, modifier)
    }
}

@Composable
private fun CompactSwitch(
    mode: StartMode,
    canvas: Boolean,
    modes: List<StartMode>,
    showCanvas: Boolean,
    more: Boolean,
    onChange: (StartMode) -> Unit,
    onCanvas: (() -> Unit)?,
    onMore: (() -> Unit)?,
    vertical: Boolean,
    modifier: Modifier,
) {
    val c = Conclave.colors
    val shape = RoundedCornerShape(12.dp)
    val buttons: @Composable () -> Unit = {
        modes.forEach { m -> IconChoice(iconOf(m), "${m.label}. ${m.detail}", on = !canvas && m == mode) { onChange(m) } }
        if (showCanvas) IconChoice(Icons.Outlined.AccountTree, "Canvas. ${Start.CANVAS_DETAIL}", on = canvas) { onCanvas?.invoke() }
        if (more) IconChoice(Icons.Outlined.Add, "More modes. Turn on Security, Canvas or Meetings.", on = false, radio = false) { onMore?.invoke() }
    }
    val m = modifier.clip(shape).background(c.surface2).padding(2.dp).selectableGroup()
    if (vertical) Column(m, verticalArrangement = Arrangement.spacedBy(2.dp)) { buttons() } else Row(m, horizontalArrangement = Arrangement.spacedBy(2.dp)) { buttons() }
}

@Composable
private fun IconChoice(icon: ImageVector, words: String, on: Boolean, radio: Boolean = true, onClick: () -> Unit) {
    val c = Conclave.colors
    val shape = RoundedCornerShape(10.dp)
    val base = Modifier.size(40.dp).clip(shape)
    Box(
        (if (on) base.background(c.bgRaise).border(1.dp, c.rule, shape) else base)
            .then(if (radio) Modifier.selectable(selected = on, role = Role.RadioButton, onClick = onClick) else Modifier.clickable(role = Role.Button, onClick = onClick))
            .semantics { contentDescription = words },
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = null, tint = if (on) c.fg else c.fg3, modifier = Modifier.size(20.dp))
    }
}

/** The phone panel's tabs (web sidebar icon row, Android before #561): every mode in view, one tap to switch. */
@Composable
private fun ModeTabs(
    mode: StartMode,
    canvas: Boolean,
    modes: List<StartMode>,
    showCanvas: Boolean,
    more: Boolean,
    onChange: (StartMode) -> Unit,
    onCanvas: (() -> Unit)?,
    onMore: (() -> Unit)?,
    modifier: Modifier,
) {
    val c = Conclave.colors
    val count = modes.size + (if (showCanvas) 1 else 0) + (if (more) 1 else 0)
    BoxWithConstraints(modifier) {
        // a word under every icon needs about 60dp a tab ("Assistant"); narrower, only the open tab keeps its word
        val words = maxWidth / count >= 60.dp
        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(c.surface2).padding(2.dp).selectableGroup()) {
            modes.forEach { m ->
                val on = !canvas && m == mode
                Tab(iconOf(m), m.label, "${m.label}. ${m.detail}", on, words) { onChange(m) }
            }
            if (showCanvas) Tab(Icons.Outlined.AccountTree, "Canvas", "Canvas. ${Start.CANVAS_DETAIL}", canvas, words) { onCanvas?.invoke() }
            if (more) Tab(Icons.Outlined.Add, "More", "More modes. Turn on Security, Canvas or Meetings.", on = false, words = words, radio = false) { onMore?.invoke() }
        }
    }
}

@Composable
private fun RowScope.Tab(
    icon: ImageVector,
    label: String,
    says: String,
    on: Boolean,
    words: Boolean,
    radio: Boolean = true,
    onClick: () -> Unit,
) {
    val c = Conclave.colors
    val shape = RoundedCornerShape(10.dp)
    // 1.4: the open tab's word fits, and six tabs in a 360dp phone's panel stay 44dp wide
    val base = Modifier.weight(if (on && !words) 1.4f else 1f).heightIn(min = 48.dp).clip(shape)
    Column(
        (if (on) base.background(c.bgRaise).border(1.dp, c.rule, shape) else base)
            .then(if (radio) Modifier.selectable(selected = on, role = Role.RadioButton, onClick = onClick) else Modifier.clickable(role = Role.Button, onClick = onClick))
            .semantics { contentDescription = says }
            .padding(vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(icon, contentDescription = null, tint = if (on) c.fg else c.fg3, modifier = Modifier.size(20.dp))
        if (words || on) Text(
            label,
            style = ConclaveType.meta.copy(fontSize = 11.sp, lineHeight = 14.sp),
            color = if (on) c.fg else c.fg3,
            maxLines = 1,
            softWrap = false,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.clearAndSetSemantics {},
        )
    }
}
