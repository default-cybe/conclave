package dev.conclave.client

import dev.conclave.client.model.AgentDef
import dev.conclave.client.model.CommandDef
import dev.conclave.client.model.SkillDef
import dev.conclave.client.logic.StateTone
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

// Extensions (#512): the same calls as extensionsOverview, extensionsInventory,
// extensionSources, learnedSkills, plugins, pluginDetail, searchMarketplace,
// addMarketplace, projectTrust and catalog* in packages/core/src/client/index.ts.

@Serializable
data class ExtensionProblem(val kind: String = "", val name: String? = null, val event: String? = null, val message: String = "")

@Serializable
data class ProjectTrustInfo(
    val cwd: String = "",
    val trusted: Boolean = false,
    val hooks: Int = 0,
    val allow: Int = 0,
    val mcpServers: Int = 0,
    val files: List<String> = emptyList(),
    /** A Security hunt worked in the folder, so the hub keeps it apart until it is trusted. */
    val hunt: Boolean = false,
)

@Serializable
data class ExtCounts(
    val tools: Int = 0,
    val mcpTools: Int = 0,
    val agents: Int = 0,
    val skills: Int = 0,
    val commands: Int = 0,
    val hookHandlers: Int = 0,
    val plugins: Installed = Installed(),
    val mcpServers: Servers = Servers(),
) {
    @Serializable
    data class Installed(val installed: Int = 0, val enabled: Int = 0)

    @Serializable
    data class Servers(val enabled: Int = 0, val connected: Int = 0)
}

@Serializable
data class ExtensionsOverview(
    val counts: ExtCounts = ExtCounts(),
    val compat: Map<String, Boolean> = emptyMap(),
    /** CLI versions on the hub; null when not installed. */
    val clis: Map<String, String?> = emptyMap(),
    val problems: List<ExtensionProblem> = emptyList(),
    val trust: ProjectTrustInfo? = null,
)

@Serializable
data class InventoryItem(
    val kind: String = "",
    val name: String = "",
    val description: String? = null,
    val source: String = "",
    val plugin: String? = null,
    val path: String? = null,
    val scope: String = "",
    val active: Boolean = true,
    val shadowedBy: String? = null,
    val learned: Boolean = false,
)

@Serializable
data class ExtensionSourceInfo(
    val id: String = "",
    val label: String = "",
    val on: Boolean = false,
    val paths: List<String> = emptyList(),
    val counts: Counts = Counts(),
) {
    @Serializable
    data class Counts(val agents: Int = 0, val skills: Int = 0, val commands: Int = 0)
}

@Serializable
data class LearnedSkill(
    val name: String,
    val description: String = "",
    val path: String = "",
    val enabled: Boolean = true,
    val disabledReason: String? = null,
    val sessionId: String? = null,
    val sessionTitle: String? = null,
    val project: String? = null,
    val created: String = "",
    val updated: String = "",
    val lastUsedAt: Long? = null,
    val uses: Int? = null,
    val body: String? = null,
)

@Serializable
data class PluginManifest(
    val name: String = "",
    val version: String? = null,
    val description: String? = null,
    /** A string or { name, email, url }. */
    val author: JsonElement? = null,
    val homepage: String? = null,
    val repository: String? = null,
    val license: String? = null,
    val keywords: List<String> = emptyList(),
)

/** GET /api/plugins/:name. The list (GET /api/plugins) has the same fields without the parts. */
@Serializable
data class PluginDetail(
    val name: String,
    val dir: String = "",
    val manifest: PluginManifest = PluginManifest(),
    val enabled: Boolean = true,
    val source: String = "",
    val installedAt: Long = 0,
    val version: String? = null,
    val hooksEnabled: Boolean? = null,
    val depsCommand: String? = null,
    val agents: List<AgentDef> = emptyList(),
    val skills: List<SkillDef> = emptyList(),
    val commands: List<CommandDef> = emptyList(),
    /** event -> [{ matcher, hooks: [{ command | prompt }] }] */
    val hooks: Map<String, List<JsonObject>> = emptyMap(),
    val mcpServers: Map<String, JsonObject> = emptyMap(),
)

@Serializable
data class MarketplaceItem(
    val name: String,
    val description: String? = null,
    val category: String? = null,
    val version: String? = null,
    val marketplace: String = "",
    val sourceKind: String = "",
    val installed: Boolean = false,
    val enabled: Boolean = false,
    val install: String = "",
)

