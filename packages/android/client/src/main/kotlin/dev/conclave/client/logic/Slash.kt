package dev.conclave.client.logic

import dev.conclave.client.ConclaveApiException
import dev.conclave.client.model.AgentDef
import dev.conclave.client.model.Attachment
import dev.conclave.client.model.CommandDef
import dev.conclave.client.model.Device
import dev.conclave.client.model.FileEntry
import dev.conclave.client.model.HooksOverview
import dev.conclave.client.model.Message
import dev.conclave.client.model.Project
import dev.conclave.client.model.Role
import dev.conclave.client.model.Session
import dev.conclave.client.model.SessionMode
import dev.conclave.client.model.SkillDef
import dev.conclave.client.model.visibleText
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject

/*
 * The "/" menu of a composer (web features/chat/slash.ts, the same words):
 * Commands (built in), Skills (what the agent can load, run as /<name>
 * args) and Custom (the hub's and plugins' commands). Settings commands
 * (/mcp, /hooks, /permissions, /agents, /skills, /model, /memory, /context,
 * /cost, /status, /resume, /help, /design) open a sheet over the session;
 * the others run, or wait for their arguments. A chat gets a smaller set
 * ([chatMenu]). "@" lists files on the session's device ([atQuery]).
 */

enum class SlashSection(val words: String) {
    COMMANDS("Commands"),
    SKILLS("Skills"),
    CUSTOM("Custom"),
}

/** The sheets a command opens over the session, with their titles (/mcp opens Connectors). */
enum class SlashSheet(val title: String) {
    HELP("Commands"),
    MCP("Connectors"),
    HOOKS("Hooks"),
    PERMISSIONS("Permissions"),
    AGENTS("Agents"),
    SKILLS("Skills"),
    MODEL("Model"),
    MEMORY("Memory"),
    CONTEXT("Context"),
    COST("Cost"),
    STATUS("Status"),
    RESUME("Resume"),
    DESIGN("Design direction"),
}

data class SlashItem(
    val name: String,
    val description: String,
    /** <x> is needed, [x] may follow. */
    val arg: String? = null,
    val section: SlashSection = SlashSection.COMMANDS,
    /** Where a skill or a custom command comes from: a plugin or a folder. */
    val source: String? = null,
    /** Opens this sheet (with no argument, for a command that also takes one). */
    val sheet: SlashSheet? = null,
    /** Other names it answers to when typed in full (/agent for /agents). */
    val aliases: List<String> = emptyList(),
    /** The row that shows the rest of the commands, with how many it hides. */
    val more: Int? = null,
)

/** What picking an item does: open its sheet, put "/name " in the box for its arguments, run it, or list every command. */
enum class SlashPick { SHEET, FILL, RUN, MORE }

object Slash {
    /** The commands a bare "/" lists first, so skills show without scrolling. The rest are one row away. */
    val TOP_COMMANDS = listOf("btw", "clear", "compact", "context", "help", "mcp", "model", "permissions", "resume")

    /** Phones have room for fewer before the skills. */
    val PHONE_TOP_COMMANDS = listOf("btw", "compact", "context", "help", "mcp", "model")

    private class Builtin(val item: SlashItem, val chat: Boolean)

    private fun b(name: String, description: String, arg: String? = null, sheet: SlashSheet? = null, chat: Boolean, aliases: List<String> = emptyList()) =
        Builtin(SlashItem(name, description, arg, SlashSection.COMMANDS, sheet = sheet, aliases = aliases), chat)

