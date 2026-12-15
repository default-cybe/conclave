package dev.conclave.app.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import dev.conclave.app.ui.common.CodeBox
import dev.conclave.app.ui.theme.CodeStyle
import dev.conclave.app.ui.theme.Conclave
import dev.conclave.app.ui.theme.ConclaveType
import dev.conclave.client.logic.Finding
import dev.conclave.client.logic.ModelRefs

/**
 * A Security mode finding in the log (web FindingCard.tsx): its number,
 * title and state, the lane oracle's runs and evidence ("Run and confirm"),
 * the refuter's votes, and the assumptions nobody tested. The hub says
 * "confirmed" only when the oracle passed, so the card takes the state as sent.
 */
@Composable
fun FindingCard(f: Finding, modifier: Modifier = Modifier, inset: androidx.compose.ui.unit.Dp = 20.dp) {
    val c = Conclave.colors
    val state = f.shownState
    val tone = mapOf("confirmed" to c.ok, "partial" to c.warn, "refuted" to c.fault)
    Column(modifier.fillMaxWidth().padding(horizontal = inset, vertical = 8.dp).semantics { contentDescription = "Finding ${f.n}, $state" }) {
        Row(verticalAlignment = Alignment.Top) {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(color = c.fg3, fontWeight = FontWeight.Normal)) { append("Finding ${f.n} ") }
                    append(f.title)
                },
                style = ConclaveType.body.copy(fontWeight = FontWeight.SemiBold),
                color = c.fg,
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(12.dp))
            Text(state, style = ConclaveType.meta, color = tone.getValue(state))
        }
        Text(
            buildAnnotatedString {
                append(f.summary + " ")
                withStyle(SpanStyle(fontFamily = CodeStyle.fontFamily, color = c.fg3)) { append(f.where) }
            },
            style = ConclaveType.body,
            color = c.fg2,
            modifier = Modifier.padding(top = 4.dp),
        )
        val oracle = f.oracle
        if (oracle != null) {
            Part("Run and confirm", listOfNotNull("sec-validator", oracle.model?.let { ModelRefs.displayName(it) }, oracle.on?.let { "on $it" }).joinToString(", ")) {
                oracle.runs.forEach { r -> KV(r.label, r.detail, if (r.pass) "pass" else "fail", if (r.pass) c.ok else c.fault) }
                oracle.evidence?.let { CodeBox(it, maxLines = 12, modifier = Modifier.padding(top = 8.dp)) }
                oracle.result?.let { Text("Saved to $it. Auth headers redacted.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 6.dp)) }
                if (state != "confirmed") f.next?.let { Text(it, style = ConclaveType.meta, color = c.warn, modifier = Modifier.padding(top = 6.dp)) }
            }
        } else {
            Part("Run and confirm", "not run") { f.next?.let { Text(it, style = ConclaveType.body, color = c.fg3, modifier = Modifier.padding(vertical = 7.dp)) } }
        }
        Part("Refuter", listOfNotNull("sec-refuter, one call, three lenses", f.refuter?.model?.let { ModelRefs.displayName(it) }).joinToString(", ")) {
            f.refuter?.votes.orEmpty().forEach { v -> KV(v.lens, v.reason, v.vote, if (v.vote == "holds") c.fg2 else c.fault) }
            Text("Votes never mark a finding confirmed. Only the run above does.", style = ConclaveType.meta, color = c.fg3, modifier = Modifier.padding(top = 4.dp))
        }
        val assumptions = f.refuter?.assumptions.orEmpty()
        if (assumptions.isNotEmpty()) {
            val untested = f.untested
            Part("Assumptions", if (untested > 0) "$untested untested" else "all tested", if (untested > 0) c.warn else null) {
                assumptions.forEach { a ->
                    KV(if (a.tested) "tested" else "untested", "${a.text} ${a.how}", if (a.tested) "checked" else "in proof plan", if (a.tested) c.ok else c.warn)
                }
            }
        }
    }
}

@Composable
private fun Part(title: String, meta: String, metaColor: Color? = null, content: @Composable () -> Unit) {
    val c = Conclave.colors
    Column(Modifier.padding(top = 16.dp)) {
        Row(verticalAlignment = Alignment.Bottom) {
            Text(title, style = ConclaveType.body.copy(fontWeight = FontWeight.SemiBold), color = c.fg)
            Spacer(Modifier.width(8.dp))
            Text(meta, style = ConclaveType.meta, color = metaColor ?: c.fg3, modifier = Modifier.weight(1f, fill = false))
        }
        HorizontalDivider(Modifier.padding(top = 6.dp), thickness = 1.dp, color = c.rule)
        content()
    }
}

/** One row: the key, its state word at the right, the detail under it (the phone layout of the web card). */
@Composable
private fun KV(k: String, v: String, state: String, tone: Color) {
    val c = Conclave.colors
    Column(Modifier.fillMaxWidth().padding(vertical = 7.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row {
            Text(k, style = ConclaveType.body, color = c.fg2, modifier = Modifier.weight(1f))
            Text(state, style = ConclaveType.meta, color = tone)
        }
        if (v.isNotBlank()) Text(v, style = ConclaveType.body, color = c.fg3)
    }
}