@Serializable
data class MarketplaceSearch(val marketplaces: List<Marketplace> = emptyList(), val results: List<MarketplaceItem> = emptyList()) {
    @Serializable
    data class Marketplace(val name: String, val plugins: Int = 0)
}

@Serializable
data class CatalogInstalledRef(val id: String = "", val kind: String = "", val ref: String = "", val href: String = "", val version: String? = null, val sha: String? = null, val matchedBy: String = "")

@Serializable
data class CatalogNeed(val bin: String = "", val where: String = "hub", val why: String = "")

@Serializable
data class CatalogReady(val ok: Boolean = true, val missing: List<CatalogNeed> = emptyList())

@Serializable
data class CatalogInput(
    val name: String,
    val label: String = "",
    val description: String = "",
    val required: Boolean = false,
    val secret: Boolean = false,
    val secretKey: String? = null,
    val default: String? = null,
)

@Serializable
data class CatalogItem(
    val id: String,
    val kind: String = "",
    val name: String = "",
    val repo: String? = null,
    val url: String? = null,
    val stars: Int? = null,
    val starsAt: String? = null,
    val description: String = "",
    val category: String = "",
    val tags: List<String> = emptyList(),
    val license: String? = null,
    val updatedAt: String? = null,
    val archived: Boolean = false,
    /** { type, ... }: type "routine" hands off to Routines. */
    val install: JsonObject = JsonObject(emptyMap()),
    val inputs: List<CatalogInput> = emptyList(),
    val touches: List<String> = emptyList(),
    val needs: List<CatalogNeed> = emptyList(),
    val recommended: Boolean = false,
    val must: Boolean = false,
    val rank: Int? = null,
    val source: String = "",
    val fit: String? = null,
    val risk: String? = null,
    val installed: CatalogInstalledRef? = null,
    val updateAvailable: Boolean = false,
    val ready: CatalogReady = CatalogReady(),
)

@Serializable
data class CatalogPage(val items: List<CatalogItem> = emptyList(), val total: Int = 0, val next: String? = null)

@Serializable
data class CatalogSearchResult(val items: List<CatalogItem> = emptyList(), val page: Int = 1, val more: Boolean = false, val note: String? = null)

@Serializable
data class PreviewFile(val path: String, val bytes: Long = 0, val role: String = "other", val executable: Boolean = false)

@Serializable
data class PreviewWarning(val level: String = "info", val text: String = "")

@Serializable
data class PreviewStep(val say: String = "", val run: String? = null, val on: String? = null)

@Serializable
data class PreviewHook(val event: String = "", val matcher: String? = null, val interpreter: String = "", val command: String? = null, val network: Boolean = false)

/** An MCP server the install saves: the program it starts or the URL it calls. */
@Serializable
data class PreviewMcpServer(val name: String = "", val config: JsonObject = JsonObject(emptyMap()))

@Serializable
data class PreviewNeed(val bin: String = "", val where: String = "hub", val why: String = "", val found: Boolean? = null, val checkedOn: String = "")

@Serializable
data class InstallPreview(
    val planId: String,
    val expiresAt: Long = 0,
    val item: CatalogItem,
    val sha: String? = null,
    val steps: List<PreviewStep> = emptyList(),
    val inputs: List<CatalogInput> = emptyList(),
    val files: List<PreviewFile> = emptyList(),
    val totalBytes: Long = 0,
    val equivalent: String? = null,
    val hooks: List<PreviewHook> = emptyList(),
    val mcpServers: List<PreviewMcpServer> = emptyList(),
    val scripts: List<String> = emptyList(),
    val license: String? = null,
    val needs: List<PreviewNeed> = emptyList(),
    val touches: List<String> = emptyList(),
    val warnings: List<PreviewWarning> = emptyList(),
    val handoff: Handoff? = null,
) {
    @Serializable
    data class Handoff(val label: String = "", val href: String = "")
}

/** POST /api/catalog/installed/:id/update-preview: what changed upstream, and the plan to update with. */
@Serializable
data class UpdatePreview(
    val planId: String,
    val from: String = "",
    val to: String = "",
    val changes: List<Change> = emptyList(),
    val needsReview: Boolean = false,
    val warnings: List<PreviewWarning> = emptyList(),
) {
    @Serializable
    data class Change(val path: String, val change: String = "", val executable: Boolean = false)
}