    /** Built-in commands, by name. Claude Code's names and words where Conclave has the same thing. */
    private val BUILTINS = listOf(
        b("agents", "Pick the agent for this session", "[name]", SlashSheet.AGENTS, chat = false, aliases = listOf("agent")),
        b("btw", "Ask a side question; the running turn never sees it", "<question>", chat = true),
        b("clear", "Start a new session with the same settings", chat = true),
        b("compact", "Summarize older messages to free context", "[instructions]", chat = true),
        b("context", "What fills the context now", sheet = SlashSheet.CONTEXT, chat = false),
        b("cost", "Tokens and cost of this session", sheet = SlashSheet.COST, chat = true),
        b("cwd", "Change the working folder", "<path>", chat = false),
        b("debate", "Let two models argue it out", "[question]", chat = false),
        b("design", "Design direction for UI changes", sheet = SlashSheet.DESIGN, chat = false),
        b("device", "Run tools on another device", "[device]", chat = false),
        b("export", "Download this session", "[md|json]", chat = true),
        b("fork", "Fork this session", chat = true),
        b("handoff", "Switch this session to another model", "<provider/model>", chat = true),
        b("help", "Commands and keys", sheet = SlashSheet.HELP, chat = true),
        b("hooks", "Hooks: on or off, recipes", sheet = SlashSheet.HOOKS, chat = false),
        b("init", "Write an AGENTS.md that explains this project", chat = false),
        b("jury", "Ask a jury of models", "[question]", chat = false),
        b("mcp", "Connectors: MCP servers for this session", sheet = SlashSheet.MCP, chat = false),
        b("memory", "What it remembers here, and the memory switch", sheet = SlashSheet.MEMORY, chat = true),
        b("mode", "Agent, chat, plan, jury, debate or loop", "[mode]", chat = true),
        b("model", "Model and effort", "[provider/model]", SlashSheet.MODEL, chat = true),
        b("move", "Copy this folder to the hub and run there", "hub --copy", chat = false),
        b("new", "New session with the same agent", chat = true),
        b("permissions", "Permission mode and rules", sheet = SlashSheet.PERMISSIONS, chat = false),
        b("resume", "Open an earlier session", sheet = SlashSheet.RESUME, chat = true),
        b("review", "Second opinion on the last reply", "[model]", chat = false),
        b("rewind", "Undo the last exchange", chat = true),
        b("skills", "Skills this agent can load", sheet = SlashSheet.SKILLS, chat = false),
        b("status", "Model, agent, device, folder and hub", sheet = SlashSheet.STATUS, chat = true),
    )

    /** The built-in commands of a session in Chat mode ([chat]) or Code, in name order. */
    fun builtinCommands(chat: Boolean): List<SlashItem> = BUILTINS.filter { !chat || it.chat }.map { it.item }

    /** A session in Chat mode (no tools), or a chat, gets the small set. */
    fun chatMode(s: Session): Boolean = s.mode == SessionMode.CHAT || s.isChat

    /**
     * What the menu lists for what follows "/". Typing searches everything. A
     * bare "/" lists the top commands, a row for the rest, then every skill and
     * custom command; [all] lists every command.
     */
    fun menuList(items: List<SlashItem>, query: String, all: Boolean = false, first: List<String> = TOP_COMMANDS): List<SlashItem> {
        if (query.isNotBlank()) return filterSlash(items, query)
        if (all) return items
        val commands = items.filter { it.section == SlashSection.COMMANDS }
        val top = commands.filter { it.name in first }
        val hidden = commands.filter { it.name !in first }.map { it.name }
        // a few of them by name, the ones people look for first
        val named = listOf("agents", "hooks", "skills", "memory", "cost", "status", "export").filter { it in hidden }.take(4)
        val more = if (hidden.isEmpty()) emptyList() else listOf(SlashItem("more", named.joinToString(", ") { "/$it" }, more = hidden.size))
        return top + more + items.filter { it.section != SlashSection.COMMANDS }
    }

    /** True when the agent can load skills: its tool list names Skill, or it has none (all default tools). */
    fun agentHasSkills(agent: AgentDef?): Boolean {
        if (agent == null) return true
        if (agent.disallowedTools?.contains("Skill") == true) return false
        return agent.tools == null || "Skill" in agent.tools
    }

