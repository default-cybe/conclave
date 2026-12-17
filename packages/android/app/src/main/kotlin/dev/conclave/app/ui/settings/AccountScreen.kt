@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.settings

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.conclave.app.ui.common.ConfirmDialog
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.TopBar
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.motion.ToastHost
import dev.conclave.app.ui.motion.rememberToasts
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.PeopleWords
import dev.conclave.client.logic.SignIns
import dev.conclave.client.model.AppDto
import dev.conclave.client.me
import dev.conclave.client.model.AccountUsage
import dev.conclave.client.model.Device
import dev.conclave.client.myUsage
import dev.conclave.client.removeAvatar
import dev.conclave.client.setAvatar
import dev.conclave.client.updateProfile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Settings, Your account (everyone's; web settings/people.tsx
 * YourAccountSection): picture, display name, sign-in name and email; a
 * member's own password, the owner's in Remote access; a member's defaults
 * and disk; this week's and month's usage; your computers with Unpair.
 */
@Composable
fun AccountScreen(onBack: () -> Unit, onOpenRemote: () -> Unit, onOpenDefaults: () -> Unit) {
    val container = LocalAppContainer.current
    val hub = container.hub
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snackbar = rememberToasts()
    val me by hub.me.collectAsStateWithLifecycle()
    val devices by hub.devices.collectAsStateWithLifecycle()
    val c = Conclave.colors
    var usage by remember { mutableStateOf<AccountUsage?>(null) }
    LaunchedEffect(Unit) { usage = runCatching { hub.api { it.myUsage() } }.getOrNull() }
    var busy by remember { mutableStateOf<String?>(null) }
    var ending by remember { mutableStateOf<Device?>(null) }
    var apps by remember { mutableStateOf<List<AppDto>>(emptyList()) }
    var revoking by remember { mutableStateOf<AppDto?>(null) }
    var leaving by remember { mutableStateOf(false) }
    val saved by hub.saved.collectAsStateWithLifecycle()
    val clientId = LocalAppContainer.current.settings.state.collectAsStateWithLifecycle().value?.clientId
    LaunchedEffect(Unit) {
        hub.loadSaved()
        apps = runCatching { hub.api { it.apps() } }.getOrDefault(emptyList())
    }

    fun say(text: String) {
        scope.launch { snackbar.showSnackbar(text) }
    }

    suspend fun reloadMe() {
        runCatching { hub.api { it.me() } }.onSuccess { hub.me.value = it }
    }

    fun picture(block: suspend () -> Unit) {
        busy = "picture"
        scope.launch {
            try {
                block()
                reloadMe()
            } catch (e: Exception) {
                say("Could not save the picture. ${errorText(e)}")
            }
            busy = null
        }
    }

    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        picture {
            val type = context.contentResolver.getType(uri) ?: "image/jpeg"
            // read up to the hub's cap plus one byte: a bigger file stops here, not after the upload
            val bytes = withContext(Dispatchers.IO) { context.contentResolver.openInputStream(uri)?.use { PeopleWords.readAvatar(it) } } ?: error("Could not read the file.")
            hub.api { it.setAvatar(bytes, type) }
        }
    }

    Scaffold(
        topBar = { TopBar("Your account", onBack = onBack) },
        snackbarHost = { ToastHost(snackbar) },
        containerColor = c.bg,
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
            val m = me
            if (m == null) {
                Note("This hub has one person, the owner. Update it to add people.")
                return@Column
            }
            val member = !m.isOwner
            val called = m.displayName?.ifBlank { null } ?: m.name
            var shown by remember(m.displayName) { mutableStateOf(m.displayName.orEmpty()) }
            var name by remember(m.name) { mutableStateOf(m.name) }
            var email by remember(m.email) { mutableStateOf(m.email.orEmpty()) }
            var password by remember { mutableStateOf("") }

            Group("You", first = true)
            LabelHelp(called, if (member) "A member of this hub. The owner manages the hub and its settings." else "The owner of this hub.")
            LabelHelp("Picture", "PNG, JPEG, GIF or WebP, 512 KB at most. People on this hub see it.") {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Avatar(m.id, m.avatarVersion, called, 44.dp)
                    Spacer(Modifier.width(8.dp))
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        SmallButton(if (m.avatarVersion != null) "Change" else "Upload", enabled = busy != "picture", onClick = {
                            pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                        })
                        if (m.avatarVersion != null) SmallButton("Remove", enabled = busy != "picture", onClick = { picture { hub.api { it.removeAvatar() } } })
                    }
                }
            }
            val shownBad = PeopleWords.displayNameProblem(shown)
            val nameBad = PeopleWords.nameProblem(name)
            Column(Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                FieldText("Display name", shown, { shown = it.take(PeopleWords.DISPLAY_NAME_MAX) }, help = "What the apps call you. Spaces are fine.", error = shownBad)
                FieldText("Sign-in name", name, { name = it }, help = "What you type to sign in. One word.", error = nameBad)
                FieldText("Email", email, { email = it }, keyboard = KeyboardType.Email)
                val tidy = PeopleWords.tidyDisplayName(shown)
                val changed = tidy != (m.displayName ?: "") || name.trim() != m.name || email.trim() != (m.email ?: "")
                SmallButton(if (busy == "profile") "Saving" else "Save", enabled = changed && shownBad == null && nameBad == null && name.isNotBlank() && busy == null, onClick = {
                    busy = "profile"
                    scope.launch {
                        try {
                            hub.api {
                                it.updateProfile(
                                    displayName = tidy.takeIf { t -> t != (m.displayName ?: "") },
                                    name = name.trim().takeIf { n -> n != m.name },
                                    email = email,
                                )
                            }
                            reloadMe()
                            say("Saved.")
                        } catch (e: Exception) {
                            say("Could not save. ${errorText(e)}")
                        }
                        busy = null
                    }
                })
            }

            Group("Password")
            if (member) {
                Column(Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    FieldText("New password", password, { password = it }, help = "At least ${PeopleWords.MIN_PASSWORD} characters. Your other apps stay signed in.", password = true)
                    SmallButton(if (busy == "password") "Saving" else "Change", enabled = PeopleWords.passwordOk(password) && busy == null, onClick = {
                        busy = "password"
                        scope.launch {
                            try {
                                hub.api { it.setPassword(password) }
                                password = ""
                                reloadMe()
                                say("Password changed.")
                            } catch (e: Exception) {
                                say("Could not change it. ${errorText(e)}")
                            }
                            busy = null
                        }
                    })
                }
            } else {
                NavRow("The hub password", "Yours is set in Remote access, with the hub token.", onClick = onOpenRemote)
            }

            if (member) {
                Group("Defaults")
                NavRow("Models, computer and memory", "Yours only.", onClick = onOpenDefaults)
                m.disk?.let { d ->
                    LabelHelp("Disk on the hub", "Your browser, downloads and files on the hub. The owner sets the cap.") {
                        Text("${PeopleWords.gb(d.usedBytes)} of ${PeopleWords.gb(d.limitBytes)} GB", color = c.fg2)
                    }
                }
            }

            usage?.let { u ->
                Group("Usage")
                LabelHelp("This week", "Since Monday, every model call of yours.") { Text(PeopleWords.periodLine(u.week.tokens, u.week.costUsd), color = c.fg2) }
                LabelHelp("This month", null) { Text(PeopleWords.periodLine(u.month.tokens, u.month.costUsd), color = c.fg2) }
            }

            Group("Your computers")
            Note("Computers you paired. Pair a new one in Devices.")
            devices.filter { it.id != "local" }.forEach { d -> ComputerRow(d, onUnpair = { ending = d }) }

            // web settings/signedin.tsx SignedInGroup: this account's apps, each with Sign out
            Group("Signed in")
            Note("Phones, browsers and apps signed in to your account. Sign one out to end its access.")
            SignIns.signedIn(apps).forEach { a ->
                val here = a.id == clientId
                LabelHelp(a.name.ifBlank { SignIns.kind(a) } + if (here) " (this phone)" else "", SignIns.line(a) { Format.relative(it) }) {
                    SmallButton("Sign out", danger = true, enabled = busy == null, onClick = { if (here) leaving = true else revoking = a })
                }
            }

            // web people.tsx: the other sign ins this phone keeps, Add account and Sign out
            Group("Accounts on this phone")
            saved.forEach { s ->
                LabelHelp(SignIns.label(s), "Kept on this phone. Switch to use it.") {
                    SmallButton("Switch", enabled = busy == null, onClick = { scope.launch { hub.switchTo(s) } })
                }
            }
            NavRow("Add account", "Sign in to another hub or person. This one stays on this phone to switch back.", onClick = { scope.launch { hub.addAccount() } })
            NavRow("Sign out", "Ends this phone's sign in on the hub.", chevron = false, danger = true, onClick = { leaving = true })
        }
    }

    revoking?.let { a ->
        ConfirmDialog(
            title = "Sign out ${a.name.ifBlank { SignIns.kind(a) }}?",
            text = "It stops working at once. It can sign in again with a code or the password.",
            confirmLabel = "Sign out",
            destructive = true,
            onDismiss = { revoking = null },
            onConfirm = {
                revoking = null
                scope.launch {
                    runCatching { hub.api { it.revokeApp(a.id) } }.onFailure { say("Could not sign it out. ${errorText(it)}") }
                    apps = runCatching { hub.api { it.apps() } }.getOrDefault(apps)
                }
            },
        )
    }

    if (leaving) {
        ConfirmDialog(
            title = "Sign out as ${me?.let { it.displayName?.ifBlank { null } ?: it.name } ?: "you"}?",
            text = if (saved.isEmpty()) "The hub ends this phone's sign in. Pair again to come back." else "The hub ends this phone's sign in, and the next account on this phone opens.",
            confirmLabel = "Sign out",
            destructive = true,
            onDismiss = { leaving = false },
            onConfirm = {
                leaving = false
                scope.launch {
                    // no draft outlives the account, as Settings' sign out (ConclaveApp.signOut)
                    withContext(Dispatchers.IO) { container.drafts.clearAll() }
                    hub.signOutHere()
                }
            },
        )
    }

    ending?.let { d ->
        UnpairDialog(d, onDismiss = { ending = null }, onConfirm = {
            ending = null
            scope.launch {
                try {
                    hub.api { it.deleteDevice(d.id) }
                } catch (e: Exception) {
                    say("Could not unpair. ${errorText(e)}")
                }
                hub.devices.value = runCatching { hub.api { it.devices() } }.getOrDefault(hub.devices.value)
            }
        })
    }
}