@Serializable
data class McpTestResult(val ok: Boolean = false, val ms: Long = 0, val tools: Int = 0, val error: String? = null)

@Serializable
data class CatalogInstallResult(
    val ok: Boolean = false,
    val installed: CatalogInstalledRef = CatalogInstalledRef(),
    val test: McpTestResult? = null,
    val warnings: List<String> = emptyList(),
    val next: List<Link> = emptyList(),
) {
    @Serializable
    data class Link(val label: String = "", val href: String = "")
}

private fun q(cwd: String?, vararg more: Pair<String, Any?>): Map<String, Any?> = mapOf("cwd" to cwd, *more).filterValues { it != null }

suspend fun ConclaveClient.extensionsOverview(cwd: String?): ExtensionsOverview =
    get(p("api", "extensions", "overview"), ExtensionsOverview.serializer(), q(cwd))

suspend fun ConclaveClient.extensionsInventory(cwd: String?, kind: String? = null): List<InventoryItem> =
    get(p("api", "extensions", "inventory"), ListSerializer(InventoryItem.serializer()), q(cwd, "kind" to kind))

suspend fun ConclaveClient.extensionSources(cwd: String?): List<ExtensionSourceInfo> =
    get(p("api", "extensions", "sources"), ListSerializer(ExtensionSourceInfo.serializer()), q(cwd))

suspend fun ConclaveClient.projectTrust(cwd: String): ProjectTrustInfo =
    get(p("api", "trust"), ProjectTrustInfo.serializer(), mapOf("cwd" to cwd))

suspend fun ConclaveClient.setProjectTrust(cwd: String, trusted: Boolean): ProjectTrustInfo =
    sendJson("POST", p("api", "trust"), buildJsonObject { put("cwd", JsonPrimitive(cwd)); put("trusted", JsonPrimitive(trusted)) }, ProjectTrustInfo.serializer())

suspend fun ConclaveClient.learnedSkillList(): List<LearnedSkill> =
    get(p("api", "skills", "learned"), ListSerializer(LearnedSkill.serializer()))

suspend fun ConclaveClient.learnedSkillDetail(name: String): LearnedSkill =
    get(p("api", "skills", "learned", name), LearnedSkill.serializer())

suspend fun ConclaveClient.setLearnedSkillEnabled(name: String, enabled: Boolean): LearnedSkill =
    sendJson("PATCH", p("api", "skills", "learned", name), buildJsonObject { put("enabled", JsonPrimitive(enabled)) }, LearnedSkill.serializer())

suspend fun ConclaveClient.removeLearnedSkill(name: String) = sendUnit("DELETE", p("api", "skills", "learned", name))

suspend fun ConclaveClient.pluginList(): List<PluginDetail> = get(p("api", "plugins"), ListSerializer(PluginDetail.serializer()))

suspend fun ConclaveClient.pluginDetail(name: String): PluginDetail = get(p("api", "plugins", name), PluginDetail.serializer())

/** Every installed plugin with its parts, the details read at the same time (web loadInstalled). One that fails keeps its list entry. */
suspend fun ConclaveClient.pluginsWithDetail(): List<PluginDetail> = coroutineScope {
    pluginList().map { p -> async { runCatching { pluginDetail(p.name) }.getOrDefault(p) } }.awaitAll()
}

suspend fun ConclaveClient.setPluginEnabled(name: String, enabled: Boolean) =
    sendUnit("PATCH", p("api", "plugins", name), buildJsonObject { put("enabled", JsonPrimitive(enabled)) })

suspend fun ConclaveClient.setPluginHooks(name: String, on: Boolean) =
    sendUnit("PATCH", p("api", "plugins", name), buildJsonObject { put("hooks", JsonPrimitive(on)) })

suspend fun ConclaveClient.installPluginFrom(source: String): PluginDetail =
    sendJson("POST", p("api", "plugins"), buildJsonObject { put("source", JsonPrimitive(source)) }, PluginDetail.serializer())

suspend fun ConclaveClient.updatePlugin(name: String): PluginDetail = sendJson("POST", p("api", "plugins", name, "update"), null, PluginDetail.serializer())

suspend fun ConclaveClient.deletePlugin(name: String) = sendUnit("DELETE", p("api", "plugins", name))

