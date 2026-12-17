package dev.conclave.client.model

import kotlinx.serialization.Serializable

// Accounts: mirrors packages/core/src/client/people.ts (docs/design/ACCOUNTS.md).
// Several people can share one hub, each with their own chats, memory, keys
// and devices. Roles and sources stay strings, so a newer value still decodes.

/** Who a token signs in as. Pairing and login replies carry it. */
@Serializable
data class AccountRef(
    val id: String = "owner",
    val name: String = "owner",
    /** "owner" or "member". */
    val role: String = "owner",
) {
    val isOwner: Boolean get() = role == "owner"
}

/** One provider as this account may use it. */
@Serializable
data class ProviderAccess(
    val provider: String,
    val name: String = provider,
    /** Whose key a call uses now: "hub", "own" or "none". */
    val source: String = "none",
    /** The owner lets this person use the hub's key. */
    val hubAllowed: Boolean = false,
    /** The person saved a key of their own. */
    val ownKey: Boolean = false,
    /** Monthly cap on the hub's key, in USD. Null: no cap. */
    val monthlyUsd: Double? = null,
    /** Spent on the hub's key this month. */
    val spentUsd: Double = 0.0,
    /** When the month's budget starts again (epoch ms). */
    val resetsAt: Long = 0,
) {
    /** The budget on the hub's key is spent: calls stop until [resetsAt]. */
    val overBudget: Boolean get() = source == "hub" && monthlyUsd != null && spentUsd >= monthlyUsd
}

@Serializable
data class MePreferences(
    val defaultModel: String? = null,
    val smallModel: String? = null,
    val defaultAgent: String? = null,
    /** A member's own (Settings, Defaults); the owner's are the hub's config. */
    val defaultDevice: String? = null,
    val reviewer: String? = null,
    val memory: MemberMemory? = null,
    val importWatch: Boolean = false,
    /** Models pinned at the top of the model picker, on every device of this account (the hub leaves it out when empty). */
    val pinnedModels: List<String> = emptyList(),
    /** Security, Canvas and Meetings shown or hidden (web Settings, Appearance, Modes). Null: an account from before the setting, both on. */
    val modes: ModesPreference? = null,
    /** Side by side: the sessions, left to right (at most 4; the hub leaves it out when empty). */
    val splitView: List<String> = emptyList(),
    /** The owner's Next look prefs; the hub sends them only to the owner on a hub with ui.next. */
    val next: NextPrefs? = null,
)

/** The Next look prefs (core client/people.ts NextPrefs); the hub merges and checks them. */
@Serializable
data class NextPrefs(
    /** "classic" or "next". */
    val look: String = "classic",
    /** orbit, bindery, cyanotype, persimmon or lichen (NextLook.PALETTES). */
    val theme: String = "orbit",
    /** The accent follows the mode. */
    val adaptive: Boolean = false,
    /** on, quiet or off (the web's pet; the app keeps the value as it is). */
    val pet: String = "on",
    val petHidden: List<String> = emptyList(),
    /** The theme pack (r8 DESIGN 4.1); missing: the palette's built-in pack. Only a hub with packs sends it, so it is only sent back when set. */
    val pack: String? = null,
)

/** The modes a person may hide. Off only hides them: their sessions still open and the hub still serves them. */
@Serializable
data class ModesPreference(
    val security: Boolean = true,
    val canvas: Boolean = true,
    /** Always sent by a hub that knows it (off for a new account, on for one that has meetings); null from an older hub, which had them on. */
    val meetings: Boolean? = null,
)

/** GET /api/me: who this token is and what they may use. */
@Serializable
data class Me(
    val id: String = "owner",
    val name: String = "owner",
    val role: String = "owner",
    /** What the apps call them ("Kai Ahir"). Null: none given. */
    val displayName: String? = null,
    /** Profile picture revision (GET /api/avatars/:id); null: initials. */
    val avatarVersion: Long? = null,
    /** A member's disk on the hub and its cap. */
    val disk: DiskUse? = null,
    val email: String? = null,
    /** More than one person on this hub. */
    val people: Boolean = false,
    /** The hub's own computer may run this person's tools (the owner only). */
    val hubMachine: Boolean = true,
    val passwordSet: Boolean = false,
    val providers: List<ProviderAccess> = emptyList(),
    val preferences: MePreferences = MePreferences(),
    /** The Next look is open to this person: the owner, on a hub with ui.next. False for everyone else. */
    val next: Boolean = false,
) {
    val isOwner: Boolean get() = role == "owner"
    val ref: AccountRef get() = AccountRef(id, name, role)
}

