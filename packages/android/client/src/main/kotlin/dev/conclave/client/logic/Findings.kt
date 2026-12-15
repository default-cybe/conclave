package dev.conclave.client.logic

import dev.conclave.client.ConclaveJson
import dev.conclave.client.model.Message
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/**
 * A Security mode finding in the log (web FindingCard.tsx,
 * docs/design/SECURITY-MODE.md 3.1): a notice whose meta has type
 * "finding", which the security-hunt workflow posts. It carries the lane
 * oracle's runs and evidence, the refuter's votes, and the assumptions
 * nobody tested. The hub says "confirmed" only when the oracle passed, so
 * the card takes the state as sent; anything else reads "partial".
 */
@Serializable
data class Finding(
    val n: Int = 0,
    val title: String = "",
    val state: String = "partial",
    val where: String = "",
    val summary: String = "",
    val oracle: Oracle? = null,
    val refuter: Refuter? = null,
    val next: String? = null,
) {
    @Serializable
    data class Run(val label: String = "", val detail: String = "", val pass: Boolean = false)

    @Serializable
    data class Oracle(val model: String? = null, val on: String? = null, val runs: List<Run> = emptyList(), val evidence: String? = null, val result: String? = null)

    @Serializable
    data class Vote(val lens: String = "", val vote: String = "", val reason: String = "")

    @Serializable
    data class Assumption(val text: String = "", val tested: Boolean = false, val how: String = "")

    @Serializable
    data class Refuter(val model: String? = null, val votes: List<Vote> = emptyList(), val assumptions: List<Assumption> = emptyList())

    /** "confirmed", "refuted", or "partial" for anything else. */
    val shownState: String get() = if (state == "confirmed" || state == "refuted") state else "partial"

    val untested: Int get() = refuter?.assumptions.orEmpty().count { !it.tested }
}

object Findings {

    fun isFinding(m: Message): Boolean = (m.meta?.get("type") as? JsonPrimitive)?.contentOrNull == "finding"

    /** The finding a notice carries; null when it is none, or one this app cannot read. */
    fun of(m: Message): Finding? = if (!isFinding(m)) null else parse(m.meta)

    fun parse(meta: JsonObject?): Finding? =
        meta?.let { runCatching { ConclaveJson.decodeFromJsonElement(Finding.serializer(), it) }.getOrNull() }
}
