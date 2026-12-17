package dev.conclave.app.notify

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import dev.conclave.app.container
import dev.conclave.client.logic.Asks
import dev.conclave.client.model.obj
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/**
 * Periodic safety net (every 15 minutes, when online): notifies about pending
 * approvals the background connection has not shown yet, for example after
 * Android stopped the service. Follows the owner's rule for approvals on the
 * hub and the Notify this device switch.
 */
class RefreshWorker(appContext: Context, params: WorkerParameters) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val c = applicationContext.container
        // Notify this device off: nothing would post, so no calls
        if (!c.settings.current().notifyDevice) return Result.success()
        val client = c.hub.awaitClient() ?: return Result.success()
        return try {
            if (!approvalsWanted(client.config().config)) return Result.success()
            val approvals = client.approvals()
            // switched account or turned off during the calls: this answer is not the current account's to show
            if (c.hub.client.value !== client || !c.settings.current().notifyDevice) return Result.success()
            c.hub.approvals.value = approvals
            val already = c.settings.notifiedApprovals()
            val waiting = approvals.map { it.id }
            // answered elsewhere while the connection was down: their notifications go
            Asks.resolved(already, waiting).forEach { Notifications.cancel(applicationContext, Notifications.approvalNotificationId(it)) }
            val posted = if (c.hub.visible.value) emptyList() else approvals.filter { it.id !in already }.filter { a ->
                // a subagent's approval opens the chat it shows in
                Notifications.showApproval(applicationContext, a.id, "Approve ${a.tool}?", a.summary, Asks.home(a))
            }.map { it.id }
            c.settings.updateNotifiedApprovals { Asks.notified(already, waiting, posted, current = it) }
            Result.success()
        } catch (e: Exception) {
            // signed out or refused for good: the next period tries again, no quick retries
            if (Asks.refused(e)) Result.success() else Result.retry()
        }
    }

    /** notifications.on.approvalNeeded on the hub (on unless the owner turned it off). */
    private fun approvalsWanted(config: kotlinx.serialization.json.JsonObject): Boolean =
        (config.obj("notifications")?.obj("on")?.get("approvalNeeded") as? JsonPrimitive)?.booleanOrNull ?: true

    companion object {
        const val NAME = "conclave-refresh"
    }
}