@Serializable
data class DiskUse(val usedBytes: Long = 0, val limitBytes: Long = 0)

/** GET /api/me/usage: calendar periods in the hub's timezone; weeks start Monday. */
@Serializable
data class AccountUsage(val week: UsagePeriod = UsagePeriod(), val month: UsagePeriod = UsagePeriod())

@Serializable
data class UsagePeriod(val from: Long = 0, val tokens: Long = 0, val costUsd: Double = 0.0)

/** A hub key the owner lets a person use; null monthlyUsd: no cap. */
@Serializable
data class ProviderGrant(val monthlyUsd: Double? = null)

@Serializable
data class PersonSpend(val provider: String = "", val name: String = provider, val monthlyUsd: Double? = null, val spentUsd: Double = 0.0)

/** GET /api/people (owner): one person, the owner or a member. */
@Serializable
data class Person(
    val id: String,
    /** The sign-in name. */
    val name: String = id,
    val displayName: String? = null,
    val role: String = "member",
    val avatarVersion: Long? = null,
    val disabled: Boolean = false,
    val email: String? = null,
    val passwordSet: Boolean = false,
    /** An invite link waits until this time. */
    val inviteExpiresAt: Long? = null,
    val createdAt: Long = 0,
    val devices: Int = 0,
    val apps: Int = 0,
    /** Hub keys this person may use, by provider id. */
    val providers: Map<String, ProviderGrant> = emptyMap(),
    val spend: List<PersonSpend> = emptyList(),
    val webSearch: Boolean = false,
    /** Plans of their own (a member's). */
    val ownPlans: Int? = null,
    /** Their tokens and cost this week and month. */
    val usage: AccountUsage? = null,
    /** A member's disk cap on the hub; null: the 5 GB default. */
    val diskLimitGb: Double? = null,
    val diskUsedBytes: Long? = null,
) {
    val isOwner: Boolean get() = role == "owner"
}

/** An invite link: shown once, good once, for 7 days. */
@Serializable
data class PersonInvite(val url: String = "", val expiresAt: Long = 0)

@Serializable
data class PersonCreated(val person: Person, val invite: PersonInvite? = null)

/** A device code for a person's workspace on the hub machine, with the commands filled in. */
@Serializable
data class WorkspaceCode(val code: String = "", val expiresAt: Long = 0, val commands: WorkspaceCommands = WorkspaceCommands())

@Serializable
data class WorkspaceCommands(val linux: List<String> = emptyList(), val docker: List<String> = emptyList())

@Serializable
data class AvatarSaved(val avatarVersion: Long? = null)

/** A member's own memory switches (core people.ts MemberMemory); a missing one follows the hub. */
@Serializable
data class MemberMemory(
    val enabled: Boolean? = null,
    val autoInject: Boolean? = null,
    /** 1 to 50; the hub refuses anything else. */
    val injectLimit: Int? = null,
    val recallEpisodes: Boolean? = null,
    val autoExtract: Boolean? = null,
)

/** PATCH /api/me. Null fields are left out; an empty string clears a default. */
@Serializable
data class MePatch(
    val name: String? = null,
    /** An empty string clears it. */
    val displayName: String? = null,
    val email: String? = null,
    val defaultModel: String? = null,
    /** A member's own defaults (core people/member-defaults.ts): the hub refuses these from the owner, whose defaults are /api/config. */
    val smallModel: String? = null,
    val defaultAgent: String? = null,
    val defaultDevice: String? = null,
    val reviewer: String? = null,
    /** Merged into the saved switches. */
    val memory: MemberMemory? = null,
    /** The whole pinned list, at most 50 refs; an empty list clears it. Null leaves it as it is. */
    val pinnedModels: List<String>? = null,
    /** Show or hide Security and Canvas. Null leaves them as they are. */
    val modes: ModesPreference? = null,
    /** Side by side, the whole list; an empty list clears it. Null leaves it as it is. */
    val splitView: List<String>? = null,
    /** The owner's Next look prefs; the hub answers 400 to anyone it does not open Next to. Null leaves them. */
    val next: NextPrefs? = null,
)

/** GET /api/invite/:secret: who an invite is for, before they set a password. */
@Serializable
data class InviteInfo(val name: String = "", val hub: String = "", val expiresAt: Long = 0)

/** POST /api/invite/:secret: their password, and the name this device pairs as. */
@Serializable
data class AcceptInviteRequest(val password: String, val name: String, val platform: String)