    /**
     * The skills of the menu. Code lists them when the agent has the Skill
     * tool; Chat mode (and a chat) whenever the agent does not disallow
     * Skill, as the hub loads them into the turn there.
     */
    fun skillItems(chat: Boolean, skills: List<SkillDef>, agent: AgentDef?, taken: Set<String> = emptySet()): List<SlashItem> {
        val ok = if (!chat) agentHasSkills(agent) else agent?.disallowedTools?.contains("Skill") != true
        if (!ok) return emptyList()
        return skills
            .filter { it.name !in taken }
            .map { k -> SlashItem(k.name, k.description, "[args]", SlashSection.SKILLS, source = k.plugin ?: k.source.takeIf { it != "user" }) }
            .sortedBy { it.name }
    }

    /**
     * Every item of a session's menu, in sections. As on the hub, a built-in
     * wins over a custom command of the same name, and a custom command over
     * a skill. The hub's own built-ins ([commands] with source builtin) are
     * in the Commands section already.
     */
    fun slashItems(chat: Boolean, skills: List<SkillDef>, commands: List<CommandDef>, agent: AgentDef?): List<SlashItem> {
        val builtins = builtinCommands(chat)
        val taken = builtins.flatMapTo(HashSet()) { listOf(it.name) + it.aliases }
        val custom = commands
            .filter { it.source != "builtin" && it.name !in taken }
            .distinctBy { it.name }
            .map { c -> SlashItem(c.name, c.description.orEmpty(), c.argumentHint?.ifBlank { null }, SlashSection.CUSTOM, source = c.plugin ?: c.source) }
            .sortedBy { it.name }
        custom.forEach { taken += it.name }
        return builtins + skillItems(chat, skills, agent, taken) + custom
    }

    /** Items that match what follows "/", best match first in each section; the sections keep their order. */
    fun filterSlash(items: List<SlashItem>, query: String): List<SlashItem> {
        val q = query.trim()
        if (q.isEmpty()) return items
        return SlashSection.entries.flatMap { section ->
            items.filter { it.section == section }
                .map { it to maxOf(fuzzy(q, it.name), it.aliases.maxOfOrNull { a -> fuzzy(q, a) - 1 } ?: -1.0) }
                .filter { it.second >= 0 }
                .sortedByDescending { it.second }
                .map { it.first }
        }
    }

    /** The item a typed name names: its name or an alias, case does not matter. */
    fun findSlash(items: List<SlashItem>, name: String): SlashItem? {
        val n = name.lowercase()
        return items.firstOrNull { it.name.lowercase() == n } ?: items.firstOrNull { n in it.aliases }
    }

    fun pickAction(item: SlashItem): SlashPick = when {
        item.more != null -> SlashPick.MORE
        item.sheet != null -> SlashPick.SHEET
        item.section == SlashSection.SKILLS -> SlashPick.FILL
        item.arg?.startsWith("<") == true -> SlashPick.FILL
        item.section == SlashSection.CUSTOM && item.arg != null -> SlashPick.FILL
        else -> SlashPick.RUN
    }

    /** The sections of a list, in order, for headings. */
    fun sectionsOf(items: List<SlashItem>): List<Pair<SlashSection, List<SlashItem>>> =
        items.groupBy { it.section }.toList()

    private val LINE = Regex("^/(\\S+)\\s*([\\s\\S]*)$")

    /** A "/name args" message: the name and what followed it, trimmed. Null for any other text. */
    fun command(text: String): Pair<String, String>? = LINE.matchEntire(text.trim())?.let { it.groupValues[1] to it.groupValues[2].trim() }

    // -----------------------------------------------------------------------
    // A chat's menu (web conversation/ChatComposer.tsx)
    // -----------------------------------------------------------------------

    /** The commands of a chat's "/" menu: the Chat-mode set without the sheets a chat has no place for. */
    val CHAT_COMMAND_NAMES = listOf("btw", "compact", "cost", "export", "fork", "model", "new", "rewind", "status")
    private val CHAT_WORDS = mapOf(
        "new" to "Start a new chat",
        "fork" to "Branch this chat from the last reply",
        "cost" to "Tokens, cost and context of this chat",
        "status" to "Model, plan and context of this chat",
        "export" to "Download this chat",
    )
    val CHAT_COMMANDS: List<SlashItem> = builtinCommands(chat = true)
        .filter { it.name in CHAT_COMMAND_NAMES }
        .map { it.copy(sheet = null, description = CHAT_WORDS[it.name] ?: it.description) }