suspend fun ConclaveClient.searchMarketplace(text: String? = null, category: String? = null, marketplace: String? = null): MarketplaceSearch =
    get(p("api", "marketplace", "search"), MarketplaceSearch.serializer(), mapOf("q" to text, "category" to category, "marketplace" to marketplace).filterValues { !it.isNullOrBlank() })

suspend fun ConclaveClient.addMarketplace(source: String) =
    sendUnit("POST", p("api", "marketplace"), buildJsonObject { put("source", JsonPrimitive(source)) })

suspend fun ConclaveClient.catalog(kind: String? = null, cursor: String? = null, limit: Int = 200): CatalogPage =
    get(p("api", "catalog"), CatalogPage.serializer(), mapOf("kind" to kind, "cursor" to cursor, "limit" to limit).filterValues { it != null })

suspend fun ConclaveClient.catalogSearch(text: String, kind: String? = null, page: Int = 1): CatalogSearchResult =
    get(p("api", "catalog", "search"), CatalogSearchResult.serializer(), mapOf("q" to text, "kind" to kind, "page" to page).filterValues { it != null })

suspend fun ConclaveClient.catalogPreview(id: String): InstallPreview =
    sendJson("POST", p("api", "catalog", "preview"), buildJsonObject { put("id", JsonPrimitive(id)) }, InstallPreview.serializer())

/** Secret inputs go in [values] too: the hub saves them to the secrets store, never to the config. */
suspend fun ConclaveClient.catalogInstall(planId: String, values: Map<String, String>, enable: Boolean = true): CatalogInstallResult =
    sendJson(
        "POST",
        p("api", "catalog", "install"),
        buildJsonObject {
            put("planId", JsonPrimitive(planId))
            put("values", JsonObject(values.mapValues { JsonPrimitive(it.value) }))
            put("enable", JsonPrimitive(enable))
        },
        CatalogInstallResult.serializer(),
    )

suspend fun ConclaveClient.catalogRemove(id: String) = sendUnit("DELETE", p("api", "catalog", "installed", id))

suspend fun ConclaveClient.catalogUpdatePreview(id: String): UpdatePreview =
    sendJson("POST", p("api", "catalog", "installed", id, "update-preview"), null, UpdatePreview.serializer())

suspend fun ConclaveClient.catalogUpdate(id: String, planId: String): CatalogInstalledRef =
    sendJson("POST", p("api", "catalog", "installed", id, "update"), buildJsonObject { put("planId", JsonPrimitive(planId)) }, CatalogInstalledRef.serializer())

/** One page of Discover. [next] asks for the page after it: a cursor for the curated list, a page number for a search. */
data class DiscoverPage(val items: List<CatalogItem>, val total: Int?, val next: String?)

suspend fun ConclaveClient.discoverPage(text: String, kind: String?, after: String? = null): DiscoverPage =
    if (text.isEmpty()) {
        catalog(kind, after).let { DiscoverPage(it.items.sortedWith(ExtensionWords.curated), it.total, it.next) }
    } else {
        val page = after?.toIntOrNull() ?: 1
        catalogSearch(text, kind, page).let { DiscoverPage(it.items, null, if (it.more) "${page + 1}" else null) }
    }

/** Words the Extensions screens share, as the web's shared/parts.tsx, plugins/parts.ts and Overview.tsx. */
object ExtensionWords {
    /** "a, b and c". */
    fun andList(items: List<String>): String = if (items.size <= 1) items.joinToString("") else items.dropLast(1).joinToString(", ") + " and " + items.last()

    fun plural(n: Int, word: String) = "$n $word${if (n == 1) "" else "s"}"

    /** Ends a hub message with exactly one period. */
    fun sentence(text: String?): String {
        val t = text.orEmpty().trim()
        return if (t.isEmpty() || t.last() in ".!?") t else "$t."
    }

    private val SCOPE_CLI = mapOf("claude" to "Claude Code", "codex" to "Codex", "opencode" to "OpenCode", "gemini" to "Gemini CLI")

    /** The hub's scope label in words: "claude user" -> "Claude Code user". */
    fun scopeWord(scope: String): String {
        if (scope == "builtin") return "built in"
        if (scope == "~/.agents") return "shared ~/.agents"
        Regex("^\\.agents (.+)$").find(scope)?.let { return "shared .agents in ${it.groupValues[1]}" }
        val m = Regex("^(claude|codex|opencode|gemini) (user|project)(?: (.+))?$").find(scope) ?: return scope
        return listOf(SCOPE_CLI[m.groupValues[1]], m.groupValues[2], m.groupValues[3].ifEmpty { null }).filterNotNull().joinToString(" ")
    }

