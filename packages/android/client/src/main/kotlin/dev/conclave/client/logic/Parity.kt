package dev.conclave.client.logic

import dev.conclave.client.ConclaveApiException
import dev.conclave.client.ConclaveJson
import dev.conclave.client.model.AgentDef
import dev.conclave.client.model.ChatParticipant
import dev.conclave.client.model.Contact
import dev.conclave.client.model.FileEntry
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** A hub from before a route answers {"error":"not found"} (server app.ts notFound), not the route's own 404 words. */
fun missingRoute(e: Throwable): Boolean = e is ConclaveApiException && e.status == 404 && e.message == "not found"

/**
 * The agent editor (web features/agents/AgentEditor.tsx, agentWords.tsx):
 * which agents are read only, the copy, the name check and the PUT body.
 */
object AgentEdit {
    private val OTHER_CLI = setOf("codex", "opencode", "gemini", "agents")
    private val NAME = Regex("^[a-z0-9][a-z0-9-]*$")

    /** Built in, plugin, Claude Code and other CLIs' agents are files Conclave does not own. */
    fun readOnly(source: String): Boolean = source == "builtin" || source == "plugin" || source == "claude" || source in OTHER_CLI

    /** Where a save goes: a project agent stays in its project, the rest are the user's. */
    fun scope(def: AgentDef): String = if (def.source == "project") "project" else "user"

    /** Copy: a read-only agent keeps its name, so the copy replaces it; an own one gets "-copy". */
    fun copyOf(def: AgentDef): AgentDef =
        def.copy(name = if (readOnly(def.source)) def.name else "${def.name}-copy", source = "user", path = null, plugin = null)

    /** Null when [name] can be saved as a new agent; [replaces] is the read-only agent a copy may take the name of. */
    fun nameError(name: String, taken: Collection<String>, replaces: String? = null): String? = when {
        name.isBlank() -> "Give it a name."
        !NAME.matches(name) -> "Use lowercase letters, numbers and dashes."
        name in taken && name != replaces -> "There is already an agent called $name."
        else -> null
    }

    /**
     * [nameError] against the hub's list as it is now ([fresh], GET /api/agents raw): a name made
     * elsewhere since the last refresh is taken too, and [replaces] only frees a name that is still read only.
     */
    fun freshNameError(name: String, fresh: List<JsonObject>, replaces: String? = null): String? {
        val str = { o: JsonObject, k: String -> (o[k] as? JsonPrimitive)?.content }
        val ro = replaces?.takeIf { r -> fresh.any { str(it, "name") == r && readOnly(str(it, "source").orEmpty()) } }
        return nameError(name, fresh.mapNotNull { str(it, "name") }, ro)
    }

    /**
     * The PUT /api/agents/:name body: [raw] (the agent as the hub sent it) keeps
     * the fields this app does not know, the edited [def] goes over it, where its
     * file is (source, path, plugin) is left out, and [scope] says where it goes.
     */
    fun body(def: AgentDef, scope: String, raw: JsonObject? = null): JsonObject {
        val d = AgentDef.serializer().descriptor
        val known = (0 until d.elementsCount).map { d.getElementName(it) }.toSet()
        val edited = ConclaveJson.encodeToJsonElement(AgentDef.serializer(), def) as JsonObject
        val unknown = raw.orEmpty().filterKeys { it !in known && it != "scope" }
        // the hub merges over the saved agent: a cleared Tools has to say so, or the old list comes back
        return JsonObject(unknown + edited - "source" - "path" - "plugin" + ("tools" to (edited["tools"] ?: JsonNull)) + ("scope" to JsonPrimitive(scope)))
    }
}

/** Files on a device (web features/devices/FilesView.tsx, iOS Pages/FilesView.swift). */
object DeviceFiles {
    /** The hub's own computer is the owner's alone (docs/design/ACCOUNTS.md 5): a member browses nothing there. */
    fun offLimits(device: String, role: String?): Boolean = device == "local" && role != null && role != "owner"

    /** Sockets, pipes and devices ("other") are neither opened nor read. */
    fun enabled(e: FileEntry): Boolean = e.type != "other"

    fun isFolder(e: FileEntry): Boolean = e.type == "dir"

    /** Folders first, then by name. */
    fun sorted(list: List<FileEntry>): List<FileEntry> = list.sortedWith(compareByDescending<FileEntry> { isFolder(it) }.thenBy { it.name.lowercase() })

    /** The folder above [path]; null at the top. */
    /** Where browsing can start: every root, "~" turned into [home]; no roots, the home. */
    fun starts(roots: List<String>, home: String?): List<String> =
        roots.map { Locations.expandTilde(it, home) }.ifEmpty { listOfNotNull(home) }

    fun parent(path: String): String? {
        val p = path.trimEnd('/')
        val i = p.lastIndexOf('/')
        return when {
            i < 0 -> null
            i == 0 -> "/"
            else -> p.substring(0, i)
        }
    }
}

/** The people sheet of a shared chat (web features/chat/shared.tsx, iOS Chat/PeopleViews.swift). */
object ChatPeople {
    /** Who the sheet lists: in the chat or invited. */
    fun shown(rows: List<ChatParticipant>): List<ChatParticipant> = rows.filter { it.state == "active" || it.state == "invited" }

    /** The owner is not a participant row: anyone who is not an active one sees the owner's controls (the hub checks). */
    fun ownerView(rows: List<ChatParticipant>, meId: String?): Boolean = rows.none { it.accountId == meId && it.state == "active" }

    /** A contact already in the chat, or invited, is not picked twice. */
    fun taken(c: Contact, rows: List<ChatParticipant>): ChatParticipant? = rows.firstOrNull { "account:${it.accountId}" == c.party }

    /** Who can be invited: accounts on this hub not already in; the hub refuses a friend: party for now. */
    fun invitable(contacts: List<Contact>, rows: List<ChatParticipant>): List<Contact> =
        contacts.filter { it.party.startsWith("account:") && taken(it, rows) == null }

    /** Just talk after the people changed: it stays on only while someone else is still in or invited. */
    fun justTalk(rows: List<ChatParticipant>, on: Boolean): Boolean = on && PendingQueue.isShared(rows)

    fun role(access: String): String = if (access == "viewer") "Viewer" else "Participant"

    fun line(r: ChatParticipant): String = when {
        r.state == "invited" -> "Invited as ${role(r.access).lowercase()}, not joined yet"
        r.history == "all" -> "${role(r.access)}, sees earlier messages"
        else -> role(r.access)
    }
}
