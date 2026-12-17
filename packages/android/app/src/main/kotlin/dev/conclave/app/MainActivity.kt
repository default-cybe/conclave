package dev.conclave.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.view.WindowManager
import android.widget.Toast
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Modifier
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import dev.conclave.app.data.Attachments
import dev.conclave.app.data.SharePayload
import dev.conclave.app.ui.AppRoot
import dev.conclave.app.ui.LockScreen
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.theme.ConclaveTheme
import dev.conclave.app.ui.theme.ThemeMode
import dev.conclave.app.ui.theme.isDarkScheme
import dev.conclave.client.logic.Attach
import dev.conclave.client.logic.DeepLink
import dev.conclave.client.logic.NextLook
import dev.conclave.app.ui.conversation.StartModes
import dev.conclave.client.logic.ShareIn
import dev.conclave.client.logic.TextSize
import dev.conclave.client.model.Attachment
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch
import java.io.IOException

/** Process-wide unlock state for the optional biometric lock. */
object AppLock {
    /** Lock again after this long in the background. */
    const val RELOCK_AFTER_MS = 60_000L
    val unlocked = MutableStateFlow(false)
    var backgroundedAt = 0L

    /** Why the prompt could not show; null while it can. The lock screen says it and offers Try again. */
    val blocked = MutableStateFlow<Step?>(null)

    /** What the lock does with BiometricManager.canAuthenticate's answer. None of them opens the app: only a passed prompt does. */
    enum class Step { PROMPT, SET_SCREEN_LOCK, RETRY }

    fun step(can: Int): Step = when (can) {
        BiometricManager.BIOMETRIC_SUCCESS -> Step.PROMPT
        // no screen lock (or no way to check one) on this phone: setting one opens the app again
        BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED, BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE -> Step.SET_SCREEN_LOCK
        else -> Step.RETRY
    }

    /** True when the prompt can show. When it cannot, the app stays locked and the lock screen says why ([blocked]) and offers Try again. */
    fun check(can: Int): Boolean {
        val s = step(can)
        blocked.value = s.takeIf { it != Step.PROMPT }
        return s == Step.PROMPT
    }

    /**
     * A notification's Approve or Deny goes to the hub from outside the app only
     * while the app would open without a prompt ([lockOn] off, or unlocked and not
     * away past [RELOCK_AFTER_MS]). Otherwise, a cold process too, the app decides.
     */
    fun mayDecide(lockOn: Boolean, visible: Boolean, now: Long): Boolean =
        !lockOn || (unlocked.value && (visible || now - backgroundedAt <= RELOCK_AFTER_MS))
}

// The scrims enableEdgeToEdge uses by default for three button navigation.
private val LIGHT_NAV_SCRIM = 0xE6FFFFFF.toInt()
private val DARK_NAV_SCRIM = 0x801B1B1B.toInt()

