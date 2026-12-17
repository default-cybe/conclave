package dev.conclave.client

import dev.conclave.client.model.EngineEvent
import dev.conclave.client.model.Routine
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.encoding.CompositeDecoder
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromStream
import kotlinx.serialization.json.put
import java.io.File
import java.io.InputStream

// Watches in Routines (web features/watches), hub backup and restore (web
// settings/backup.tsx) and automatic hub updates (web settings/updates.tsx):
// the same routes as watches, watch, watchImage, backup, restore and
// setAutoUpdate in packages/core/src/client/index.ts.

/** One row of GET /api/watches (core WatchSummaryDto). */
@Serializable
data class WatchSummary(
    val routineId: String,
    val count: Int = 0,
    val newCount: Int = 0,
    val last: WatchRun? = null,
    val cover: WatchCover? = null,
)

@Serializable
data class WatchCover(val itemId: String, val title: String = "")

/** What one run changed; [words] is "3 new, 1 gone" or "No change". */
@Serializable
data class WatchRun(val runId: String = "", val at: Long = 0, val total: Int = 0, val words: String = "")

/** One listing a watch keeps (core WatchItem). [mark]: new, still, gone, price_down, price_up or changed. */
@Serializable
data class WatchItem(
    val id: String,
    val title: String = "",
    val price: Double? = null,
    val priceText: String? = null,
    val location: String? = null,
    val url: String? = null,
    val image: String? = null,
    val status: String = "available",
    val present: Boolean = true,
    val mark: String = "still",
    val firstSeen: Long = 0,
    val lastSeen: Long = 0,
)

/** GET /api/watches/:id (core WatchDetailDto): listed first, gone last; runs newest first. */
@Serializable
data class WatchDetail(
    val routineId: String,
    val count: Int = 0,
    val newCount: Int = 0,
    val items: List<WatchItem> = emptyList(),
    val runs: List<WatchRun> = emptyList(),
)

/** The routines that watch a page, with their counts. */
suspend fun ConclaveClient.watches(): List<WatchSummary> = get(p("api", "watches"), ListSerializer(WatchSummary.serializer()))

suspend fun ConclaveClient.watch(routineId: String): WatchDetail = get(p("api", "watches", routineId), WatchDetail.serializer())

/** Whether [e] leaves Routines' watch counts stale: a watch routine added or changed, or one of its runs finished. */
fun watchesStale(e: EngineEvent, routines: List<Routine>): Boolean = when (e) {
    is EngineEvent.RoutineUpdated -> e.routine.watch != null
    is EngineEvent.RoutineRunEvent -> e.run.status != "running" && routines.any { it.id == e.run.routineId && it.watch != null }
    else -> false
}

/** An item's photo, fetched and kept by the hub (404 when it has none). */
suspend fun ConclaveClient.watchImage(routineId: String, itemId: String): ByteArray =
    getBytes(p("api", "watches", routineId, "items", itemId, "image")).first

/**
 * GET /api/backup (owner only): the hub's state as the JSON file to save.
 * Keys stay out unless [secrets]; [sessions] false leaves sessions and messages out.
 * Streamed into [to] so a large backup never sits in memory; [to] may be partial when it throws.
 */
suspend fun ConclaveClient.backup(to: File, secrets: Boolean = false, sessions: Boolean = true) =
    getTo(p("api", "backup"), mapOf("secrets" to if (secrets) 1 else null, "sessions" to if (sessions) null else 0), to)

/** POST /api/restore (owner only) with the file [backup] saved, streamed from disk; [config] false keeps this hub's settings. */
suspend fun ConclaveClient.restore(backup: File, config: Boolean = true): RestoreResult =
    sendBody("POST", p("api", "restore"), uploadBody(backup.length(), contentType = "application/json") { backup.inputStream() }, RestoreResult.serializer(), mapOf("config" to if (config) null else 0))

/** PUT /api/update/settings (owner only): [auto] on or off, [window] idle or night. Answers the update status, as hubUpdate. */
suspend fun ConclaveClient.setAutoUpdate(auto: Boolean? = null, window: String? = null): JsonObject =
    sendJson("PUT", p("api", "update", "settings"), buildJsonObject {
        auto?.let { put("auto", it) }
        window?.let { put("window", it) }
    }, JsonObject.serializer())

@Serializable
data class BackupCounts(
    val agents: Int = 0,
    val routines: Int = 0,
    val tasks: Int = 0,
    val memories: Int = 0,
    val sessions: Int = 0,
    val messages: Int = 0,
)

@Serializable
data class RestoreResult(
    val config: Boolean = false,
    val secrets: Int = 0,
    val restored: BackupCounts = BackupCounts(),
    val skipped: BackupCounts = BackupCounts(),
    val missingKeys: List<String> = emptyList(),
    val redacted: List<String> = emptyList(),
)

/** What a picked backup file holds, read before anything is sent. */
data class BackupPreview(
    val hubName: String,
    val createdAt: Long,
    val includesSecrets: Boolean,
    val counts: BackupCounts,
    val hasConfig: Boolean,
)

/** A list read one element at a time and only counted, so a backup's sessions never sit in memory together. */
private object CountedList : KSerializer<Int> {
    private val list = ListSerializer(JsonElement.serializer())
    override val descriptor = list.descriptor

