package dev.conclave.app.ui.panel

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.BarChart
import androidx.compose.material.icons.outlined.Book
import androidx.compose.material.icons.outlined.BugReport
import androidx.compose.material.icons.outlined.Build
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.CardGiftcard
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Code
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Dns
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Mail
import androidx.compose.material.icons.outlined.Map
import androidx.compose.material.icons.outlined.Memory
import androidx.compose.material.icons.outlined.MusicNote
import androidx.compose.material.icons.outlined.Payments
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.outlined.School
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.TableChart
import androidx.compose.material.icons.outlined.Terminal
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material.icons.outlined.Work
import androidx.compose.ui.graphics.vector.ImageVector
import dev.conclave.client.model.Session
import kotlinx.serialization.json.JsonPrimitive

/**
 * A chat's topic icon under the Next look: the name the hub's title call picked
 * (session meta.icon, core session/prompt.ts TOPIC_ICONS). No icon, or a name
 * this map does not know: null, and the row shows none.
 */
object TopicIcons {
    private val byName: Map<String, ImageVector> = mapOf(
        "code" to Icons.Outlined.Code,
        "terminal" to Icons.Outlined.Terminal,
        "bug" to Icons.Outlined.BugReport,
        "shield" to Icons.Outlined.Shield,
        "file-text" to Icons.Outlined.Description,
        "table" to Icons.Outlined.TableChart,
        "image" to Icons.Outlined.Image,
        "video" to Icons.Outlined.Videocam,
        "music" to Icons.Outlined.MusicNote,
        "gift" to Icons.Outlined.CardGiftcard,
        "calendar" to Icons.Outlined.CalendarMonth,
        "mail" to Icons.Outlined.Mail,
        "money" to Icons.Outlined.Payments,
        "home-server" to Icons.Outlined.Dns,
        "globe" to Icons.Outlined.Public,
        "book" to Icons.Outlined.Book,
        "graduation" to Icons.Outlined.School,
        "briefcase" to Icons.Outlined.Work,
        "message" to Icons.Outlined.ChatBubbleOutline,
        "wrench" to Icons.Outlined.Build,
        "chart" to Icons.Outlined.BarChart,
        "map" to Icons.Outlined.Map,
        "cpu" to Icons.Outlined.Memory,
        "sparkles" to Icons.Outlined.AutoAwesome,
    )

    fun of(s: Session?): ImageVector? = (s?.meta?.get("icon") as? JsonPrimitive)?.takeIf { it.isString }?.content?.let(byName::get)
}
