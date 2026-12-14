package dev.conclave.app.ui.common

import androidx.compose.runtime.staticCompositionLocalOf
import dev.conclave.client.logic.DiffLine

/** Where a diff's line comments go: the session on screen's tray (client SessionComments). Null where no session takes them. */
val LocalCommentOn = staticCompositionLocalOf<((path: String, lines: List<DiffLine>, text: String) -> Unit)?> { null }