    override fun deserialize(decoder: Decoder): Int {
        val d = decoder.beginStructure(descriptor)
        var n = 0
        while (d.decodeElementIndex(descriptor) != CompositeDecoder.DECODE_DONE) d.decodeSerializableElement(descriptor, n++, JsonElement.serializer())
        d.endStructure(descriptor)
        return n
    }

    override fun serialize(encoder: Encoder, value: Int) = throw SerializationException("read only")
}

/** The parts of a backup file a preview reads; messages and every other key are skipped unread. */
@Serializable
private class BackupFile(
    val format: String = "",
    val createdAt: Long = 0,
    val hub: JsonObject? = null,
    val config: JsonObject? = null,
    val secrets: JsonObject? = null,
    @Serializable(CountedList::class) val agents: Int = 0,
    @Serializable(CountedList::class) val routines: Int = 0,
    @Serializable(CountedList::class) val tasks: Int = 0,
    @Serializable(CountedList::class) val memories: Int = 0,
    @Serializable(CountedList::class) val sessions: Int = 0,
)

/** The words of Backup and restore, the same as the web's backup.tsx. */
object BackupWords {
    /** Same name the hub puts in Content-Disposition (web backupFileName). */
    fun fileName(hubName: String, day: String): String {
        val name = hubName.lowercase().replace(Regex("[^a-z0-9.-]+"), "-").trim('-').ifEmpty { "hub" }
        return "conclave-backup-$name-$day.json"
    }

    /**
     * The file as a backup, or the reason it is not one. Counts and keys come from the sections a
     * restore reads (core restoreBackup), not the file's own counts and includesSecrets, which may be missing or wrong.
     */
    @OptIn(ExperimentalSerializationApi::class)
    fun preview(input: InputStream): Result<BackupPreview> = runCatching {
        val f = try {
            ConclaveJson.decodeFromStream(BackupFile.serializer(), input)
        } catch (_: IllegalArgumentException) {
            // SerializationException is one
            error("This is not a JSON file, or it is damaged. Pick the .json file that a backup saved.")
        }
        if (f.format != "conclave-backup") error("This is not a Conclave backup. Pick the .json file that a backup saved.")
        BackupPreview(
            hubName = (f.hub?.get("name") as? JsonPrimitive)?.contentOrNull.orEmpty(),
            createdAt = f.createdAt,
            // core writes every non-empty string under secrets.providers and secrets.values
            includesSecrets = listOf("providers", "values").any { k -> (f.secrets?.get(k) as? JsonObject)?.values?.any { (it as? JsonPrimitive)?.let { p -> p.isString && p.content.isNotEmpty() } == true } == true },
            counts = BackupCounts(agents = f.agents, routines = f.routines, tasks = f.tasks, memories = f.memories, sessions = f.sessions),
            hasConfig = f.config?.isNotEmpty() == true,
        )
    }

    fun preview(bytes: ByteArray): Result<BackupPreview> = preview(bytes.inputStream())

    /** The confirmation's text: what the restore adds, and what it replaces (core restoreBackup matches agents by file and routines by id). */
    fun confirm(p: BackupPreview, config: Boolean): String {
        val parts = sections(p, config)
        return (if (parts.isEmpty()) "The file adds nothing this hub lacks." else "This hub gets: ${parts.joinToString(", ")}.") +
            (if (p.includesSecrets) " Keys in the file replace this hub's keys of the same name." else "") +
            " Agents with the same file name and routines with the same ID are replaced. This cannot be undone."
    }

    private fun many(n: Int, word: String) = "$n $word" + if (n == 1) "" else "s"

    private fun andList(parts: List<String>) = if (parts.size <= 1) parts.joinToString("") else parts.dropLast(1).joinToString(", ") + " and " + parts.last()

    /** The sections a restore of [p] adds, for the confirmation: settings only when [config]. */
    fun sections(p: BackupPreview, config: Boolean): List<String> = listOfNotNull(
        p.counts.sessions.takeIf { it > 0 }?.let { many(it, "session") },
        p.counts.memories.takeIf { it > 0 }?.let { many(it, "note") },
        p.counts.routines.takeIf { it > 0 }?.let { many(it, "routine") },
        p.counts.tasks.takeIf { it > 0 }?.let { many(it, "task") },
        p.counts.agents.takeIf { it > 0 }?.let { many(it, "agent") },
        "keys and secrets".takeIf { p.includesSecrets },
        "settings".takeIf { config && p.hasConfig },
    )

    /** "Restored 3 sessions and your settings." (web resultSentence). */
    fun result(r: RestoreResult): String {
        val parts = listOfNotNull(
            r.restored.sessions.takeIf { it > 0 }?.let { many(it, "session") },
            r.restored.memories.takeIf { it > 0 }?.let { many(it, "note") },
            r.restored.routines.takeIf { it > 0 }?.let { many(it, "routine") },
            r.restored.tasks.takeIf { it > 0 }?.let { many(it, "task") },
            r.restored.agents.takeIf { it > 0 }?.let { many(it, "agent") },
            r.secrets.takeIf { it > 0 }?.let { many(it, "key") },
            "your settings".takeIf { r.config },
        )
        return if (parts.isEmpty()) "Nothing new to restore. This hub already has everything in the file." else "Restored ${andList(parts)}."
    }
}