    /** A chat's menu: its commands, then the skills its agent can load (the hub puts one into the turn). */
    fun chatMenu(skills: List<SkillDef>, agent: AgentDef?): List<SlashItem> =
        CHAT_COMMANDS + skillItems(chat = true, skills, agent, CHAT_COMMAND_NAMES.toSet())

    /** What a chat's menu lists for [text]: every match, best first (the list scrolls). Empty when no name is being typed. */
    fun chatMatches(items: List<SlashItem>, text: String): List<SlashItem> {
        val q = Start.slashQuery(text) ?: return emptyList()
        return fuzzyFilter(items, q) { it.name }
    }

    /** A chat's command that needs nothing more runs at once; one that needs words, or a skill, waits for them. */
    fun chatPick(item: SlashItem): SlashPick =
        if (item.section == SlashSection.SKILLS || item.arg?.startsWith("<") == true) SlashPick.FILL else SlashPick.RUN

    // -----------------------------------------------------------------------
    // What the built-in commands do (web chat/Composer.tsx runBuiltin)
    // -----------------------------------------------------------------------

    /**
     * /rewind (web actions.ts rewindLast): the hub keeps messages up to the
     * seq sent, so the last prompt goes too with its seq - 1. A hub reminder
     * is not a prompt. Null with nothing to undo.
     */
    fun rewindSeq(messages: List<Message>): Long? =
        messages.lastOrNull { it.role == Role.USER && it.content.visibleText().isNotBlank() }?.let { it.seq - 1 }

    /** /jury and /debate: the mode they switch to before the question goes as a message (web runBuiltin). */
    fun modeOf(name: String): SessionMode? = when (name) {
        "jury" -> SessionMode.JURY
        "debate" -> SessionMode.DEBATE
        else -> null
    }

    /** /export [md|json]: the format the hub writes and the share sheet's type. */
    fun exportFormat(arg: String): Pair<String, String> = if (arg == "json") "json" to "application/json" else "md" to "text/markdown"

    /** The /hooks sheet's line when it lists no hooks; null when there are some to list. A refusal or an error is not "none". */
    fun hooksLine(result: Result<HooksOverview>): String? {
        val e = result.exceptionOrNull()
        if (e is ConclaveApiException && e.status == 403) return "Only the hub's owner can see its hooks."
        if (e != null) return "Could not load hooks: ${e.message ?: e.javaClass.simpleName}"
        return if (result.getOrThrow().events.none { it.groups.isNotEmpty() }) "No hooks run in this session." else null
    }

    /**
     * /resume (web SessionSheets.tsx ResumeSheet): sessions of this project
     * (Drawer.projectGroup, any of its folders), then the rest. Subagents,
     * a workflow's agents, chats and incognito ones stay out.
     */
    fun resumeGroups(s: Session, sessions: List<Session>, projects: List<Project>, devices: List<Device>): List<Pair<String, List<Session>>> {
        val byProject = projects.associateBy { it.id }
        val byDevice = devices.associateBy { it.id }
        val (mine, label) = Drawer.projectGroup(s, byProject, byDevice)
        val list = sessions
            .filter { it.id != s.id && !it.isIncognito && !Delegated.underParent(it) && !it.isChat && it.meta?.get("workflow") == null }
            .sortedByDescending { it.updatedAt }
        val none = mine == Drawer.CHATS || mine == Drawer.NO_PROJECT
        val same = if (none) emptyList() else list.filter { Drawer.projectGroup(it, byProject, byDevice).first == mine }.take(12)
        val rest = (list - same.toSet()).take(15)
        return listOf("In $label" to same, "Recent" to rest).filter { it.second.isNotEmpty() }
    }

    // -----------------------------------------------------------------------
    // Fuzzy match (web lib/text.ts)
    // -----------------------------------------------------------------------

    private val WORD_EDGE = Regex("[\\s/_\\-.]")

