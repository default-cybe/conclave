package dev.conclave.app.update

import android.app.DownloadManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import dev.conclave.app.BuildConfig
import dev.conclave.app.data.TinkEd25519
import dev.conclave.client.update.AppUpdates
import dev.conclave.client.update.Minisign
import dev.conclave.client.update.SignatureException
import dev.conclave.client.update.UpdateArtifact
import dev.conclave.client.update.UpdateManifest
import dev.conclave.client.update.UpdatePrompt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.util.concurrent.TimeUnit

/** Where the app's own update stands (the dialog at app start, the account row's dot, Settings, About). */
sealed interface UpdateState {
    /** Up to date, or not checked yet. */
    data object Idle : UpdateState

    /** This build cannot check updates: why. */
    data class Off(val why: String) : UpdateState

    data class Available(val version: String, val notes: String, val apk: UpdateArtifact) : UpdateState

    /** A newer release the app cannot install itself (unsigned, no APK): why. */
    data class ByHand(val version: String, val why: String) : UpdateState

    data class Downloading(val version: String, val percent: Int) : UpdateState

    /** Downloaded and checked: Android installs it, without a tap once it can (canInstallSilently), else the person taps Install. */
    data class Ready(val version: String, val file: File) : UpdateState

    data class Failed(val version: String, val why: String, val apk: UpdateArtifact?) : UpdateState
}

/** The version waiting to be installed: offered, or downloaded and checked. Null otherwise. */
val UpdateState.waiting: String?
    get() = when (this) {
        is UpdateState.Available -> version
        is UpdateState.Ready -> version
        else -> null
    }

/**
 * The app's own updates (docs/DESIGN.md, Updates). On start and, when the app
 * comes back, once an hour it reads conclave-update.json on the public releases. A newer, signed APK is
 * downloaded with DownloadManager into the app's own folder, checked for
 * size, SHA-256 and its minisign signature (the key in BuildConfig, from
 * packages/core/src/update/update-key.pub), and handed to the system
 * installer. Android asks the person to allow this app to install apps once
 * (REQUEST_INSTALL_PACKAGES) and to tap Install, as it does for every
 * sideloaded app; the release APK is signed with the same key as the one
 * installed, so it updates in place and keeps the pairing.
 *
 * The APK goes to Android through a PackageInstaller session. On Android 12+,
 * once this app installed the copy that runs (after one update through it),
 * a new version downloads and installs without asking and without the tap
 * (UPDATE_PACKAGES_WITHOUT_USER_ACTION), when the app is out of sight since
 * the update restarts it. When Android still wants a tap, its confirm screen
 * opens (when the app comes back, if it was away). A session that fails says
 * why and opens the system installer as before, which that version keeps.
 *
 * The last manifest read is kept, so an update found earlier is offered
 * again at the next start without waiting for the next look. A download
 * checked earlier is checked again at start and offered as Install now. An
 * install that waited for the install permission opens the installer by
 * itself once the person allows it and comes back (resumeIfPending). Whether it
 * asks (Skip this version, Don't show at startup) is in the settings store
 * (data/SettingsStore.kt, client UpdatePrompt).
 */
class AppUpdater(private val context: Context, private val scope: CoroutineScope, private val visible: StateFlow<Boolean>) {
    private val key = Minisign.readKey(BuildConfig.UPDATE_KEY)
    private val prefs = context.getSharedPreferences("updates", Context.MODE_PRIVATE)
    private val http = OkHttpClient.Builder().callTimeout(30, TimeUnit.SECONDS).build()
    private val _state = MutableStateFlow(stateOf(saved()))
    val state: StateFlow<UpdateState> = _state.asStateFlow()

    private var job: Job? = null
    private var away: Job? = null

    /** Android's confirm screen for a session that still wants a tap, until the app is in front to open it. */
    private var confirm: Intent? = null

    // after away: the restore may set it
    private var restoring: Job? = restoreReady()

    /** A cold start looks now; when the app comes back, look when an hour has passed since the last look. */
    fun checkIfDue(coldStart: Boolean = false) {
        if (AppUpdates.isDue(System.currentTimeMillis(), prefs.getLong(CHECKED_AT, 0L), coldStart)) check()
    }

    /** Look at the newest release now. */
    fun check() {
        if (job?.isActive == true) return
        job = scope.launch {
            // a download checked earlier is Ready, and stays so
            restoring?.join()
            val s = _state.value
            if (s is UpdateState.Downloading || s is UpdateState.Ready) return@launch
            val text = withContext(Dispatchers.IO) {
                try {
                    val req = Request.Builder().url(AppUpdates.MANIFEST_URL).header("User-Agent", "conclave-android/${BuildConfig.VERSION_NAME}").build()
                    http.newCall(req).execute().use { res -> if (res.isSuccessful) res.body.string() else null }
                } catch (_: Exception) {
                    null
                }
            }
            val m = text?.let { AppUpdates.parse(it) }
            // a manifest that reads is kept for the next start
            val edit = prefs.edit().putLong(CHECKED_AT, System.currentTimeMillis())
            if (m != null) edit.putString(MANIFEST, text)
            edit.apply()
            if (m != null) _state.value = stateOf(m)
        }
    }

