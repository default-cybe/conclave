package dev.conclave.client

import dev.conclave.client.model.McpStatus
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

// Extensions page, part 2 (#512): MCP servers, Sources, Tools, Hooks and Recipes.
// The same calls and shapes as packages/core/src/client/index.ts (mcp*, extensionSources,
// toolsDetail, checkTool, hooks*, hookRecipe*, builtinHooks, projectTrust).
// Names differ from part 1's (#555) ExtensionSourceInfo, McpTestResult, ProjectTrustInfo,
// extensionSources and projectTrust so both PRs compile in either merge order.
// shortcut: two shapes per endpoint, fold them into one after both PRs land.

@Serializable
data class McpTest(val ok: Boolean = false, val ms: Long = 0, val tools: Int = 0, val error: String? = null)

@Serializable
data class McpToolDto(val name: String, val fullName: String = "", val description: String? = null, val inputSchema: JsonObject? = null, val readOnly: Boolean = false)

/** content is a string or a list of { type, text }. */
@Serializable
data class McpCallResult(val content: JsonElement? = null, val isError: Boolean = false)

@Serializable
data class McpConnectStep(val cli: String, val command: String? = null, val file: String = "", val snippet: String = "", val note: String? = null)

@Serializable
data class McpConnectRun(val cli: String, val command: String? = null, val exitCode: Int? = null, val stdout: String = "", val stderr: String = "", val skipped: String? = null)

@Serializable
data class ExtSourceCounts(val agents: Int = 0, val skills: Int = 0, val commands: Int = 0)

/** toggle is a compat key, a list of keys, or null (always on). */
@Serializable
data class ExtSource(val id: String, val label: String = "", val on: Boolean = false, val toggle: JsonElement? = null, val paths: List<String> = emptyList(), val counts: ExtSourceCounts = ExtSourceCounts())

@Serializable
data class ToolAgentAccess(val name: String, val visible: Boolean = false, val why: String? = null)

@Serializable
data class ToolPermissionInfo(val decision: String = "ask", val reason: String = "", val rule: String? = null, val ruleSource: String? = null)

@Serializable
data class ToolDetail(
    val name: String,
    val description: String = "",
    val readOnly: Boolean = false,
    val server: String? = null,
    val kind: String = "builtin",
    val group: String = "other",
    val agents: List<ToolAgentAccess> = emptyList(),
    val permission: ToolPermissionInfo = ToolPermissionInfo(),
    val hooks: Map<String, Int> = emptyMap(),
    val optIn: Boolean = false,
)

@Serializable
data class ToolCheckResult(val decision: String = "ask", val reason: String = "", val rule: String? = null, val ruleSource: String? = null, val dangerous: JsonElement? = null, val hooks: Int = 0)

@Serializable
data class TrustInfo(val cwd: String = "", val trusted: Boolean = false, val hooks: Int = 0, val allow: Int = 0, val mcpServers: Int = 0, val files: List<String> = emptyList(), val hunt: Boolean = false)

@Serializable
data class HookHandler(
    val type: String = "command",
    val command: String? = null,
    val prompt: String? = null,
    val args: List<String>? = null,
    val model: String? = null,
    val timeout: Double? = null,
    @kotlinx.serialization.SerialName("if") val ifRule: String? = null,
    val async: Boolean? = null,
    val shell: String? = null,
    val plugin: String? = null,
    val pluginRoot: String? = null,
    val recipe: String? = null,
    val onFailure: String? = null,
    val once: Boolean? = null,
    val statusMessage: String? = null,
    val suppressOutput: Boolean? = null,
    val server: String? = null,
    val tool: String? = null,
    val input: JsonObject? = null,
    val allowWrite: Boolean? = null,
    val additionalContextLimit: Int? = null,
    val tokensPerSession: Int? = null,
)

@Serializable
data class HookGroup(val matcher: String? = null, val source: String = "config", val path: String? = null, val plugin: String? = null, val index: Int = 0, val active: Boolean = true, val editable: Boolean = false, val hooks: List<HookHandler> = emptyList())