    /** How well [query] matches [target]: higher is better, below 0 no match. */
    fun fuzzy(query: String, target: String): Double {
        val q = query.lowercase().trim()
        if (q.isEmpty()) return 0.0
        val t = target.lowercase()
        val direct = t.indexOf(q)
        if (direct >= 0) return 1000.0 - direct * 2 - (t.length - q.length) * 0.1
        var score = 0.0
        var ti = 0
        var streak = 0
        for (ch in q) {
            if (ch == ' ') continue
            val found = t.indexOf(ch, ti)
            if (found < 0) return -1.0
            streak = if (found == ti) streak + 1 else 0
            score += 10 + streak * 5 - (found - ti)
            if (found == 0 || WORD_EDGE.matches(t[found - 1].toString())) score += 8
            ti = found + 1
        }
        return score
    }

    fun <T> fuzzyFilter(items: List<T>, query: String, key: (T) -> String): List<T> {
        if (query.isBlank()) return items
        return items.map { it to fuzzy(query, key(it)) }.filter { it.second >= 0 }.sortedByDescending { it.second }.map { it.first }
    }

    // -----------------------------------------------------------------------
    // "@" files on the session's device (web chat/Composer.tsx useFileMatches)
    // -----------------------------------------------------------------------

    private val AT = Regex("(^|\\s)@([^\\s@]*)$")

    /** What follows "@" in the word before the caret, or null when no file is being named. */
    fun atQuery(text: String, caret: Int): String? {
        if (caret < 0 || caret > text.length) return null
        return AT.find(text.substring(0, caret))?.groupValues?.get(2)
    }

    /** The folder to list for a query and the part of a name to filter by: "src/au" lists src and filters by "au". */
    fun browseFor(cwd: String, query: String): Pair<String, String> {
        val base = cwd.ifBlank { "~" }.trimEnd('/').ifEmpty { "/" }
        val slash = query.lastIndexOf('/')
        val dir = if (slash >= 0) "$base/${query.substring(0, slash)}" else base
        return dir to query.substring(slash + 1)
    }

    /** The key a folder's listing is kept and fetched under. */
    fun listKey(device: String?, dir: String): String = "$device\u0000$dir"

    /** Folders first, then by name; filtered by [needle]; ten at most. */
    fun fileMatches(list: List<FileEntry>, needle: String): List<FileEntry> {
        val sorted = list.sortedWith(compareBy<FileEntry> { if (it.type == "dir") 0 else 1 }.thenBy { it.name })
        return fuzzyFilter(sorted, needle) { it.name }.take(10)
    }

    /** A path inside the session's folder, relative to it; any other stays whole. */
    fun relPath(path: String, cwd: String?): String {
        val base = cwd?.trimEnd('/')
        return if (!base.isNullOrEmpty() && path.startsWith("$base/")) path.substring(base.length + 1) else path
    }

    /** The text with the "@query" before [caret] replaced by the file (a folder keeps a "/" to go on), and where the caret goes. */
    fun insertFile(text: String, caret: Int, entry: FileEntry, cwd: String?): Pair<String, Int> {
        val before = text.substring(0, caret)
        val after = text.substring(caret)
        val rel = relPath(entry.path, cwd) + if (entry.type == "dir") "/" else " "
        val next = before.replace(Regex("@([^\\s@]*)$"), Regex.escapeReplacement("@$rel"))
        return (next + after) to next.length
    }

    /** The device row of the "@" menu (web DeviceFiles.tsx deviceOrder): the session's device first, then the others by name. */
    fun deviceOrder(devices: List<Device>, current: String?): List<Device> =
        devices.filter { it.id == current } + devices.filter { it.id != current }.sortedBy { it.name.lowercase() }