    /** The manifest read last, if any. */
    private fun saved(): UpdateManifest? {
        val text: String = prefs.getString(MANIFEST, null) ?: return null
        return AppUpdates.parse(text)
    }

    /** The APK downloaded for the offered version earlier, checked again: Ready when it still checks out. */
    private fun restoreReady(): Job? {
        val k = key ?: return null
        val a = _state.value as? UpdateState.Available ?: return null
        if (prefs.getString(READY_VERSION, null) != a.version) return null
        val file = File(prefs.getString(READY_FILE, null) ?: return null)
        if (!file.exists()) return null
        return scope.launch {
            val ok = withContext(Dispatchers.IO) { runCatching { AppUpdates.verify(file.inputStream(), a.apk, k, TinkEd25519) }.isSuccess }
            // no resumeIfPending here: the process may start in the background, where Android blocks the installer
            if (ok && _state.value == a) {
                _state.value = UpdateState.Ready(a.version, file)
                if (canInstallSilently(a.version)) installWhenAway(file)
            }
        }
    }

    /** Android 12+ installs [version] without a tap (client UpdatePrompt.silentInstall). */
    fun canInstallSilently(version: String): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false
        val installer = runCatching { context.packageManager.getInstallSourceInfo(context.packageName).installingPackageName }.getOrNull()
        val failed = prefs.getString(SESSION_FAILED, null) == version
        return UpdatePrompt.silentInstall(Build.VERSION.SDK_INT, context.packageManager.canRequestPackageInstalls(), installer, context.packageName, failed)
    }

    /** A new version offered when it installs without a tap: download and install it without asking, unless [skipped]. */
    suspend fun installIfSilent(skipped: String?) {
        // a download checked earlier is used, not fetched again
        restoring?.join()
        val a = _state.value as? UpdateState.Available ?: return
        if (canInstallSilently(a.version) && !UpdatePrompt.isSkipped(a.version, skipped)) install(a.version, a.apk)
    }

    /** What a manifest offers this build; Idle (or Off without a key) when it is up to date or there is none. */
    private fun stateOf(m: UpdateManifest?): UpdateState = when (val o = m?.let { AppUpdates.offer(it, BuildConfig.VERSION_NAME, key) }) {
        null -> if (key == null) UpdateState.Off(Minisign.NO_KEY) else UpdateState.Idle
        is AppUpdates.Offer.Install -> UpdateState.Available(o.version, o.notes, o.apk)
        is AppUpdates.Offer.ByHand -> UpdateState.ByHand(o.version, o.why)
    }

    /** Download, check, and open the system installer. */
    fun install(version: String, apk: UpdateArtifact) {
        val k = key ?: return
        if (_state.value is UpdateState.Downloading) return
        job?.cancel()
        restoring?.cancel()
        job = scope.launch {
            _state.value = UpdateState.Downloading(version, 0)
            try {
                val file = download(version, apk)
                withContext(Dispatchers.IO) { AppUpdates.verify(file.inputStream(), apk, k, TinkEd25519) }
                prefs.edit().putString(READY_VERSION, version).putString(READY_FILE, file.path).apply()
                _state.value = UpdateState.Ready(version, file)
                if (canInstallSilently(version)) installWhenAway(file) else openInstaller(file)
            } catch (e: SignatureException) {
                _state.value = UpdateState.Failed(version, e.message ?: "The download did not check out.", apk)
            } catch (e: Exception) {
                _state.value = UpdateState.Failed(version, e.message ?: "The download stopped. Try again.", apk)
            }
        }
    }

    private suspend fun download(version: String, apk: UpdateArtifact): File {
        val name = apk.file.filter { it.isLetterOrDigit() || it == '.' || it == '-' || it == '_' }.ifEmpty { "conclave.apk" }
        val dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: throw IllegalStateException("This phone has no room for downloads right now.")
        val file = File(dir, name)
        // an older try, or an older version: never installed from here
        dir.listFiles()?.filter { it.name.endsWith(".apk") }?.forEach { it.delete() }
        val dm = context.getSystemService(DownloadManager::class.java) ?: throw IllegalStateException("Downloads are not available on this phone.")
        val request = DownloadManager.Request(Uri.parse(apk.url))
            .setTitle("Conclave $version")
            .setDescription("Update")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
            .setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, name)
        val id = dm.enqueue(request)
        while (true) {
            delay(700)
            val cursor = dm.query(DownloadManager.Query().setFilterById(id)) ?: throw IllegalStateException("The download was cancelled.")
            cursor.use { c ->
                if (!c.moveToFirst()) throw IllegalStateException("The download was cancelled.")
                when (c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))) {
                    DownloadManager.STATUS_SUCCESSFUL -> return file
                    DownloadManager.STATUS_FAILED -> {
                        dm.remove(id)
                        throw IllegalStateException("The download failed. Check the connection and try again.")
                    }
                    else -> {
                        val done = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
                        val percent = if (apk.size > 0) ((done * 100) / apk.size).toInt().coerceIn(0, 100) else 0
                        _state.value = UpdateState.Downloading(version, percent)
                    }
                }
            }
        }
    }

    /**
     * The system installer for a checked APK. Without the install permission
     * Android's own screen to allow it opens first; Install again after that.
     * Returns false when it opened that screen; the install then waits and
     * resumes by itself when the app comes back allowed (resumeIfPending).
     */
    fun openInstaller(file: File): Boolean {
        if (!context.packageManager.canRequestPackageInstalls()) {
            prefs.edit().putBoolean(PENDING, true).apply()
            val allow = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            runCatching { context.startActivity(allow) }
            return false
        }
        away?.cancel()
        val version = prefs.getString(READY_VERSION, null)
        // this version failed through a session before: the system installer, as before
        if (version != null && prefs.getString(SESSION_FAILED, null) == version) {
            val opened = openView(file)
            if (opened) clearPending()
            return opened
        }
        scope.launch(Dispatchers.IO) { commit(file) }
        return true
    }

    /** The update restarts the app: it installs once the app is out of sight. */
    private fun installWhenAway(file: File) {
        away?.cancel()
        away = scope.launch {
            visible.first { !it }
            if (_state.value is UpdateState.Ready) withContext(Dispatchers.IO) { commit(file) }
        }
    }

    /** The checked APK to Android in an install session; onInstallStatus gets the answer. */
    private fun commit(file: File) {
        try {
            val installer = context.packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
            params.setAppPackageName(context.packageName)
            params.setSize(file.length())
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            // another store then asks before it updates this app
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) params.setRequestUpdateOwnership(true)
            val id = installer.createSession(params)
            installer.openSession(id).use { session ->
                session.openWrite("conclave.apk", 0, file.length()).use { out ->
                    file.inputStream().use { it.copyTo(out) }
                    session.fsync(out)
                }
                // mutable: Android adds the status to it
                val status = PendingIntent.getBroadcast(context, id, Intent(context, InstallReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
                session.commit(status.intentSender)
            }
            clearPending()
        } catch (e: Exception) {
            sessionFailed(e.message)
        }
    }

    /** The session's answer (InstallReceiver). */
    fun onInstallStatus(intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        when (UpdatePrompt.afterInstall(status)) {
            UpdatePrompt.AfterInstall.Confirm -> {
                confirm = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                openConfirm()
            }
            UpdatePrompt.AfterInstall.Done -> {
                confirm = null
                prefs.edit().remove(READY_VERSION).remove(READY_FILE).apply()
            }
            UpdatePrompt.AfterInstall.Cancelled -> confirm = null
            UpdatePrompt.AfterInstall.Fallback -> sessionFailed(intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE))
        }
    }

    /** Android's confirm screen; it cannot open from the background, so it waits for the app to come back (resumeIfPending). */
    private fun openConfirm() {
        val c = confirm ?: return
        if (visible.value && runCatching { context.startActivity(c) }.isSuccess) confirm = null
    }

    /** A session failed: say why, and this version goes through the system installer from now on, so updates never get stuck. */
    private fun sessionFailed(why: String?) {
        val version = prefs.getString(READY_VERSION, null) ?: return
        val file = File(prefs.getString(READY_FILE, null) ?: return)
        prefs.edit().putString(SESSION_FAILED, version).apply()
        _state.value = UpdateState.Failed(version, why ?: "Android could not install the update. Try again.", null)
        if (visible.value) openView(file)
    }

    /** The system installer for the APK: the person taps Install. */
    private fun openView(file: File): Boolean {
        val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
        val view = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        return runCatching { context.startActivity(view) }.isSuccess
    }

    /** When the app comes back: Android's confirm screen that waited opens, and an install that waited for the permission opens the installer once it is allowed. */
    fun resumeIfPending() {
        openConfirm()
        val r = _state.value as? UpdateState.Ready ?: return
        val pending = prefs.getBoolean(PENDING, false)
        if (UpdatePrompt.resumeInstall(pending, r.file.exists(), context.packageManager.canRequestPackageInstalls())) openInstaller(r.file)
    }

    /** No install waits any more (Skip this version). */
    fun clearPending() {
        prefs.edit().remove(PENDING).apply()
    }

    companion object {
        private const val CHECKED_AT = "checkedAt"
        private const val MANIFEST = "manifest"
        private const val READY_VERSION = "readyVersion"
        private const val READY_FILE = "readyFile"
        private const val PENDING = "installPending"
        private const val SESSION_FAILED = "sessionFailedVersion"
    }
}