    private val TIMES = listOf("", "once", "twice", "three times", "four times", "five times")

    /** One problem row: title, the line under it, its state word. Conflicts on one name merge into one row (web mergeConflicts). */
    data class Problem(val kind: String, val title: String, val meta: String, val state: String)

    private val ORDER = mapOf("mcp" to 0, "hook" to 1, "trust" to 2, "event" to 3, "conflict" to 4)

    fun problems(list: List<ExtensionProblem>): List<Problem> {
        data class G(val kind: String, var winner: String? = null, val losers: MutableList<String> = mutableListOf(), val raw: MutableList<String> = mutableListOf())
        val groups = LinkedHashMap<String, G>()
        val out = mutableListOf<Any>()
        for (p in list) {
            if (p.kind != "conflict" || p.name == null) {
                out += p
                continue
            }
            val m = Regex("^(\\w+) defined in (.+) is shadowed by (.+)$").find(p.message)
            val key = "${m?.groupValues?.get(1).orEmpty()}\u0000${p.name}"
            val g = groups.getOrPut(key) { G(m?.groupValues?.get(1).orEmpty()).also { out += key } }
            if (m != null) {
                g.losers += scopeWord(m.groupValues[2])
                g.winner = scopeWord(m.groupValues[3])
            } else g.raw += p.message
        }
        val up = { t: String -> t.replaceFirstChar { it.uppercase() } }
        return out.map { o ->
            if (o is String) {
                val g = groups.getValue(o)
                val name = o.substringAfter('\u0000')
                val kind = if (g.kind.isNotEmpty()) "${up(g.kind)}. " else ""
                val copies = maxOf(2, g.losers.size + 1)
                val meta = if (g.winner != null) "${kind}In use: the ${g.winner} copy. Shadowed: ${andList(g.losers.map { "the $it copy" })}." else g.raw.joinToString(" ") { sentence(it) }
                Problem("conflict", "$name is defined ${TIMES.getOrNull(copies) ?: "$copies times"}", meta, "shadowed")
            } else {
                val p = o as ExtensionProblem
                val timedOut = "timed out" in p.message
                when (p.kind) {
                    "mcp" -> Problem("mcp", "MCP server ${p.name.orEmpty()}", up(sentence(p.message)), "failed")
                    "hook" -> Problem(
                        "hook",
                        listOfNotNull(p.event, "hook", p.name).joinToString(" "),
                        up(sentence(p.message)) + if (timedOut) " Give it a longer timeout, or make the script return sooner." else " Open it to see what it printed.",
                        if (timedOut) "timed out" else "failed",
                    )
                    "event" -> Problem("event", "${p.event.orEmpty()} hooks", p.message, "not fired")
                    "trust" -> Problem("trust", "This folder is not trusted", sentence(p.message), "not trusted")
                    else -> Problem(p.kind, p.kind, p.message, "")
                }
            }
        }.sortedBy { ORDER[it.kind] ?: 9 }
    }

    /** "7 from plugins, 3 yours, 4 from other CLIs" over the copies in use (web byOrigin). */
    fun byOrigin(items: List<InventoryItem>, kind: String): String {
        fun n(ids: List<String>) = items.count { it.active && it.kind == kind && it.source in ids }
        val other = listOf("claude", "codex", "opencode", "gemini", "agents")
        return listOfNotNull(
            n(listOf("builtin")).takeIf { it > 0 }?.let { "$it built in" },
            n(listOf("plugin")).takeIf { it > 0 }?.let { "$it from plugins" },
            n(listOf("user", "project")).takeIf { it > 0 }?.let { "$it yours" },
            n(other).takeIf { it > 0 }?.let { "$it from other CLIs" },
        ).joinToString(", ")
    }

    fun hookCount(d: PluginDetail): Int = d.hooks.values.sumOf { groups -> groups.sumOf { g -> (g["hooks"] as? kotlinx.serialization.json.JsonArray)?.size ?: 0 } }

