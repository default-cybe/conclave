package dev.conclave.client

import dev.conclave.client.model.ImportUpload
import dev.conclave.client.model.McpServerSnippets
import dev.conclave.client.model.MemoryConnection
import dev.conclave.client.model.MemoryConnectionPreset
import dev.conclave.client.model.MemoryConnectionTest
import dev.conclave.client.model.MemoryExport
import dev.conclave.client.model.MemoryExportWritten
import dev.conclave.client.model.MemoryFileImport
import dev.conclave.client.model.MemorySyncResult
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// Memory > Connections, Share and Import & export (web features/memory; iPad
// ConclaveKit MemoryConnections.swift, MemoryConnectionForm.swift, MemoryFiles.swift).

suspend fun ConclaveClient.memoryConnections(): List<MemoryConnection> =
    get(p("api", "memory", "connections"), ListSerializer(MemoryConnection.serializer()))

suspend fun ConclaveClient.memoryConnectionPresets(): List<MemoryConnectionPreset> =
    get(p("api", "memory", "connections", "presets"), ListSerializer(MemoryConnectionPreset.serializer()))

suspend fun ConclaveClient.addMemoryConnection(input: JsonObject): MemoryConnection =
    sendJson("POST", p("api", "memory", "connections"), input, MemoryConnection.serializer())

/** Tests the unsaved form; nothing is saved. */
suspend fun ConclaveClient.testMemoryConnectionConfig(input: JsonObject): MemoryConnectionTest =
    sendJson("POST", p("api", "memory", "connections", "test"), input, MemoryConnectionTest.serializer())

suspend fun ConclaveClient.updateMemoryConnection(id: String, patch: JsonObject): MemoryConnection =
    sendJson("PATCH", p("api", "memory", "connections", id), patch, MemoryConnection.serializer())

suspend fun ConclaveClient.testMemoryConnection(id: String): MemoryConnectionTest =
    sendJson("POST", p("api", "memory", "connections", id, "test"), null, MemoryConnectionTest.serializer())

suspend fun ConclaveClient.syncMemoryConnection(id: String): MemorySyncResult =
    sendJson("POST", p("api", "memory", "connections", id, "sync"), null, MemorySyncResult.serializer())

/** Removes the notes this connection imported. */
suspend fun ConclaveClient.clearImportedMemory(id: String) = sendUnit("DELETE", p("api", "memory", "connections", id, "imported"))

/** Also removes the notes it imported unless [keepImported]. */
suspend fun ConclaveClient.removeMemoryConnection(id: String, keepImported: Boolean) {
    call<Unit>("DELETE", p("api", "memory", "connections", id), mapOf("keepImported" to if (keepImported) "1" else null), null, null)
}

suspend fun ConclaveClient.mcpServerSnippets(): McpServerSnippets = get(p("api", "mcp-server", "snippets"), McpServerSnippets.serializer())

suspend fun ConclaveClient.importMemoryFiles(device: String, cwd: String?, force: Boolean, dryRun: Boolean): MemoryFileImport =
    sendJson(
        "POST", p("api", "memory", "import"),
        buildJsonObject {
            put("device", device)
            put("force", force)
            put("dryRun", dryRun)
            if (!cwd.isNullOrBlank()) put("cwd", cwd)
        },
        MemoryFileImport.serializer(),
    )

suspend fun ConclaveClient.exportMemory(layout: String, includeImported: Boolean): MemoryExport =
    get(p("api", "memory", "export"), MemoryExport.serializer(), mapOf("layout" to layout, "includeImported" to if (includeImported) "1" else null))

suspend fun ConclaveClient.exportMemoryTo(dir: String, device: String, layout: String, includeImported: Boolean): MemoryExportWritten =
    sendJson(
        "POST", p("api", "memory", "export"),
        buildJsonObject {
            put("dir", dir)
            put("device", device)
            put("layout", layout)
            put("includeImported", includeImported)
        },
        MemoryExportWritten.serializer(),
    )

/** A claude.ai or ChatGPT export ([source] claude-ai or chatgpt): the zip, or its conversations.json, as raw bytes. */
suspend fun ConclaveClient.uploadImport(source: String, bytes: ByteArray, name: String, contentType: String = "application/octet-stream"): ImportUpload =
    sendBytes("POST", p("api", "import", "upload"), bytes, contentType, ImportUpload.serializer(), mapOf("source" to source, "name" to name.take(200)))
