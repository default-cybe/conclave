package dev.conclave.client.update

/*
 * When the app's own update asks (docs/DESIGN.md, Updates): a dialog at app
 * start, "Conclave X.Y.Z is ready", with Update now, Skip this version and
 * Don't show at startup. Skip hides the version until a newer one. With the
 * dialog off, the update shows as a dot on the side panel's account row and
 * in Settings, About, where a switch turns the dialog on again.
 */
object UpdatePrompt {

    /** The dialog's title. */
    fun title(version: String): String = "Conclave $version is ready"

    /** [version] was skipped: it is the skipped one, or older. A newer one asks again. */
    fun isSkipped(version: String, skipped: String?): Boolean =
        !skipped.isNullOrBlank() && AppUpdates.compareVersions(version, skipped) <= 0

    /**
     * The dialog shows: a version is ready ([version] not null), the dialog is
     * on ([atStartup]), the version was not skipped, and it has not shown
     * since the app started ([shown]).
     */
    fun showDialog(version: String?, skipped: String?, atStartup: Boolean, shown: Boolean = false): Boolean =
        version != null && atStartup && !shown && !isSkipped(version, skipped)

    /**
     * A checked download of [ready] stays while a look still offers that version, or offers a newer one
     * the app cannot install itself ([installable] false: no APK, unsigned), since the checked one is the
     * only update it can still install. A newer installable release replaces it, and so does nothing to offer (installed already).
     */
    fun keepsReady(ready: String, offered: String?, installable: Boolean = true): Boolean =
        offered != null && (!installable || AppUpdates.compareVersions(offered, ready) <= 0)

    /** The dot on the account row: a version is ready and was not skipped. */
    fun showDot(version: String?, skipped: String?): Boolean =
        version != null && !isSkipped(version, skipped)

    /**
     * Open the system installer by itself: an install waited for the install
     * permission ([pending]), the checked APK is still there, and Android now
     * allows this app to install apps.
     */
    fun resumeInstall(pending: Boolean, fileExists: Boolean, canInstall: Boolean): Boolean =
        pending && fileExists && canInstall

    /**
     * Install without asking and without the Install tap: Android 12+ ([sdk]
     * 31), this app may install apps, and this version did not fail that way
     * before ([failedBefore]). Android skips the tap for an app that updates
     * itself (PackageInstallerSession isSelfUpdate); when it still asks, its
     * confirm screen opens.
     */
    fun silentInstall(sdk: Int, canInstall: Boolean, failedBefore: Boolean): Boolean =
        sdk >= 31 && canInstall && !failedBefore

    /**
     * [version] waits to install by itself once the app is away: it can
     * ([silent], silentInstall), it is not [skipped], and no install started
     * by itself for it yet ([autoCommitted]): one per version, so after a no
     * on Android's confirm screen it asks with Install now instead.
     */
    fun installsBySelf(silent: Boolean, version: String, skipped: String?, autoCommitted: String?): Boolean =
        silent && autoCommitted != version && !isSkipped(version, skipped)

    /** What the app does when it comes back with a checked APK (resume). */
    enum class Resume {
        Nothing,
        /** Installs by itself once the app is away, never while it opens. */
        WaitAway,
        /** The system installer (or Android's session) now. */
        Installer,
    }

    /** An install that waited for the install permission ([resumeInstall]) goes on: by itself when [bySelf] (installsBySelf), else now. */
    fun resume(pending: Boolean, fileExists: Boolean, canInstall: Boolean, bySelf: Boolean): Resume = when {
        !resumeInstall(pending, fileExists, canInstall) -> Resume.Nothing
        bySelf -> Resume.WaitAway
        else -> Resume.Installer
    }

    /** How long the app stays out of sight before an update installs without a tap; a camera, file picker or sign-in comes back sooner. */
    const val AWAY_MS = 5 * 60_000L

    /**
     * Since when the app is out of sight: from the moment it left after it
     * was in sight in this process ([shown]), kept from [previous]. Null
     * while in sight, or when it never was (a start in the background).
     */
    fun hiddenSince(previous: Long?, shown: Boolean, visible: Boolean, now: Long): Long? =
        if (visible || !shown) null else previous ?: now

    /** How long to wait before the silent install: null while it must not happen ([hiddenSince] null), 0 once away [AWAY_MS]. */
    fun awayWait(hiddenSince: Long?, now: Long): Long? =
        hiddenSince?.let { (AWAY_MS - (now - it)).coerceAtLeast(0L) }

    /** What happens after Android's install session reports [status] (PackageInstaller.EXTRA_STATUS). */
    enum class AfterInstall {
        /** Android still wants a tap: its confirm screen opens. */
        Confirm,
        /** Installed. */
        Done,
        /** The person said no on the confirm screen: the update stays ready. */
        Cancelled,
        /** It failed: say why and open the system installer instead. */
        Fallback,
    }

    /** What a written install session does (AppUpdater.commit). */
    enum class SessionCheck {
        Commit,
        /** The bytes written are not the ones checked: the APK is deleted. */
        Drop,
        /** A newer checked download took the ready slot while this one was written: abandon it and leave the newer one alone. */
        Stale,
    }

    /**
     * The session for [file] after its bytes were written: [readyAtStart] and [readyNow] are the ready file
     * when the write began and now, [expected] the SHA-256 checked for it when the write began, [written] the bytes' SHA-256.
     */
    fun sessionCheck(file: String, readyAtStart: String?, readyNow: String?, expected: String?, written: String): SessionCheck = when {
        readyAtStart != file || readyNow != file -> SessionCheck.Stale
        !written.equals(expected, ignoreCase = true) -> SessionCheck.Drop
        else -> SessionCheck.Commit
    }

    /** PackageInstaller's STATUS_PENDING_USER_ACTION (-1), STATUS_SUCCESS (0), STATUS_FAILURE_ABORTED (3); anything else failed. */
    fun afterInstall(status: Int): AfterInstall = when (status) {
        -1 -> AfterInstall.Confirm
        0 -> AfterInstall.Done
        3 -> AfterInstall.Cancelled
        else -> AfterInstall.Fallback
    }

    private val HEADING = Regex("""^#{1,6}\s*""")
    private val MARKER = Regex("""^(?:[-*+]|\d+[.)])\s+""")
    private val LINK = Regex("""\[([^\]]+)]\([^)]*\)""")

    /**
     * The short what's new line under the title: the first line of the
     * release notes that is not a heading (the first heading when there is
     * nothing else), without markdown, at most [max] characters. Null when
     * the notes are empty.
     */
    fun whatsNew(notes: String, max: Int = 120): String? {
        val lines = notes.lines().map { it.trim() }.filter { it.isNotEmpty() }
        val pick = lines.firstOrNull { !HEADING.containsMatchIn(it) } ?: lines.firstOrNull() ?: return null
        val plain = pick
            .replace(HEADING, "")
            .removePrefix(">").trim()
            .replace(MARKER, "")
            .replace(LINK, "$1")
            .replace("**", "")
            .replace("__", "")
            .replace("`", "")
            .replace(Regex("""\s+"""), " ")
            .trim()
        if (plain.isEmpty()) return null
        if (plain.length <= max) return plain
        val cut = plain.substring(0, max - 1)
        val space = cut.lastIndexOf(' ')
        return (if (space > max / 2) cut.substring(0, space) else cut).trimEnd(',', ';', ':', '.', ' ') + "…"
    }
}
