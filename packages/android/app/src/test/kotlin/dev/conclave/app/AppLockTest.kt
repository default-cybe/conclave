package dev.conclave.app

import androidx.biometric.BiometricManager
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse

/** The app lock opens only after a passed prompt: a phone that cannot show one keeps the app locked. */
class AppLockTest {
    @Test
    fun onlyAWorkingPromptIsOffered() {
        assertEquals(AppLock.Step.PROMPT, AppLock.step(BiometricManager.BIOMETRIC_SUCCESS))
    }

    @Test
    fun noScreenLockAsksForOneInsteadOfOpening() {
        assertEquals(AppLock.Step.SET_SCREEN_LOCK, AppLock.step(BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED))
        assertEquals(AppLock.Step.SET_SCREEN_LOCK, AppLock.step(BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE))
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
        }
        assertFalse(AppLock.unlocked.value)
    }
}
