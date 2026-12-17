@file:OptIn(ExperimentalMaterial3Api::class)

package dev.conclave.app.ui.routines

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.conclave.app.ui.common.LocalAppContainer
import dev.conclave.app.ui.common.SectionHeader
import dev.conclave.app.ui.common.errorText
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.WatchDetail
import dev.conclave.client.WatchItem
import dev.conclave.client.WatchSummary
import dev.conclave.client.logic.Format
import dev.conclave.client.logic.PeopleWords
import dev.conclave.client.model.Routine
import dev.conclave.client.watchImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Watches (web features/watches, iOS RoutinesView): each watching routine with its counts and cover; a tap opens its items. */
@Composable
internal fun WatchesSection(routines: List<Routine>, summaries: Map<String, WatchSummary>?, missing: Boolean, onOpen: (Routine) -> Unit) {
    val c = Conclave.colors
    Column {
        SectionHeader("Watches")
        if (missing) {
            Text("This hub does not keep watch items yet. Update the hub to see them here.", style = ConclaveType.meta, color = c.fg3)
            return@Column
        }
        for (r in routines) key(r.id) {
            val s = summaries?.get(r.id)
            Row(Modifier.fillMaxWidth().clickable { onOpen(r) }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                WatchPhoto(r.id, s?.cover?.itemId, 44.dp)
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(r.name, style = ConclaveType.rowTitle, color = c.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(
                        when {
                            summaries == null -> "Loading"
                            s == null -> "No runs yet"
                            else -> listOfNotNull("${s.count} listed", s.newCount.takeIf { it > 0 }?.let { "$it new" }, s.last?.let { "${it.words}, ${Format.relative(it.at)}" }).joinToString(", ")
                        },
                        style = ConclaveType.meta, color = c.fg3, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

private val MARK_WORD = mapOf("new" to "new", "price_down" to "price drop", "price_up" to "price up", "changed" to "changed", "gone" to "gone")

/** A watch's items, listed first and gone last; photos load as rows scroll in. A tap opens the listing. */
@Composable
internal fun WatchSheet(routine: Routine, load: suspend () -> WatchDetail, onDismiss: () -> Unit) {
    val c = Conclave.colors
    val uri = LocalUriHandler.current
    val detail by produceState<Result<WatchDetail>?>(null, routine.id) {
        value = try {
            Result.success(load())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.navigationBarsPadding().padding(horizontal = 16.dp)) {
            Text(routine.name, style = ConclaveType.title)
            val d = detail
            when {
                d == null -> Text("Loading", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(vertical = 12.dp))
                d.isFailure -> Text(errorText(d.exceptionOrNull()!!), style = ConclaveType.body, color = c.warn, modifier = Modifier.padding(vertical = 12.dp))
                d.getOrThrow().items.isEmpty() -> Text("No items yet. They show up after the first run.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(vertical = 12.dp))
                else -> LazyColumn(contentPadding = PaddingValues(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    items(d.getOrThrow().items, key = { it.id }) { item ->
                        WatchItemRow(routine.id, item, onOpen = { url -> runCatching { uri.openUri(url) } })
                        HorizontalDivider(color = c.rule)
                    }
                }
            }
        }
    }
}

@Composable
private fun WatchItemRow(routineId: String, item: WatchItem, onOpen: (String) -> Unit) {
    val c = Conclave.colors
    val gone = !item.present
    Row(
        Modifier.fillMaxWidth().clickable(enabled = item.url != null) { item.url?.let(onOpen) }.padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        WatchPhoto(routineId, item.id.takeIf { item.image != null }, 56.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(item.title, style = ConclaveType.rowTitle, color = if (gone) c.fg3 else c.fg, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val price = item.priceText ?: item.price?.let { p -> if (p % 1.0 == 0.0) p.toLong().toString() else p.toString() }
            Text(listOfNotNull(price, item.location, item.status.takeIf { it != "available" }).joinToString(", "), style = ConclaveType.meta, color = c.fg2, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        MARK_WORD[item.mark]?.let { Text(it, style = ConclaveType.micro, color = if (item.mark == "new" || item.mark == "price_down") c.signal else c.fg3, modifier = Modifier.padding(start = 8.dp)) }
    }
}

/** An item's photo from the hub, decoded off the main thread near [size]; blank while it loads or when there is none. */
@Composable
private fun WatchPhoto(routineId: String, itemId: String?, size: Dp) {
    val hub = LocalAppContainer.current.hub
    val px = with(LocalDensity.current) { size.roundToPx() }
    val pic by produceState<ImageBitmap?>(null, routineId, itemId) {
        // produceState keeps its value across key changes: drop the last cover first
        value = null
        if (itemId == null) return@produceState
        val bytes = runCatching { hub.api { it.watchImage(routineId, itemId) } }.getOrNull() ?: return@produceState
        value = withContext(Dispatchers.Default) {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            val opts = BitmapFactory.Options().apply { inSampleSize = PeopleWords.sampleSize(bounds.outWidth, bounds.outHeight, px) }
            runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)?.asImageBitmap() }.getOrNull()
        }
    }
    Box(Modifier.size(size).clip(RoundedCornerShape(8.dp)).background(Conclave.colors.rule)) {
        pic?.let { Image(it, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize()) }
    }
}