@Serializable
data class HookRun(
    val event: String = "",
    val type: String = "command",
    val label: String = "",
    val plugin: String? = null,
    val exitCode: Int? = null,
    val stdout: String? = null,
    val stderr: String? = null,
    val durationMs: Long = 0,
    val timedOut: Boolean? = null,
    val result: String = "",
    val contextChars: Int? = null,
    val note: String? = null,
    val recipe: String? = null,
    val at: Long = 0,
    val sessionId: String = "",
)

@Serializable
data class HookEventInfo(val event: String, val gloss: String = "", val matcherValue: String? = null, val fires: Boolean = true, val groups: List<HookGroup> = emptyList(), val last: List<HookRun> = emptyList())

@Serializable
data class HookLintIssue(val level: String = "warn", val event: String = "", val group: Int = 0, val handler: Int? = null, val text: String = "", val fix: JsonObject? = null, val path: String? = null, val plugins: List<String>? = null)

@Serializable
data class HooksOverview(val events: List<HookEventInfo> = emptyList(), val trust: TrustInfo? = null, val lint: List<HookLintIssue>? = null)

@Serializable
data class HookTestResult(
    val blocked: Boolean = false,
    val reason: String? = null,
    val permissionDecision: String? = null,
    val updatedInput: JsonObject? = null,
    val updatedToolOutput: JsonElement? = null,
    val additionalContext: List<String> = emptyList(),
    val systemMessages: List<String> = emptyList(),
    val trace: List<HookRun> = emptyList(),
    val modelWouldSee: String = "",
)

/** hooks is a HooksConfig: event to [{ matcher?, hooks: [handler] }]. */
@Serializable
data class HookImportResult(val hooks: JsonObject = JsonObject(emptyMap()), val skipped: List<String> = emptyList(), val notes: List<String> = emptyList())

@Serializable
data class RecipeInstall(val scope: String = "user", val cwd: String? = null, val device: String? = null, val env: Map<String, String> = emptyMap(), val installedAt: Long = 0)

@Serializable
data class RecipeReady(val ok: Boolean = true, val missing: List<String> = emptyList())

@Serializable
data class RecipeHandler(val event: String = "", val matcher: String? = null, @kotlinx.serialization.SerialName("if") val ifRule: String? = null, val type: String = "command", val command: String? = null, val prompt: String? = null, val timeout: Double? = null, val async: Boolean? = null, val runOn: String = "hub")

@Serializable
data class RecipeEnv(val name: String, val default: String = "", val description: String = "")

@Serializable
data class RecipeTestCase(val name: String, val event: String = "", val matcherValue: String? = null, val input: JsonObject = JsonObject(emptyMap()))

/** GET /api/hooks/recipes rows, and GET /api/hooks/recipes/<id> (script, tests and scriptPath set). */
@Serializable
data class HookRecipe(
    val id: String,
    val title: String = "",
    val summary: String = "",
    val category: String = "",
    val recommended: Boolean = false,
    val handlers: List<RecipeHandler> = emptyList(),
    val needs: List<String> = emptyList(),
    val env: List<RecipeEnv>? = null,
    val targets: List<String> = emptyList(),
    val budget: String = "",
    val safety: String = "",
    val source: String? = null,
    val scriptBytes: Int? = null,
    val testCount: Int? = null,
    val installed: List<RecipeInstall> = emptyList(),
    val ready: RecipeReady = RecipeReady(),
    val script: String? = null,
    val tests: List<RecipeTestCase>? = null,
    val scriptPath: String? = null,
)

@Serializable
data class RecipeTestResult(val name: String, val ok: Boolean = false, val why: String? = null, val trace: HookRun? = null)

@Serializable
data class RecipeInstallResult(val tests: List<RecipeTestResult> = emptyList(), val installed: RecipeInstall = RecipeInstall(), val file: String = "", val note: String? = null)

@Serializable
data class RecipeRemoved(val removed: Int = 0)

@Serializable
data class BuiltinHook(
    val id: String,
    val event: String = "",
    val label: String = "",
    val description: String = "",
    val enabled: Boolean = false,
    val canDisable: Boolean = true,
    val budgetChars: Int? = null,
    val lastRun: HookRun? = null,
    val tokensPerSession: Int? = null,
    val setting: String? = null,
    val onFor: String? = null,
)

private fun cwdQ(cwd: String?) = mapOf("cwd" to cwd)

