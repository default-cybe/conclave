package dev.conclave.app.ui.settings

import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.data.HubRepository
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveColors
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.app.ui.theme.DarkTokens
import dev.conclave.app.ui.theme.LightTokens
import dev.conclave.app.ui.theme.nextSwatch
import dev.conclave.app.ui.theme.nextTokens
import dev.conclave.client.logic.NextLook
import dev.conclave.client.model.MePatch
import dev.conclave.client.model.NextPrefs
import dev.conclave.client.updateMe
import kotlinx.coroutines.launch

/**
 * Settings, Appearance, Next look (web features/next/settings/NextLookGroup):
 * only for the account the hub opens Next to, so everyone else sees nothing.
 * Off to on asks once (Go next gen); the theme then morphs (Theme.kt morphed).
 */
@Composable
internal fun NextLookGroup() {
    val hub = LocalAppContainer.current.hub
    val me by hub.me.collectAsStateWithLifecycle()
    if (!NextLook.allowed(me)) return
    val prefs = NextLook.prefs(me)
    val on = prefs.look == "next"
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var asking by remember { mutableStateOf(false) }
    fun save(p: NextPrefs) = scope.launch {
        saveNext(hub, p)?.let { Toast.makeText(context, "Could not save: $it", Toast.LENGTH_LONG).show() }
    }

    Group("Next look")
    ToggleRow("Next look", NextLook.LOOK_HELP, checked = on, onChange = { v ->
        if (v) {
            asking = true
        } else {
            save(prefs.copy(look = "classic"))
        }
    })
    if (on) {
        // a hub with theme packs sends next.pack: picking a palette picks its built-in pack too (r8 DESIGN 4.1)
        PaletteRow(prefs.theme) { save(prefs.copy(theme = it, pack = if (prefs.pack != null) it else null)) }
        val pack by hub.nextPack.collectAsStateWithLifecycle()
        val custom = prefs.pack?.takeIf { it != prefs.theme }
        if (custom != null) Text(
            "Theme pack: ${pack?.takeIf { it.id == custom }?.name ?: custom}. Edit packs in Settings on the web or desktop app; pick a palette to leave it.",
            style = ConclaveType.meta, color = Conclave.colors.fg3, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
        )
        ToggleRow("Adaptive accent", NextLook.ADAPTIVE_HELP, checked = prefs.adaptive, onChange = { save(prefs.copy(adaptive = it)) })
    }
    if (asking) GoNextGenDialog(prefs.theme, onGo = {
        asking = false
        save(prefs.copy(look = "next"))
    }, onDismiss = { asking = false })
}

/** On screen at once (the morph starts), then on the hub; a refusal puts the old prefs back. Returns the error words, or null. */
private suspend fun saveNext(hub: HubRepository, p: NextPrefs): String? {
    val before = hub.me.value ?: return "not signed in"
    hub.me.value = before.copy(preferences = before.preferences.copy(next = p))
    return runCatching { hub.api { it.updateMe(MePatch(next = p)) } }.exceptionOrNull()?.let {
        hub.me.value = before
        it.message ?: "the hub said no"
    }
}

/** The palettes as swatches, Purple Magenta and Classic Black first: the page with the accent as a dot. */
@Composable
private fun PaletteRow(chosen: String, onPick: (String) -> Unit) {
    val c = Conclave.colors
    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 8.dp)) {
        Text("Palette", style = ConclaveType.body, color = c.fg)
        Text("Light or dark still follows Theme.", style = ConclaveType.meta, color = c.fg3)
        Row(Modifier.padding(top = 8.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            NextLook.PALETTES.forEach { (id, label) ->
                val (page, base) = nextSwatch(id, c.dark)
                val picked = id == chosen
                Column(
                    Modifier.clip(RoundedCornerShape(10.dp)).selectable(selected = picked, role = Role.RadioButton) { onPick(id) }.padding(4.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Box(
                        Modifier.size(40.dp).clip(CircleShape).background(page).border(if (picked) 2.dp else 1.dp, if (picked) c.signal else c.rule, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) { Box(Modifier.size(14.dp).clip(CircleShape).background(base)) }
                    Text(label, style = ConclaveType.micro, color = if (picked) c.fg else c.fg3, modifier = Modifier.padding(top = 4.dp))
                }
            }
        }
    }
}

/** "Go next gen": the one moment the switch is explained, with Classic and Next side by side. */
@Composable
private fun GoNextGenDialog(palette: String, onGo: () -> Unit, onDismiss: () -> Unit) {
    val c = Conclave.colors
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Next look") },
        text = {
            Column {
                Row(Modifier.fillMaxWidth().height(96.dp).clip(RoundedCornerShape(12.dp)).border(1.dp, c.rule, RoundedCornerShape(12.dp))) {
                    Preview(if (c.dark) DarkTokens else LightTokens, "Classic", Modifier.weight(1f))
                    Preview(nextTokens(NextLook.palette(palette), c.dark), "Next", Modifier.weight(1f))
                }
                Text(NextLook.GO_WORDS, style = ConclaveType.body, color = c.fg2, modifier = Modifier.padding(top = 12.dp))
            }
        },
        confirmButton = { TextButton(onClick = onGo) { Text("Go next gen") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Not now") } },
    )
}

/** Half of the preview: a page in [t]'s colours with three lines and an accent. */
@Composable
private fun Preview(t: ConclaveColors, label: String, modifier: Modifier) {
    Column(modifier.background(t.bg).padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, style = ConclaveType.micro, color = t.fg3)
        Bar(t.fg, 0.8f)
        Bar(t.fg3, 0.6f)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(8.dp).clip(CircleShape).background(t.signal))
            Box(Modifier.width(6.dp))
            Bar(t.rule2, 0.5f)
        }
    }
}

@Composable
private fun Bar(color: Color, part: Float) {
    Box(Modifier.fillMaxWidth(part).height(6.dp).clip(RoundedCornerShape(3.dp)).background(color))
}
