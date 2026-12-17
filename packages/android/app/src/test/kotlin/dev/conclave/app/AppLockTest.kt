package dev.conclave.app

import androidx.biometric.BiometricManager
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The app lock opens only after a passed prompt: a phone that cannot show one keeps the app locked. */
class AppLockTest {
    @AfterTest
    fun done() {
        AppLock.unlocked.value = false
        AppLock.blocked.value = null
        AppLock.backgroundedAt = 0L
    }

    @Test
    fun onlyAWorkingPromptIsOffered() {
        assertEquals(AppLock.Step.PROMPT, AppLock.step(BiometricManager.BIOMETRIC_SUCCESS))
        assertTrue(AppLock.check(BiometricManager.BIOMETRIC_SUCCESS))
        assertNull(AppLock.blocked.value)
        // showing the prompt is not passing it
        assertFalse(AppLock.unlocked.value)
    }

    @Test
    fun noScreenLockAsksForOneInsteadOfOpening() {
        assertEquals(AppLock.Step.SET_SCREEN_LOCK, AppLock.step(BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED))
        assertEquals(AppLock.Step.SET_SCREEN_LOCK, AppLock.step(BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE))
        assertFalse(AppLock.check(BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED))
        assertEquals(AppLock.Step.SET_SCREEN_LOCK, AppLock.blocked.value)
        assertFalse(AppLock.unlocked.value)
    }

    @Test
    fun aCheckThatIsNotAvailableNowOffersTryAgain() {
        for (can in listOf(
            BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE,
            BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED,
            BiometricManager.BIOMETRIC_ERROR_UNSUPPORTED,
            BiometricManager.BIOMETRIC_STATUS_UNKNOWN,
        )) {
            assertEquals(AppLock.Step.RETRY, AppLock.step(can))
            assertFalse(AppLock.check(can))
            assertEquals(AppLock.Step.RETRY, AppLock.blocked.value)
        }
        assertFalse(AppLock.unlocked.value)
        // Try again once the check works: the prompt shows and the note goes
        assertTrue(AppLock.check(BiometricManager.BIOMETRIC_SUCCESS))
        assertNull(AppLock.blocked.value)
    }

    // Approve and Deny on a notification are covered by the lock too, a cold process included
    @Test
    fun notificationDecisionsWaitForTheUnlock() {
        assertTrue(AppLock.mayDecide(lockOn = false, visible = false, now = 1_000_000L))
        assertFalse(AppLock.mayDecide(lockOn = true, visible = false, now = 1_000_000L))
        assertFalse(AppLock.mayDecide(lockOn = true, visible = true, now = 1_000_000L))
        AppLock.unlocked.value = true
        assertTrue(AppLock.mayDecide(lockOn = true, visible = true, now = 1_000_000L))
        AppLock.backgroundedAt = 1_000_000L
        assertTrue(AppLock.mayDecide(lockOn = true, visible = false, now = 1_000_000L + AppLock.RELOCK_AFTER_MS))
        // away past the relock time: the app would ask again, so the buttons do not decide
        assertFalse(AppLock.mayDecide(lockOn = true, visible = false, now = 1_000_001L + AppLock.RELOCK_AFTER_MS))
    }
}
