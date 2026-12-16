package dev.conclave.app.update

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import dev.conclave.app.container

/** The answer of an update's install session (AppUpdater.commit): installed, a tap still wanted, or failed. */
class InstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        context.container.updates.onInstallStatus(intent)
    }
}
