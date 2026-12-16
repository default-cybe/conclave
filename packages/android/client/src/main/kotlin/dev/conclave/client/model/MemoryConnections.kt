package dev.conclave.client.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

// Memory > Connections, Share and Import & export (web features/memory, iPad
// ConclaveKit MemoryConnections.swift, MemoryConnectionForm.swift, MemoryFiles.swift).

/** GET /api/memory/connections: another memory store. Credentials come back masked; the app sends options back only from Edit. */
@Serializable
data class MemoryConnection(
    val id: String,
    val name: String = "",
    val type: String = "",
    val enabled: Boolean = true,
    /** mirror, read or external. */
    val mode: String = "mirror",
    val search: Boolean = true,
    val options: JsonObject = JsonObject(emptyMap()),
    val status: MemoryConnectionStatus = MemoryConnectionStatus(),
    val capabilities: JsonObject = JsonObject(emptyMap()),
)

@Serializable
data class MemoryConnectionStatus(
    val state: String = "unknown",
    val lastError: String? = null,
    val failures: Int = 0,
    val retryAt: Long? = null,
    val imported: Int = 0,
    val lastSync: JsonObject? = null,
)

/** POST /api/memory/connections/:id/test and /api/memory/connections/test. */
@Serializable
data class MemoryConnectionTest(
    val ok: Boolean = false,
    val latencyMs: Long = 0,
    val steps: List<Step> = emptyList(),
    val error: String? = null,
    val hint: String? = null,
) {
    @Serializable
    data class Step(val step: String = "", val ok: Boolean = false, val detail: String? = null)
}

/** POST /api/memory/connections/:id/sync. */
@Serializable
data class MemorySyncResult(val added: Int = 0, val updated: Int = 0, val removed: Int = 0, val unchanged: Int = 0, val skipped: Int = 0)

/** GET /api/memory/connections/presets: a store type the Add form offers. */
@Serializable
data class MemoryConnectionPreset(
    val key: String,
    val type: String = "",
    val label: String = "",
    val description: String = "",
    /** name, mode, search, timeoutMs and options the form starts from. */
    val template: JsonObject = JsonObject(emptyMap()),
    /** Option keys the form shows, in order; a trailing ? marks optional ones. */
    val fields: List<String> = emptyList(),
)

/** GET /api/mcp-server/snippets: the hub's own MCP endpoint for other CLIs. */
@Serializable
data class McpServerSnippets(
    val url: String = "",
    val tools: List<Tool> = emptyList(),
    val tokenEnv: String = "CONCLAVE_TOKEN",
    val http: List<Step> = emptyList(),
    val stdio: List<Step> = emptyList(),
    val notes: List<String> = emptyList(),
) {
    @Serializable
    data class Tool(val name: String = "", val description: String = "", val readOnly: Boolean = false)

    @Serializable
    data class Step(val cli: String = "", val command: String? = null, val file: String = "", val snippet: String = "", val note: String? = null)
}

/** POST /api/memory/import, with dryRun for the preview. [added] and [updated] are the saved notes; only their counts are shown. */
@Serializable
data class MemoryFileImport(
    val files: List<File> = emptyList(),
    val added: List<JsonElement> = emptyList(),
    val updated: List<JsonElement> = emptyList(),
    val proposed: List<Proposed> = emptyList(),
    val proposedUpdates: List<Update> = emptyList(),
    val dropped: Int = 0,
) {
    @Serializable
    data class File(
        val path: String = "",
        /** claude-code, codex, gemini, opencode or file. */
        val source: String = "file",
        /** global or project. */
        val scope: String = "global",
        /** imported, unchanged, missing, empty, error or preview. */
        val status: String = "preview",
        val added: Int = 0,
        val updated: Int = 0,
        val error: String? = null,
    )

    @Serializable
    data class Proposed(val content: String = "", val kind: String = "fact", val scope: String = "global", val file: String = "")

    @Serializable
    data class Update(val id: String = "", val content: String = "", val file: String = "")
}

/** GET /api/memory/export: the markdown files, not written anywhere. */
@Serializable
data class MemoryExport(val layout: String = "single", val files: List<File> = emptyList(), val count: Int = 0) {
    @Serializable
    data class File(val path: String = "", val content: String = "")
}

/** POST /api/memory/export: what was written on the device. */
@Serializable
data class MemoryExportWritten(val dir: String = "", val files: List<String> = emptyList(), val count: Int = 0)

/** POST /api/import/upload: scan it as device "upload:<uploadId>". */
@Serializable
data class ImportUpload(val uploadId: String = "", val source: String = "", val items: Int = 0)