// ---------------------------------------------------------------- MCP servers

suspend fun ConclaveClient.mcpServers(): List<McpStatus> = get(p("api", "mcp"), ListSerializer(McpStatus.serializer()))
suspend fun ConclaveClient.restartMcp(name: String): McpStatus = sendJson("POST", p("api", "mcp", name, "restart"), null, McpStatus.serializer())
suspend fun ConclaveClient.testMcp(name: String): McpTest = sendJson("POST", p("api", "mcp", name, "test"), null, McpTest.serializer())
suspend fun ConclaveClient.mcpTools(name: String): List<McpToolDto> = get(p("api", "mcp", name, "tools"), ListSerializer(McpToolDto.serializer()))
suspend fun ConclaveClient.callMcpTool(name: String, tool: String, args: JsonObject): McpCallResult =
    sendJson("POST", p("api", "mcp", name, "call"), buildJsonObject { put("tool", tool); put("args", args) }, McpCallResult.serializer())

/** [config] is an McpServerConfig object (command/args/env, or type/url/headers). */
suspend fun ConclaveClient.addMcpServer(name: String, config: JsonObject): McpStatus =
    sendJson("POST", p("api", "mcp"), buildJsonObject { put("name", name); put("config", config); put("scope", "user") }, McpStatus.serializer())
suspend fun ConclaveClient.updateMcpServer(name: String, enabled: Boolean? = null, config: JsonObject? = null): McpStatus =
    sendJson("PATCH", p("api", "mcp", name), buildJsonObject { enabled?.let { put("enabled", it) }; config?.let { put("config", it) } }, McpStatus.serializer())
suspend fun ConclaveClient.removeMcpServer(name: String) = sendUnit("DELETE", p("api", "mcp", name))
suspend fun ConclaveClient.startMcpOAuth(name: String): String =
    sendJson("POST", p("api", "mcp", name, "oauth", "start"), JsonObject(emptyMap()), MapSerializer(String.serializer(), String.serializer()))["authorizeUrl"].orEmpty()
suspend fun ConclaveClient.disconnectMcpOAuth(name: String): McpStatus = sendJson("DELETE", p("api", "mcp", name, "oauth"), null, McpStatus.serializer())
suspend fun ConclaveClient.importMcp(from: String, text: String): Map<String, JsonObject> =
    sendJson("POST", p("api", "mcp", "import"), buildJsonObject { put("from", from); put("text", text) }, MapSerializer(String.serializer(), JsonObject.serializer()))
suspend fun ConclaveClient.mcpConnectPlan(name: String): List<McpConnectStep> = get(p("api", "mcp", name, "connect"), ListSerializer(McpConnectStep.serializer()))
suspend fun ConclaveClient.connectMcp(name: String, device: String, clis: List<String>): List<McpConnectRun> =
    sendJson("POST", p("api", "mcp", name, "connect"), buildJsonObject { put("device", device); put("clis", buildJsonArray { clis.forEach { add(JsonPrimitive(it)) } }) }, ListSerializer(McpConnectRun.serializer()))

// ---------------------------------------------------------------- sources and tools

suspend fun ConclaveClient.extSources(cwd: String? = null): List<ExtSource> = get(p("api", "extensions", "sources"), ListSerializer(ExtSource.serializer()), cwdQ(cwd))
suspend fun ConclaveClient.toolsDetail(cwd: String? = null, agent: String? = null): List<ToolDetail> =
    get(p("api", "tools"), ListSerializer(ToolDetail.serializer()), mapOf("cwd" to cwd, "agent" to agent))
suspend fun ConclaveClient.checkTool(tool: String, input: JsonObject?, agent: String?, mode: String?, cwd: String?): ToolCheckResult =
    sendJson("POST", p("api", "tools", "check"), buildJsonObject {
        put("tool", tool); input?.let { put("input", it) }; agent?.let { put("agent", it) }; mode?.let { put("mode", it) }; cwd?.let { put("cwd", it) }
    }, ToolCheckResult.serializer())

// ---------------------------------------------------------------- hooks

// named apart from the member ConclaveClient.hooks(), whose older shape would shadow this one
suspend fun ConclaveClient.hooksOverview(cwd: String? = null): HooksOverview = get(p("api", "hooks"), HooksOverview.serializer(), cwdQ(cwd))