    /** ["3 agents", "4 commands", "1 skill", "4 hooks", "1 MCP server"], empty parts left out. */
    fun pluginAdds(d: PluginDetail): List<String> = listOfNotNull(
        d.agents.size.takeIf { it > 0 }?.let { plural(it, "agent") },
        d.commands.size.takeIf { it > 0 }?.let { plural(it, "command") },
        d.skills.size.takeIf { it > 0 }?.let { plural(it, "skill") },
        hookCount(d).takeIf { it > 0 }?.let { plural(it, "hook") },
        d.mcpServers.size.takeIf { it > 0 }?.let { plural(it, "MCP server") },
    )

    /** "hookify@claude-plugins-official" -> "claude-plugins-official". */
    fun marketplaceOf(source: String): String? =
        if (source.startsWith("git@")) null else Regex("^[^@/\\s][^@\\s]*@([A-Za-z0-9._-]+)$").find(source)?.groupValues?.get(1)

    fun pluginSource(source: String): String = marketplaceOf(source) ?: when {
        Regex("^(/|~|\\.)").containsMatchIn(source) -> "local folder"
        source.startsWith("github:") || Regex("^[\\w.-]+/[\\w.-]+$").matches(source) -> "GitHub"
        else -> "git"
    }

    fun kindWords(kind: String): String = when (kind) {
        "path" -> "in the marketplace repo"
        "github" -> "GitHub"
        "git" -> "git"
        "url" -> "git URL"
        "git-subdir" -> "folder of a git repo"
        else -> kind
    }

    /** Checks a marketplace source before it is sent: owner/repo, a git URL or a path. */
    fun marketplaceSourceError(s: String): String? {
        val v = s.trim()
        if (v.isEmpty() || Regex("^[\\w.-]+/[\\w.-]+$").matches(v) || Regex("^(https?://|git@|ssh://|git://)").containsMatchIn(v) || v.startsWith("/") || v.startsWith("~")) return null
        return "Use owner/repo for GitHub, a git URL, or a full path on the hub that starts with / or ~."
    }

    /** Words of a command's arguments: quoted ones stay whole (core splitArgs). */
    fun splitArgs(args: String): List<String> = Regex("\"([^\"]*)\"|'([^']*)'|(\\S+)").findAll(args).map { m -> m.groupValues.drop(1).firstOrNull { it.isNotEmpty() } ?: "" }.toList()

    /** A placeholder's number; one too big for an Int is past every argument, so it fills with nothing. */
    private fun index(digits: String): Int = digits.toIntOrNull() ?: Int.MAX_VALUE

    /** A command's text with [args] filled in, as the hub does it (core substituteArgsStyled, web previewCommand). [name] is the command, for gemini. */
    fun substitute(body: String, args: String, style: String? = null, name: String = ""): String {
        val raw = args.trim()
        val t = splitArgs(args)
        return when (style) {
            "numbered" -> body.replace("$$", "\u0000").replace("\$ARGUMENTS", raw)
                .replace(Regex("\\$([1-9])")) { t.getOrNull(it.groupValues[1].toInt() - 1) ?: "" }.replace("\u0000", "$")
            "opencode" -> {
                val nums = Regex("\\$(\\d+)").findAll(body).map { index(it.groupValues[1]) }.filter { it > 0 }.toList()
                if (nums.isEmpty() && "\$ARGUMENTS" !in body) return if (raw.isNotEmpty()) "$body\n\n$raw" else body
                val last = nums.maxOrNull() ?: 0
                body.replace(Regex("\\$(\\d+)")) { m ->
                    val n = index(m.groupValues[1])
                    when {
                        n == 0 -> m.value
                        n == last -> t.drop(n - 1).joinToString(" ")
                        else -> t.getOrNull(n - 1) ?: ""
                    }
                }.replace("\$ARGUMENTS", raw)
            }
            "gemini" -> {
                val shelled = geminiShell(body, raw)
                when {
                    "{{args}}" in shelled -> shelled.replace("{{args}}", raw)
                    raw.isNotEmpty() -> "$shelled\n\n/$name $raw".trimEnd()
                    else -> shelled
                }
            }
            else -> body.replace(Regex("\\\$ARGUMENTS\\[(\\d+)]")) { t.getOrNull(index(it.groupValues[1])) ?: "" }
                .replace("\$ARGUMENTS", raw)
                .replace(Regex("\\$(\\d)(?!\\d)")) { t.getOrNull(it.groupValues[1].toInt()) ?: "" }
        }
    }

