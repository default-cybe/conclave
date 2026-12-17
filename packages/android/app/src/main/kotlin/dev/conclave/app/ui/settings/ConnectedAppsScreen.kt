package dev.conclave.app.ui.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.common.rememberNow
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.client.connectedApps
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.missingRoute
import dev.conclave.client.model.ConnectedApp
import dev.conclave.client.revokeConnectedApp
import kotlinx.coroutines.launch

/** Short words for what an app may do (web settings/apps.tsx SHORT). */
private val CAN = mapOf("memory:read" to "read memory", "memory:write" to "save and forget memories", "chats:read" to "search chats")

/**
 * Settings, Connected apps (web settings/apps.tsx, iOS ConnectedAppsView):
 * the apps that reach this account's memory through /mcp, and Revoke.
 */
@Composable
fun ConnectedAppsScreen(onBack: () -> Unit) {
    val hub = LocalAppContainer.current.hub
    val scope = rememberCoroutineScope()
    val snackbar = rememberToasts()
    val now by rememberNow(60_000)
    var apps by remember { mutableStateOf<List<ConnectedApp>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var revoking by remember { mutableStateOf<ConnectedApp?>(null) }

    suspend fun load() {
        try {
            apps = hub.api { it.connectedApps() }
            error = null
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            error = if (missingRoute(e)) "This hub has no connected apps yet. Update the hub to use them." else errorText(e)
        }
    }
    LaunchedEffect(Unit) { load() }

    Scaffold(topBar = { TopBar("Connected apps", onBack = onBack) }, snackbarHost = { ToastHost(snackbar) }, containerColor = Conclave.colors.bg) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            Group("Apps", first = true)
            Note("They reach your memory through /mcp with their own sign in. Each one can only do what you allowed.")
            val list = apps
            when {
                error != null -> Note(error!!, Conclave.colors.fault)
                list == null -> Note("Loading.")
                list.isEmpty() -> Note("No apps yet. Add Conclave as a connector in claude.ai or ChatGPT, then allow it on the Conclave page that opens.")
                else -> list.forEach { a ->
                    val can = a.scopes.joinToString(", ") { CAN[it.id] ?: it.label }
                    val used = a.lastUsedAt?.let { "used ${Format.relative(it, now)}" } ?: "not used yet"
                    NavRow("${a.name} · ${a.host}", "Can $can. ${used.replaceFirstChar { it.uppercase() }}. Tap to revoke.", chevron = false, onClick = { revoking = a })
                }
            }
        }
    }

    revoking?.let { a ->
        ConfirmDialog(
            title = "Revoke ${a.name}?",
            text = "It loses access to your memory right away. To use it again, connect it again from ${a.host}.",
            confirmLabel = "Revoke",
            destructive = true,
            onConfirm = {
                revoking = null
                scope.launch {
                    try {
                        hub.api { it.revokeConnectedApp(a.id) }
                        snackbar.showSnackbar("${a.name} revoked.")
                    } catch (e: Exception) {
                        snackbar.showSnackbar(errorText(e))
                    }
                    load()
                }
            },
            onDismiss = { revoking = null },
        )
    }
}
