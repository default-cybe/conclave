package dev.conclave.client.model

import kotlinx.serialization.Serializable

/** A starter routine (GET /api/routines/templates): Use opens the editor prefilled. */
@Serializable
data class RoutineTemplate(
    val id: String,
    val name: String = "",
    val description: String = "",
    val schedule: String = "",
    val prompt: String = "",
    val agent: String? = null,
    val mode: SessionMode? = null,
    val notify: String? = null,
    val sessionPolicy: String? = null,
    val timezone: String? = null,
    val allow: List<String> = emptyList(),
    val deny: List<String> = emptyList(),
    val precheck: String? = null,
    val onApproval: String? = null,
)

/** A need of a suggestion the hub does not meet yet ("Basic Memory MCP server"). */
@Serializable
data class SuggestionNeed(val label: String = "", val optional: Boolean = false, val catalog: String? = null)

/** A suggested routine (GET /api/routines/suggestions, ECOSYSTEM.md 2.3). */
@Serializable
data class RoutineSuggestion(
    val id: String,
    val name: String = "",
    val description: String = "",
    val schedule: String = "",
    val prompt: String = "",
    val agent: String? = null,
    val category: String = "",
    val replacedBy: String? = null,
    val recommended: Boolean = false,
    val enabledByDefault: Boolean = true,
    /** hub, proxmox, workstation, laptop or each */
    val deviceRole: String = "hub",
    val eachOf: List<String> = emptyList(),
    val hubNeedsRepos: Boolean = false,
    val allow: List<String> = emptyList(),
    val deny: List<String> = emptyList(),
    val precheck: String? = null,
    val outputs: String = "",
    val risk: String = "",
    val added: List<String> = emptyList(),
    val missing: List<SuggestionNeed> = emptyList(),
    /** Hub gaps still open: Add is disabled while this is not empty. */
    val waitingOn: List<kotlinx.serialization.json.JsonElement> = emptyList(),
)

@Serializable
data class RoutineSuggestions(val suggestions: List<RoutineSuggestion> = emptyList(), val hubRepos: Boolean = false)

@Serializable
data class AddSuggestionResult(val routines: List<Routine> = emptyList(), val agentCreated: String? = null)