    /** Gemini `!{cmd}` blocks with {{args}} inside shell-quoted, as Gemini CLI runs them. Braces nest. */
    private fun geminiShell(body: String, raw: String): String {
        val out = StringBuilder()
        var pos = 0
        var i = body.indexOf("!{")
        while (i != -1) {
            var depth = 1
            var j = i + 2
            while (j < body.length && depth > 0) {
                if (body[j] == '{') depth++ else if (body[j] == '}') depth--
                j++
            }
            if (depth != 0) break
            out.append(body, pos, i).append("!{").append(body.substring(i + 2, j - 1).replace("{{args}}", shellQuote(raw))).append('}')
            pos = j
            i = body.indexOf("!{", j)
        }
        return out.append(body, pos, body.length).toString()
    }

    private fun shellQuote(s: String) = "'" + s.replace("'", "'\\''") + "'"

    /** How a command's arguments fill: the hub's argStyle, else by where it comes from (web Commands styleOf). */
    fun commandStyle(source: String, argStyle: String?): String = argStyle ?: when (source) {
        "codex" -> "numbered"
        "opencode" -> "opencode"
        "gemini" -> "gemini"
        else -> "claude"
    }

    /**
     * The hub's definition of an inventory command (web Commands defFor). /api/commands has no project
     * scope and only the copy in use, so a project or shadowed command has none: read its file then.
     */
    fun commandDef(item: InventoryItem, defs: List<CommandDef>): CommandDef? =
        defs.firstOrNull { it.name == item.name && (item.path == null || it.path == null || it.path == item.path) }

    /** A command read from its file: markdown with frontmatter, or Gemini's TOML (web Commands fromFile). */
    data class CommandFile(val body: String, val description: String?, val argumentHint: String?)

    fun commandFromFile(text: String, path: String): CommandFile {
        if (path.endsWith(".toml")) {
            val m = Regex("prompt\\s*=\\s*\"\"\"([\\s\\S]*?)\"\"\"").find(text) ?: Regex("prompt\\s*=\\s*\"((?:[^\"\\\\]|\\\\.)*)\"").find(text)
            val d = Regex("description\\s*=\\s*\"((?:[^\"\\\\]|\\\\.)*)\"").find(text)
            return CommandFile((m?.groupValues?.get(1) ?: text).removePrefix("\n"), d?.groupValues?.get(1), null)
        }
        val fm = Regex("^---\\r?\\n([\\s\\S]*?)\\r?\\n---[ \\t]*(?:\\r?\\n|$)").find(text)
        val fields = fm?.groupValues?.get(1)?.lines().orEmpty().mapNotNull { l ->
            val at = l.indexOf(':')
            if (at <= 0) null else l.substring(0, at).trim() to l.substring(at + 1).trim().removeSurrounding("\"").removeSurrounding("'")
        }.toMap()
        return CommandFile(if (fm != null) text.substring(fm.range.last + 1) else text, fields["description"]?.ifBlank { null }, fields["argument-hint"]?.ifBlank { null })
    }

    /** The other CLIs on Overview. The hub reports versions by CLI name and keeps the switch under another key (web Overview OTHER_CLIS). */
    data class OtherCli(val cli: String, val compat: String, val label: String)

    val OTHER_CLIS = listOf(
        OtherCli("claude", "claudeCode", "Claude Code"),
        OtherCli("codex", "codex", "Codex"),
        OtherCli("opencode", "opencode", "OpenCode"),
        OtherCli("gemini", "gemini", "Gemini CLI"),
    )

    /** Discover's kind filter, in the hub's CatalogKind words (agents are "subagent"). */
    val DISCOVER_KINDS = listOf(
        null to "All", "skill" to "Skills", "plugin" to "Plugins", "mcp" to "MCP servers", "hook" to "Hooks",
        "subagent" to "Agents", "command" to "Commands", "routine" to "Routines",
    )

    /** How loud a preview warning is: risk reads as a fault, warn as a warning (web WarningLine). */
    fun warningTone(level: String): StateTone = when (level) {
        "risk" -> StateTone.FAULT
        "warn" -> StateTone.WARN
        else -> StateTone.NEUTRAL
    }

    private val ROLE_ORDER = mapOf("manifest" to 0, "hook" to 1, "mcp" to 2, "script" to 3, "skill" to 4, "agent" to 5, "command" to 6, "other" to 7)

