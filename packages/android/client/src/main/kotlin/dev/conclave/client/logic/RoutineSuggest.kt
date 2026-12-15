package dev.conclave.client.logic

import dev.conclave.client.model.Device
import dev.conclave.client.model.RoutineSuggestion

/*
 * Words for Suggested routines, ported from web features/routines/suggest.ts
 * and Suggested.tsx, with the device roles of core scheduler/suggest.ts.
 */
object RoutineSuggest {
    private val CATEGORY_ORDER = listOf("memory", "homelab", "security", "dev", "uni", "meta")
    val CATEGORY_WORD = mapOf("memory" to "Memory", "homelab" to "Homelab", "security" to "Security", "dev" to "Dev", "uni" to "Uni", "meta" to "Upkeep")
    private val ROLE_SHORT = mapOf("hub" to "the hub", "proxmox" to "the Proxmox host", "workstation" to "your workstation", "laptop" to "your laptop", "each" to "each machine")

    /** Good first routines, in order, for the empty state. */
    private val STARTERS = listOf("librarian-deep-pass", "backup-check", "github-inbox", "unpushed-work", "disk-health", "token-cost-review", "cve-watch")

    /** Grouped by category in a fixed order. */
    fun grouped(list: List<RoutineSuggestion>): List<Pair<String, List<RoutineSuggestion>>> =
        CATEGORY_ORDER.map { c -> c to list.filter { it.category == c } }.filter { it.second.isNotEmpty() }

    /** "Sundays at 04:10"; a webhook-only routine says so. */
    fun whenWords(schedule: String): String =
        if (Regex("^@once 2099").containsMatchIn(schedule.trim())) "When its webhook is called" else Schedules.describe(schedule)

    /** The description without its leading schedule ("Sundays 04:10 on the workstation: reads ..." -> "Reads ..."). */
    fun whatWords(description: String): String {
        val rest = description.replaceFirst(Regex("^[^:]{0,80}?\\d{1,2}:\\d{2}[^:]{0,60}:\\s*"), "")
        return rest.replaceFirstChar { it.uppercaseChar() }
    }

    /** "Basic Memory MCP server (0.24 or newer)" -> "Basic Memory". */
    fun shortNeed(label: String): String = label
        .replace(Regex("\\s*\\(.*?\\)\\s*"), " ")
        .replace(Regex("\\s+MCP server\\b", RegexOption.IGNORE_CASE), "")
        .replace(Regex(",.*$"), "")
        .trim()

    /** "Needs Basic Memory and GitHub." or null when nothing required is missing. */
    fun missingLine(s: RoutineSuggestion): String? =
        s.missing.filter { !it.optional }.map { shortNeed(it.label) }.takeIf { it.isNotEmpty() }?.let { "Needs ${it.joinToString(" and ")}." }

    private fun matches(role: String, d: Device): Boolean {
        val pve = Regex("^(pve|proxmox)\\b", RegexOption.IGNORE_CASE)
        return when (role) {
            "proxmox" -> pve.containsMatchIn(d.name) || pve.containsMatchIn(d.info?.hostname.orEmpty()) || d.info?.clis?.containsKey("pvesh") == true
            "workstation" -> Regex("desktop|workstation|arch|tower|\\bpc\\b", RegexOption.IGNORE_CASE).containsMatchIn(d.name) && d.info?.platform != "darwin"
            "laptop" -> Regex("mac|book|laptop", RegexOption.IGNORE_CASE).containsMatchIn(d.name) || d.info?.platform == "darwin"
            else -> false
        }
    }

    /** The device a role means on this hub (core roleDevice). */
    fun roleDevice(role: String, devices: List<Device>): Device? {
        val hub = devices.firstOrNull { it.id == "local" }
        if (role == "hub") return hub ?: devices.firstOrNull()
        if (role == "each") return null
        val others = devices.filter { it.id != "local" }
        val found = others.firstOrNull { matches(role, it) && it.online } ?: others.firstOrNull { matches(role, it) }
        if (found != null || role != "workstation") return found
        return others.firstOrNull { it.online } ?: hub
    }

    private fun offered(s: RoutineSuggestion, devices: List<Device>, hubRepos: Boolean) =
        if (s.hubNeedsRepos && !hubRepos) devices.filter { it.id != "local" } else devices

    /** "on arch-desktop", "on pve and arch-desktop", "on each machine". */
    fun whereWords(s: RoutineSuggestion, all: List<Device>, hubRepos: Boolean): String {
        val devices = offered(s, all, hubRepos)
        if (s.deviceRole == "each") {
            val names = if (s.eachOf.isEmpty()) emptyList() else s.eachOf.mapNotNull { roleDevice(it, devices) }.distinct().map { it.name }
            if (names.isEmpty()) return "on each machine"
            return "on " + if (names.size == 1) names[0] else names.dropLast(1).joinToString(", ") + " and " + names.last()
        }
        return roleDevice(s.deviceRole, devices)?.let { "on ${it.name}" } ?: "on ${ROLE_SHORT[s.deviceRole] ?: s.deviceRole}"
    }

    /** Up to n starters this hub can add now and whose machine it has. */
    fun starterPicks(list: List<RoutineSuggestion>, n: Int, devices: List<Device>): List<RoutineSuggestion> {
        fun fits(s: RoutineSuggestion) = (s.deviceRole != "proxmox" && s.deviceRole != "laptop") || roleDevice(s.deviceRole, devices) != null
        fun ready(s: RoutineSuggestion) = s.waitingOn.isEmpty() && fits(s)
        val byId = list.associateBy { it.id }
        val first = STARTERS.mapNotNull { byId[it] }.filter(::ready)
        val rest = list.filter { it.recommended && ready(it) && it.id !in STARTERS }
        return (first + rest).take(n)
    }
}