/** Replaces the whole scope: [hooks] is the full HooksConfig of user (config.json) or project (.conclave/settings.json). */
suspend fun ConclaveClient.saveHooks(scope: String, cwd: String?, hooks: JsonObject) =
    sendUnit("PUT", p("api", "hooks"), buildJsonObject { put("scope", scope); if (scope == "project" && cwd != null) put("cwd", cwd); put("hooks", hooks) })

/** [only] is { source, plugin, index, path } to run one group. */
suspend fun ConclaveClient.testHook(event: String, input: JsonObject?, matcherValue: String?, cwd: String?, only: JsonObject?): HookTestResult =
    sendJson("POST", p("api", "hooks", "test"), buildJsonObject {
        put("event", event); input?.let { put("input", it) }; matcherValue?.let { put("matcherValue", it) }; cwd?.let { put("cwd", it) }; only?.let { put("only", it) }
    }, HookTestResult.serializer())
suspend fun ConclaveClient.importHooks(from: String, cwd: String?): HookImportResult =
    sendJson("POST", p("api", "hooks", "import"), buildJsonObject { put("from", from); cwd?.let { put("cwd", it) } }, HookImportResult.serializer())
suspend fun ConclaveClient.fixHook(issue: HookLintIssue, cwd: String?) =
    sendUnit("POST", p("api", "hooks", "fix"), buildJsonObject {
        put("path", issue.path.orEmpty()); cwd?.let { put("cwd", it) }; put("event", issue.event); put("group", issue.group); issue.handler?.let { put("handler", it) }; put("text", issue.text)
    })
/** The hub's lint for a HooksConfig as typed, before it is saved. */
suspend fun ConclaveClient.lintHooks(hooks: JsonObject): List<HookLintIssue> =
    sendJson("POST", p("api", "hooks", "lint"), buildJsonObject { put("hooks", hooks) }, ListSerializer(HookLintIssue.serializer()))
suspend fun ConclaveClient.hookRecipes(cwd: String? = null): List<HookRecipe> = get(p("api", "hooks", "recipes"), ListSerializer(HookRecipe.serializer()), cwdQ(cwd))
suspend fun ConclaveClient.hookRecipe(id: String): HookRecipe = get(p("api", "hooks", "recipes", id), HookRecipe.serializer())
suspend fun ConclaveClient.testHookRecipe(id: String): List<RecipeTestResult> = sendJson("POST", p("api", "hooks", "recipes", id, "test"), null, ListSerializer(RecipeTestResult.serializer()))

/** [req] is a RecipeInstallRequest: scope, cwd, env, target { cli, device }, skipTests, force. */
suspend fun ConclaveClient.installHookRecipe(id: String, req: JsonObject): RecipeInstallResult =
    sendJson("POST", p("api", "hooks", "recipes", id, "install"), req, RecipeInstallResult.serializer())
suspend fun ConclaveClient.removeHookRecipe(id: String, scope: String?, cwd: String?, cli: String? = null, device: String? = null): Int =
    call("DELETE", p("api", "hooks", "recipes", id), mapOf("scope" to scope, "cwd" to cwd, "cli" to cli, "device" to device), null, RecipeRemoved.serializer())?.removed ?: 0
suspend fun ConclaveClient.builtinHooks(): List<BuiltinHook> = get(p("api", "hooks", "builtin"), ListSerializer(BuiltinHook.serializer()))
suspend fun ConclaveClient.setBuiltinHook(id: String, enabled: Boolean? = null, budgetChars: Int? = null): BuiltinHook =
    sendJson("PATCH", p("api", "hooks", "builtin", id), buildJsonObject { enabled?.let { put("enabled", it) }; budgetChars?.let { put("budgetChars", it) } }, BuiltinHook.serializer())
suspend fun ConclaveClient.trustOf(cwd: String): TrustInfo = get(p("api", "trust"), TrustInfo.serializer(), cwdQ(cwd))
suspend fun ConclaveClient.setTrust(cwd: String, trusted: Boolean): TrustInfo =
    sendJson("POST", p("api", "trust"), buildJsonObject { put("cwd", cwd); put("trusted", trusted) }, TrustInfo.serializer())