    /** Files that run first (manifests, hooks, MCP configs, scripts, then anything executable), then what loads into the prompt (web sortFiles). */
    fun sortFiles(files: List<PreviewFile>): List<PreviewFile> =
        files.sortedWith(compareBy<PreviewFile>({ ROLE_ORDER[it.role] ?: 9 }, { !it.executable }, { it.path }))

    /**
     * Why an install that answered ok:false did not land, or null when it did. The hub rolls a failed
     * MCP test back and saves nothing, and the plan is used up, so the next try needs a new preview.
     */
    fun installFailure(r: CatalogInstallResult, hubName: String = "the hub"): String? {
        if (r.ok) return null
        val t = r.test
        val err = if (t != null && !t.ok) t.error.orEmpty().trim() else null
        val bin = err?.let { Regex("not found in \\\$PATH:?\\s*\"?([^\"\\s]+)\"?", RegexOption.IGNORE_CASE).find(it)?.groupValues?.get(1)?.trimEnd('.') }
        return when {
            bin != null -> "$bin is not on $hubName. Install it, then try again. Nothing was saved."
            err != null -> "The test connect failed${if (err.isNotEmpty()) ": ${sentence(err)}" else "."} Nothing was saved."
            else -> r.warnings.firstOrNull()?.let(::sentence) ?: "The install did not finish."
        }
    }

    /** What the preview sheet offers for an item: Add, Update (only an install Discover tracks), or nothing more once it is there. */
    enum class PreviewAction { ADD, UPDATE, ADDED }

    fun previewAction(item: CatalogItem): PreviewAction = when {
        item.installed == null -> PreviewAction.ADD
        item.updateAvailable && item.installed.matchedBy == "record" -> PreviewAction.UPDATE
        else -> PreviewAction.ADDED
    }

    /** Only an install Discover made can be removed from Discover; one found by name belongs to whoever put it there (web Preview). */
    fun canRemove(item: CatalogItem): Boolean = item.installed?.matchedBy == "record"

    /** The routine suggestion a handoff names: "/routines?suggest=daily-brief" -> "daily-brief". */
    fun suggestOf(href: String): String? =
        Regex("[?&]suggest=([^&#]*)").find(href)?.groupValues?.get(1)?.let { java.net.URLDecoder.decode(it, "UTF-8") }?.ifBlank { null }

    /** Hooks and allow rules wait for trust; MCP servers do not (web TrustBanner needsTrust). */
    fun needsTrust(t: ProjectTrustInfo?): Boolean = t != null && !t.trusted && (t.hooks > 0 || t.allow > 0 || t.hunt)

    /** "3 hooks and 2 allow rules". */
    fun trustWhat(t: ProjectTrustInfo): String =
        listOfNotNull(t.hooks.takeIf { it > 0 }?.let { plural(it, "hook") }, t.allow.takeIf { it > 0 }?.let { plural(it, "allow rule") }).joinToString(" and ")

    /** A file in the project shown from the project folder: ".claude/settings.json" (web TrustBanner inFolder). */
    fun inFolder(file: String, cwd: String): String {
        val base = cwd.trimEnd('/')
        if (file.startsWith("$base/")) return file.substring(base.length + 1)
        // cwd given as ~/code/x while the hub lists /home/me/code/x/...
        val tail = if (base.startsWith("~/")) base.substring(1) + "/" else ""
        val at = if (tail.isNotEmpty()) file.indexOf(tail) else -1
        return if (at >= 0) file.substring(at + tail.length) else file
    }

    /** "plugin hookify", "Claude Code", "built in" (web sourceWord). */
    fun sourceWord(source: String, plugin: String? = null): String = if (source == "plugin") (plugin?.let { "plugin $it" } ?: "plugin") else SOURCE_WORDS[source] ?: source

    private val SOURCE_WORDS = mapOf(
        "builtin" to "built in", "user" to "user", "project" to "project", "claude" to "Claude Code", "codex" to "Codex",
        "opencode" to "OpenCode", "gemini" to "Gemini CLI", "agents" to "shared .agents", "config" to "user",
    )

    /** Curated first: the owner's picks, then recommended by rank, then by stars (web sortCurated). */
    val curated: Comparator<CatalogItem> = compareBy<CatalogItem>({ !it.must }, { !it.recommended }, { if (it.recommended) it.rank ?: 999 else 0 }, { -(it.stars ?: 0) })
}
