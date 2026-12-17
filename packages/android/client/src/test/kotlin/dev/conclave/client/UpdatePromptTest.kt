package dev.conclave.client

import dev.conclave.client.update.UpdatePrompt
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class UpdatePromptTest {

    @Test
    fun theTitleNamesTheVersion() {
        assertEquals("Conclave 0.9.2 is ready", UpdatePrompt.title("0.9.2"))
    }

    @Test
    fun skipHidesThatVersionAndOlderOnesUntilANewerOne() {
        assertFalse(UpdatePrompt.isSkipped("0.9.2", null))
        assertFalse(UpdatePrompt.isSkipped("0.9.2", ""))
        assertTrue(UpdatePrompt.isSkipped("0.9.2", "0.9.2"))
        assertTrue(UpdatePrompt.isSkipped("0.9.2", "v0.9.2"))
        assertTrue(UpdatePrompt.isSkipped("0.9.1", "0.9.2"))
        assertFalse(UpdatePrompt.isSkipped("0.9.3", "0.9.2"))
        assertFalse(UpdatePrompt.isSkipped("1.0.0", "0.9.2"))
        // the release after a prerelease that was skipped asks again
        assertFalse(UpdatePrompt.isSkipped("1.0.0", "1.0.0-rc.1"))
    }

    @Test
    fun theDialogShowsOncePerStartWhenOnAndNotSkipped() {
        assertTrue(UpdatePrompt.showDialog("0.9.2", skipped = null, atStartup = true))
        assertFalse(UpdatePrompt.showDialog(null, skipped = null, atStartup = true))
        // closed once since the app started
        assertFalse(UpdatePrompt.showDialog("0.9.2", skipped = null, atStartup = true, shown = true))
        // Skip this version
        assertFalse(UpdatePrompt.showDialog("0.9.2", skipped = "0.9.2", atStartup = true))
        assertTrue(UpdatePrompt.showDialog("0.9.3", skipped = "0.9.2", atStartup = true))
        // Don't show at startup
        assertFalse(UpdatePrompt.showDialog("0.9.3", skipped = null, atStartup = false))
    }

    @Test
    fun theDotShowsForAVersionNotSkippedWhateverTheDialogSays() {
        assertTrue(UpdatePrompt.showDot("0.9.2", null))
        assertFalse(UpdatePrompt.showDot(null, null))
        assertFalse(UpdatePrompt.showDot("0.9.2", "0.9.2"))
        assertTrue(UpdatePrompt.showDot("0.9.3", "0.9.2"))
    }

    @Test
    fun aWaitingInstallResumesOnlyOnceAndroidAllowsIt() {
        assertTrue(UpdatePrompt.resumeInstall(pending = true, fileExists = true, canInstall = true))
        // the permission screen is still not allowed
        assertFalse(UpdatePrompt.resumeInstall(pending = true, fileExists = true, canInstall = false))
        // the checked APK is gone
        assertFalse(UpdatePrompt.resumeInstall(pending = true, fileExists = false, canInstall = true))
        // nothing waited: already launched, or skipped
        assertFalse(UpdatePrompt.resumeInstall(pending = false, fileExists = true, canInstall = true))
    }

    @Test
    fun silentInstallNeedsAndroid12AndTheInstallPermission() {
        assertTrue(UpdatePrompt.silentInstall(31, canInstall = true, failedBefore = false))
        assertTrue(UpdatePrompt.silentInstall(37, canInstall = true, failedBefore = false))
        // Android 11 always asks
        assertFalse(UpdatePrompt.silentInstall(30, canInstall = true, failedBefore = false))
        assertFalse(UpdatePrompt.silentInstall(31, canInstall = false, failedBefore = false))
        // this version failed through the session: the system installer instead
        assertFalse(UpdatePrompt.silentInstall(31, canInstall = true, failedBefore = true))
    }

    @Test
    fun anUpdateInstallsByItselfOncePerVersionAndNeverWhenSkipped() {
        assertTrue(UpdatePrompt.installsBySelf(silent = true, version = "0.9.3", skipped = null, autoCommitted = null))
        assertFalse(UpdatePrompt.installsBySelf(silent = false, version = "0.9.3", skipped = null, autoCommitted = null))
        // Skip this version (or an older skipped one that is not newer)
        assertFalse(UpdatePrompt.installsBySelf(silent = true, version = "0.9.3", skipped = "0.9.3", autoCommitted = null))
        assertTrue(UpdatePrompt.installsBySelf(silent = true, version = "0.9.3", skipped = "0.9.2", autoCommitted = null))
        // it already started once for this version (a no on the confirm screen, a restart): Install now asks
        assertFalse(UpdatePrompt.installsBySelf(silent = true, version = "0.9.3", skipped = null, autoCommitted = "0.9.3"))
        // a newer version gets its own one
        assertTrue(UpdatePrompt.installsBySelf(silent = true, version = "0.9.4", skipped = null, autoCommitted = "0.9.3"))
    }

    @Test
    fun aResumedInstallWaitsForTheAppToBeAwayWhenItInstallsByItself() {
        // allowed while away: never commits while the app opens
        assertEquals(UpdatePrompt.Resume.WaitAway, UpdatePrompt.resume(pending = true, fileExists = true, canInstall = true, bySelf = true))
        assertEquals(UpdatePrompt.Resume.Installer, UpdatePrompt.resume(pending = true, fileExists = true, canInstall = true, bySelf = false))
        assertEquals(UpdatePrompt.Resume.Nothing, UpdatePrompt.resume(pending = false, fileExists = true, canInstall = true, bySelf = true))
        assertEquals(UpdatePrompt.Resume.Nothing, UpdatePrompt.resume(pending = true, fileExists = true, canInstall = false, bySelf = false))
        assertEquals(UpdatePrompt.Resume.Nothing, UpdatePrompt.resume(pending = true, fileExists = false, canInstall = true, bySelf = true))
    }

    @Test
    fun theSilentInstallWaitsForFiveMinutesAwayAfterTheAppWasInSight() {
        val m = UpdatePrompt.AWAY_MS
        // a start in the background (restore in Application.onCreate): never, until shown and left
        assertNull(UpdatePrompt.hiddenSince(null, shown = false, visible = false, now = 1_000))
        assertNull(UpdatePrompt.awayWait(null, 1_000))
        // in sight: never
        assertNull(UpdatePrompt.hiddenSince(500, shown = true, visible = true, now = 1_000))
        // left: the clock starts, and keeps its start while it stays away
        assertEquals(1_000L, UpdatePrompt.hiddenSince(null, shown = true, visible = false, now = 1_000))
        assertEquals(1_000L, UpdatePrompt.hiddenSince(1_000, shown = true, visible = false, now = 9_000))
        assertEquals(m, UpdatePrompt.awayWait(1_000, 1_000))
        assertEquals(m - 60_000, UpdatePrompt.awayWait(1_000, 61_000))
        assertEquals(0L, UpdatePrompt.awayWait(1_000, 1_000 + m))
        assertEquals(0L, UpdatePrompt.awayWait(1_000, 1_000 + m * 3))
        // back in sight (camera, file picker, sign-in) and away again: the clock starts over
        val back = UpdatePrompt.hiddenSince(1_000, shown = true, visible = true, now = 120_000)
        assertNull(back)
        assertEquals(m, UpdatePrompt.awayWait(UpdatePrompt.hiddenSince(back, shown = true, visible = false, now = 130_000), 130_000))
    }

    @Test
    fun theSessionStatusPicksConfirmDoneCancelledOrFallback() {
        // PackageInstaller.STATUS_*
        assertEquals(UpdatePrompt.AfterInstall.Confirm, UpdatePrompt.afterInstall(-1))
        assertEquals(UpdatePrompt.AfterInstall.Done, UpdatePrompt.afterInstall(0))
        assertEquals(UpdatePrompt.AfterInstall.Cancelled, UpdatePrompt.afterInstall(3))
        // FAILURE, BLOCKED, INVALID, CONFLICT, STORAGE, INCOMPATIBLE, TIMED_OUT, and unknown ones
        for (s in listOf(1, 2, 4, 5, 6, 7, 8, 99)) assertEquals(UpdatePrompt.AfterInstall.Fallback, UpdatePrompt.afterInstall(s))
    }

    @Test
    fun whatsNewIsTheFirstPlainLineOfTheNotes() {
        assertNull(UpdatePrompt.whatsNew(""))
        assertNull(UpdatePrompt.whatsNew("  \n\n "))
        assertEquals("Faster sync on slow networks.", UpdatePrompt.whatsNew("Faster sync on slow networks.\nAnd more."))
        assertEquals(
            "The side panel is simpler: New, Search and your conversations.",
            UpdatePrompt.whatsNew("# Conclave 0.9.2\n\n## What's new\n\n- The side panel is **simpler**: New, Search and your conversations.\n- Fixes"),
        )
        assertEquals("See the release page for details", UpdatePrompt.whatsNew("1. See the [release page](https://example.com) for `details`"))
        // only headings: the first one, plain
        assertEquals("Conclave 0.9.2", UpdatePrompt.whatsNew("## Conclave 0.9.2"))
    }

    @Test
    fun aCheckedDownloadNeverHidesANewerRelease() {
        assertTrue(UpdatePrompt.keepsReady("0.9.2", "0.9.2"))
        assertFalse(UpdatePrompt.keepsReady("0.9.2", "0.9.3"))
        assertFalse(UpdatePrompt.keepsReady("0.9.2", "0.10.0"))
        // nothing to offer: this build is current, the old download is stale
        assertFalse(UpdatePrompt.keepsReady("0.9.2", null))
    }

    @Test
    fun aNewerReleaseWithoutAnApkKeepsTheCheckedDownload() {
        // the newer one installs by hand only: the checked one is the only update the app can still install
        assertTrue(UpdatePrompt.keepsReady("0.9.2", "0.9.3", installable = false))
        assertFalse(UpdatePrompt.keepsReady("0.9.2", null, installable = false))
    }

    @Test
    fun anOlderSessionNeverDropsANewerCheckedDownload() {
        val v1 = "/d/0.9.2-conclave.apk"
        val v2 = "/d/0.9.3-conclave.apk"
        assertEquals(UpdatePrompt.SessionCheck.Commit, UpdatePrompt.sessionCheck(v1, v1, v1, "AB", "ab"))
        assertEquals(UpdatePrompt.SessionCheck.Drop, UpdatePrompt.sessionCheck(v1, v1, v1, "ab", "cd"))
        // 0.9.3 checked out while 0.9.2 was written: its SHA no longer matches, but the new APK stays
        assertEquals(UpdatePrompt.SessionCheck.Stale, UpdatePrompt.sessionCheck(v1, v1, v2, "ab", "ab"))
        assertEquals(UpdatePrompt.SessionCheck.Stale, UpdatePrompt.sessionCheck(v1, v2, v2, "cd", "ab"))
    }

    @Test
    fun aLongWhatsNewLineIsCutAtAWord() {
        val long = "Workflows now show every phase and agent as it runs, with the result folded under each step so a long run stays easy to read on a phone"
        val cut = UpdatePrompt.whatsNew(long, max = 60)!!
        assertTrue(cut.length <= 60, cut)
        assertTrue(cut.endsWith("…"), cut)
        assertTrue(long.startsWith(cut.removeSuffix("…")), cut)
        assertFalse(cut.removeSuffix("…").endsWith(" "), cut)
    }
}