    /** Why a device's folder did not list, in a few words (web DeviceFiles.tsx browseReason). */
    fun browseReason(e: Exception): String {
        val status = (e as? ConclaveApiException)?.status ?: 0
        val msg = e.message.orEmpty()
        return when {
            status == 409 -> "Offline"
            status == 403 || Regex("EACCES|EPERM|refused|not allowed|private", RegexOption.IGNORE_CASE).containsMatchIn(msg) -> "Refused: $msg"
            Regex("ENOENT|no such file|cannot find", RegexOption.IGNORE_CASE).containsMatchIn(msg) -> "Folder not found"
            status == 404 -> "Device not connected"
            else -> msg.ifBlank { "Could not list this folder" }
        }
    }

    const val TEXT_ONLY = "Only text files can be attached from another device for now."
    private val BINARY = Regex("\\.(png|jpe?g|gif|webp|bmp|ico|heic|tiff?|pdf|zip|gz|tgz|xz|bz2|7z|rar|tar|jar|exe|dll|so|dylib|bin|iso|dmg|mp[34]|mov|mkv|webm|wav|ogg|flac|woff2?|ttf|otf|class|o|a|sqlite|db|docx|xlsx|pptx)$", RegexOption.IGNORE_CASE)

    /**
     * Why a file from another device is not attached (web DeviceFiles.tsx deviceFileRefusal): the route reads
     * text, so a binary would arrive mangled. [content] once read: a NUL or an undecodable byte.
     */
    fun deviceFileRefusal(path: String, content: String? = null): String? {
        // shortcut: text only until the hub has a bytes route; then attach images as images and the rest as files
        val bad = BINARY.containsMatchIn(path) || content?.any { it == '\u0000' || it == '\uFFFD' } == true
        return if (bad) TEXT_ONLY else null
    }

    /** A text file read from another device, attached as "<device>: <name>" (web DeviceFiles.tsx attachFromDevice). */
    fun deviceAttachment(deviceName: String, path: String, content: String): Attachment {
        val name = path.split('/', '\\').last().ifEmpty { path }
        // shortcut: text files only (the route reads text, 200 KB at most); binary needs a bytes route on the hub
        return Attachment(mediaType = "text/plain", data = java.util.Base64.getEncoder().encodeToString(content.toByteArray()), name = "$deviceName: $name")
    }
}

/*
 * The design directions for UI work in a Code session (/design), as the hub
 * lists them (core session/design-directions.ts): one pick, saved in session
 * meta, that the agent reads as a short brief on its next turn.
 */
object DesignDirections {
    class Direction(val id: String, val label: String, val detail: String)

    val ALL = listOf(
        Direction("system", "This app's design system", "Its own tokens, components and design docs."),
        Direction("minimal", "Minimal", "Few elements, whitespace, one accent at most."),
        Direction("editorial", "Editorial", "Type-led, like a well set magazine page."),
        Direction("dense", "Dense dashboard", "Compact rows, aligned numbers, little padding."),
        Direction("playful", "Playful", "Warmer color, rounder shapes, light motion."),
        Direction("reference", "Match a reference", "A page or a screenshot to match."),
    )

    /** A reference screenshot's size limit, decoded. */
    const val IMAGE_MAX_BYTES = 5L * 1024 * 1024

    /** The pick on a session's meta: its direction, the page URL and the screenshot's name. */
    data class Pick(val direction: String, val url: String? = null, val image: String? = null)

    fun read(meta: JsonObject?): Pick? {
        val d = runCatching { meta?.get("design")?.jsonObject }.getOrNull() ?: return null
        val direction = (d["direction"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        if (ALL.none { it.id == direction }) return null
        val url = (d["url"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        val image = runCatching { d["image"]?.jsonObject }.getOrNull()?.takeIf { (it["mediaType"] as? JsonPrimitive)?.isString == true }
        return Pick(direction!!, url, image?.let { (it["name"] as? JsonPrimitive)?.content ?: "screenshot" })
    }

    /** What + says under "Design direction…". */
    fun plusDetail(meta: JsonObject?): String = if (read(meta) != null) "Set for this session" else "How UI changes should look"

    /** The line after Save. */
    fun savedWords(direction: String?): String =
        if (direction == null) "Design direction cleared." else "Design direction: ${ALL.firstOrNull { it.id == direction }?.label}. The agent reads it on its next turn."
}