/** The single activity. Compose renders everything; navigation lives in [AppRoot]. */
class MainActivity : FragmentActivity() {
    private var releaseLive: (() -> Unit)? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val container = container
        if (savedInstanceState == null) handleIntent(intent)

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                container.settings.state.filterNotNull().collect { s ->
                    if (s.secureScreen) {
                        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
                    } else {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                    }
                }
            }
        }

        setContent {
            val settings by container.settings.state.collectAsStateWithLifecycle()
            val unlocked by AppLock.unlocked.collectAsStateWithLifecycle()
            // the app's screens and back stack outlive the lock screen: unlocking returns where it was, not to Home
            val kept = rememberSaveableStateHolder()
            val s = settings
            // the Next look: the owner's own, only when the hub opens it (NextLook); the kept answer paints the first frame
            val me by container.hub.me.collectAsStateWithLifecycle()
            val startMode by StartModes.mode.collectAsStateWithLifecycle()
            val m = me
            val next = if (m != null) NextLook.shown(m) else NextLook.fromCache(s?.nextLook, s?.hubUrl)
            // the theme pack: the hub's, else the one kept for this hub (first frame, offline), else the built-in table
            val livePack by container.hub.nextPack.collectAsStateWithLifecycle()
            val packFiles by container.hub.nextPackFonts.collectAsStateWithLifecycle()
            val pack = livePack ?: remember(s?.nextPack, s?.hubUrl) { dev.conclave.client.logic.ThemePack.fromCache(s?.nextPack, s?.hubUrl) }
            val packFont = remember(packFiles) {
                // only files Android can read as a font: a broken one would fail at text layout
                val ok = packFiles.filterValues { f -> runCatching { android.graphics.Typeface.Builder(f).build() }.getOrNull() != null }
                ok.takeIf { it.isNotEmpty() }?.let { files ->
                    androidx.compose.ui.text.font.FontFamily(files.map { (w, f) -> androidx.compose.ui.text.font.Font(f, androidx.compose.ui.text.font.FontWeight(w)) })
                }
            }
            ConclaveTheme(
                mode = s?.theme ?: ThemeMode.SYSTEM,
                textSize = s?.textSize ?: TextSize.DEFAULT,
                logos = s?.logos ?: "brand",
                density = s?.density ?: "comfortable",
                motion = s?.motion ?: "system",
                next = next,
                nextMode = startMode.wire,
                pack = pack,
                packFont = packFont,
            ) {
                // System bar icons follow the app theme, not only the system one.
                val dark = isDarkScheme()
                LaunchedEffect(dark) {
                    enableEdgeToEdge(
                        statusBarStyle = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT) { dark },
                        navigationBarStyle = SystemBarStyle.auto(LIGHT_NAV_SCRIM, DARK_NAV_SCRIM) { dark },
                    )
                }
                CompositionLocalProvider(LocalAppContainer provides container) {
                    Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                        when {
                            s == null -> Unit
                            s.biometricLock && !unlocked -> {
                                val blocked by AppLock.blocked.collectAsStateWithLifecycle()
                                LockScreen(
                                    blocked = blocked,
                                    onUnlock = { authenticate() },
                                    onSecuritySettings = { runCatching { startActivity(Intent(android.provider.Settings.ACTION_SECURITY_SETTINGS)) } },
                                )
                            }
                            else -> kept.SaveableStateProvider("app") { AppRoot() }
                        }
                    }
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        val hub = container.hub
        hub.visible.value = true
        if (releaseLive == null) releaseLive = hub.acquireLive()
        val away = SystemClock.elapsedRealtime() - AppLock.backgroundedAt
        if (AppLock.backgroundedAt > 0 && away > AppLock.RELOCK_AFTER_MS) AppLock.unlocked.value = false
        // the background connection runs while it should (paired, Notify this device on, notifications allowed);
        // starting it from here works on every Android version because the app is in the foreground
        lifecycleScope.launch { (application as ConclaveApp).syncBackground() }
        // the app's own update: a look at the newest release once an hour, and an install that
        // waited for the install permission goes on once it is allowed (update/AppUpdater.kt)
        container.updates.checkIfDue()
        container.updates.resumeIfPending()
    }

    override fun onStop() {
        container.hub.visible.value = false
        releaseLive?.invoke()
        releaseLive = null
        AppLock.backgroundedAt = SystemClock.elapsedRealtime()
        super.onStop()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        if (intent == null) return
        val hub = container.hub
        when (intent.action) {
            Intent.ACTION_VIEW -> DeepLink.parse(intent.dataString)?.let { hub.pendingLink.value = it }
            Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> {
                // EXTRA_TEXT can be a styled CharSequence, which getStringExtra reads as null
                val text = ShareIn.text(intent.getStringExtra(Intent.EXTRA_SUBJECT), intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString())
                val single: Uri? = if (intent.action == Intent.ACTION_SEND) IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java) else null
                val many: List<Uri>? = if (intent.action == Intent.ACTION_SEND_MULTIPLE) IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java) else null
                val clip = intent.clipData?.let { c -> (0 until c.itemCount).mapNotNull { c.getItemAt(it).uri } }.orEmpty()
                val uris = ShareIn.uris(single, many, clip)
                // every file is read now, while the sender's read grant lasts, so no persistable permission is taken
                lifecycleScope.launch {
                    val files = mutableListOf<Attachment>()
                    val notes = mutableListOf<String>()
                    for (uri in uris) {
                        // any type: the hub saves what the model cannot read in the session's folder
                        val name = runCatching { Attachments.typeAndName(this@MainActivity, uri).second }
                            .getOrElse { uri.lastPathSegment ?: "A file" }
                        val a = try {
                            Attachments.fromUri(this@MainActivity, uri)
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Throwable) {
                            // Throwable: decoding a huge picture can run out of memory, which must not crash the app
                            notes += ShareIn.unreadable(name, (e as? IOException)?.message)
                            continue
                        }
                        // past 45 MB together: this one stays out, a smaller one after it may still fit
                        val refused = Attach.refusal(files, a)
                        if (refused == null) files += a else if (refused !in notes) notes += refused
                    }
                    if (text.isNotEmpty() || files.isNotEmpty()) {
                        // the "Share to" picker shows it once the app is unlocked and paired (ui/sessions/ShareTargetScreen.kt)
                        hub.pendingShare.value = SharePayload(text, files, notes)
                    } else if (notes.isNotEmpty()) {
                        Toast.makeText(this@MainActivity, notes.joinToString("\n"), Toast.LENGTH_LONG).show()
                    }
                }
            }
        }
    }

    /** Biometric or device credential prompt for the app lock. */
    fun authenticate() {
        val authenticators = BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL
        if (!AppLock.check(BiometricManager.from(this).canAuthenticate(authenticators))) return
        val prompt = BiometricPrompt(
            this,
            ContextCompat.getMainExecutor(this),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    AppLock.unlocked.value = true
                }
            },
        )
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle("Unlock Conclave")
            .setAllowedAuthenticators(authenticators)
            .build()
        prompt.authenticate(info)
    }
}
