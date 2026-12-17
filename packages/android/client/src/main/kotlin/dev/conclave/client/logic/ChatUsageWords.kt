package dev.conclave.client.logic

import dev.conclave.client.model.TokenShare
import dev.conclave.client.model.UsageBucket
import kotlin.math.roundToInt

/** Usage by chat words, the same as the web's features/usage/ByChat.tsx. */
object ChatUsageWords {
    /** A model without the plan prefix CLIProxyAPI puts on it ("personal-gpt/gpt-6.1-sol"). */
    private fun bare(model: String) = model.substringAfterLast('/')

    fun percent(f: Double): String = if (f > 0 && f < 0.01) "<1%" else "${(f * 100).roundToInt()}%"

    /** Cache read share: reads / (input + reads + writes) (web UsagePage cacheRate); null with no prompt tokens. */
    fun readShare(b: UsageBucket): Double? {
        val prompt = b.inputTokens + b.cacheReadTokens + b.cacheWriteTokens
        return if (prompt > 0) b.cacheReadTokens.toDouble() / prompt else null
    }

    /** Model families in the range, most used first, each with the exact model names the hub filters on. */
    fun families(byModel: List<UsageBucket>): Map<String, List<String>> =
        byModel.filter { it.key.isNotBlank() }
            .groupBy { PickerTabs.familyOf(it.key).name.ifBlank { bare(it.key) } }
            .entries.sortedByDescending { e -> e.value.sumOf { it.inputTokens + it.outputTokens } }
            .associate { e -> e.key to e.value.map { it.key } }

    /** The model names for an "f:<family>" filter in this range; null for another filter or a family the range never used. */
    fun modelsFor(filter: String, byModel: List<UsageBucket>): List<String>? =
        if (filter.startsWith("f:")) families(byModel)[filter.drop(2)] else null

    /** "gpt-6.1-sol 70%, claude-opus-5-5 30%": the top three models, plan prefixes merged. */
    fun mix(models: List<TokenShare>): String {
        val merged = models.groupBy { bare(it.key) }.mapValues { e -> e.value.sumOf { it.tokens } }.entries.sortedByDescending { it.value }
        val total = merged.sumOf { it.value }.takeIf { it > 0 } ?: 1L
        val top = merged.take(3).joinToString(", ") { "${it.key} ${percent(it.value.toDouble() / total)}" }
        return if (merged.size > 3) "$top, +${merged.size - 3}" else top
    }
}
