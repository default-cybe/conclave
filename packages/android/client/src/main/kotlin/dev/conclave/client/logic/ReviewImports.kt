package dev.conclave.client.logic

import dev.conclave.client.logic.ReviewReport.Item
import dev.conclave.client.logic.ReviewReport.Totals
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Plain text for local review. Detector failures are not confirmed findings. */
data class ReviewReport(val format: String, val items: List<Item>, val omitted: Int, val totals: Totals?) {
    data class Item(
        val title: String,
        val detail: String,
        val state: String,
        val location: String? = null,
        val severity: String? = null,
    )

    data class Totals(val passed: Long, val failed: Long, val unscored: Long)
}

class ReviewImportException(message: String) : IllegalArgumentException(message)

internal const val REVIEW_SPACE = "[\t\n\u000B\u000C\r \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]"
internal fun Char.isReviewSpace(): Boolean = this == '\uFEFF' || (isWhitespace() && this !in '\u001C'..'\u001F')

private val literal = Regex("""(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)(?=[ \t\r\n,}\]]|\z)""")

/** JsonElement can accept arbitrary unquoted literals. Check tokens before decoding the tree. */
internal fun reviewJson(text: String): JsonElement {
    var quoted = false
    var i = 0
    while (i < text.length) {
        val c = text[i++]
        when {
            c == '"' -> quoted = !quoted
            quoted && c == '\\' -> i++
            quoted -> require(c >= ' ') { "Control character in string" }
            c !in " \t\r\n{}[]:," -> i = literal.matchAt(text, i - 1)?.range?.last?.plus(1)
                ?: throw IllegalArgumentException("Invalid literal at offset ${i - 1}")
        }
    }
    return Json.parseToJsonElement(text)
}

/** Read the whole report or reject it, even when only the first thousand results are shown. */
object ReviewImports {
    const val MAX_BYTES = 2 * 1024 * 1024
    private const val MAX_LINES = 50_000
    private const val MAX_LINE_CHARS = 256 * 1024
    private const val MAX_ITEMS = 1_000
    private const val MAX_SARIF_RUNS = 100
    private const val MAX_SARIF_RESULTS = 50_000
    private const val MAX_KTAP_DEPTH = 16
    private const val MAX_COUNT = 1_000_000_000
    private const val MAX_TITLE = 200
    private const val MAX_DETAIL = 2_000
    private const val MAX_LOCATION = 500

    private val controls = Regex("""[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]""")
    private val spaces = Regex("$REVIEW_SPACE+")
    private const val VERSION = "(?:KTAP version 1|TAP version 1[34])"
    private val header = Regex("^$VERSION$REVIEW_SPACE*(?:\n|\\z)")

    fun parse(text: String): ReviewReport {
        if (text.length > MAX_BYTES || exceedsByteLimit(text)) fail("Report is larger than 2 MiB")
        val body = text.removePrefix("\uFEFF")
        val first = body.trimStart(Char::isReviewSpace)
        if (header.containsMatchIn(first)) return ktap(first)
        if (first.startsWith('{')) {
            val head = json(first.substringBefore('\n'), "line 1")
            return if (head is JsonObject && "entry_type" in head) garak(body) else sarif(body)
        }
        fail("Unrecognized report: expected SARIF 2.1.0 JSON, garak JSONL or KTAP text")
    }

    // TextEncoder counts an unpaired surrogate as U+FFFD (three bytes), not JVM's '?'.
    private fun exceedsByteLimit(text: String): Boolean {
        var bytes = 0
        var i = 0
        while (i < text.length) {
            val code = text.codePointAt(i)
            bytes += when {
                code < 0x80 -> 1
                code < 0x800 -> 2
                code < 0x10000 -> 3
                else -> 4
            }
            if (bytes > MAX_BYTES) return true
            i += Character.charCount(code)
        }
        return false
    }

    private fun fail(message: String): Nothing = throw ReviewImportException(message)

    private fun clean(value: String, max: Int, oneLine: Boolean = true): String {
        val plain = controls.replace(value, "")
        val text = (if (oneLine) spaces.replace(plain, " ") else plain).trim(Char::isReviewSpace)
        if (text.length <= max) return text
        var end = max - 1
        if (text[end - 1].isHighSurrogate()) end--
        return text.take(end) + "…"
    }

    private fun json(text: String, where: String): JsonElement = try {
        reviewJson(text)
    } catch (_: Exception) {
        fail("$where: invalid JSON")
    } catch (_: StackOverflowError) {
        fail("$where: invalid JSON")
    }

    private fun lines(text: String, format: String): List<String> {
        // The last split holds the remainder only when the report is already too long.
        val all = text.split('\n', limit = MAX_LINES + 1)
        if (all.size > MAX_LINES) fail("$format: more than $MAX_LINES lines")
        return all.mapIndexed { i, line ->
            if (line.length > MAX_LINE_CHARS) fail("$format line ${i + 1}: longer than $MAX_LINE_CHARS characters")
            line.removeSuffix("\r")
        }
    }

    private class Collector {
        val items = mutableListOf<Item>()
        var passed = 0L
        var failed = 0L
        var unscored = 0L

        fun add(state: String, make: () -> Item) {
            when (state) {
                "review" -> failed++
                "passed" -> passed++
                else -> unscored++
            }
            if (items.size < MAX_ITEMS) items.add(make())
        }

        fun done(format: String, totals: Totals = Totals(passed, failed, unscored)): ReviewReport =
            ReviewReport(format, items, (passed + failed + unscored).toInt() - items.size, totals)
    }

    private fun JsonElement?.string(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun JsonElement?.whole(): Long? {
        if (this !is JsonPrimitive || isString) return null
        val n = content.toDoubleOrNull() ?: return null
        return if (n >= 0 && n <= 9_007_199_254_740_991.0 && n % 1.0 == 0.0) n.toLong() else null
    }

    private val garakName = Regex("[A-Za-z0-9_][A-Za-z0-9_.:-]{0,119}")

    private fun garak(text: String): ReviewReport {
        val out = Collector()
        var passed = 0L
        var failed = 0L
        var unscored = 0L
        lines(text, "garak").forEachIndexed { i, line ->
            if (line.all(Char::isReviewSpace)) return@forEachIndexed
            val where = "garak line ${i + 1}"
            val entry = json(line, where)
            if (entry !is JsonObject || entry["entry_type"].string() == null) fail("$where: missing entry_type")
            if (entry["entry_type"].string() != "eval") return@forEachIndexed
            fun name(key: String) = entry[key].string()?.takeIf { garakName.matches(it) }
                ?: fail("$where: invalid $key name")
            fun count(key: String) = entry[key].whole()?.takeIf { it <= MAX_COUNT }
                ?: fail("$where: $key must be a whole number from 0 to $MAX_COUNT")
            val probe = name("probe")
            val detector = name("detector")
            val pass = count("passed")
            val fails = count("fails")
            val nones = count("nones")
            val evaluated = count("total_evaluated")
            val processed = count("total_processed")
            if (pass + fails != evaluated) fail("$where: passed + fails does not equal total_evaluated")
            if (evaluated + nones != processed) fail("$where: total_evaluated + nones does not equal total_processed")
            passed += pass
            failed += fails
            unscored += nones
            val state = when {
                fails > 0 -> "review"
                nones > 0 || evaluated == 0L -> "unscored"
                else -> "passed"
            }
            out.add(state) {
                Item("$probe · $detector", "$pass passed · $fails failed · $nones not scored ($evaluated of $processed scored). Detector counts, not confirmed issues.", state)
            }
        }
        if (out.items.isEmpty()) fail("garak: no eval entries found")
        return out.done("garak", Totals(passed, failed, unscored))
    }

    private val kinds = setOf("pass", "open", "informational", "notApplicable", "review", "fail")
    private val levels = setOf("none", "note", "warning", "error")
    private val placeholder = Regex("""\{([0-9]{1,3})\}""")

    // Kotlin null means absent; explicit JSON null still needs validation.
    private fun JsonElement?.array(where: String): List<JsonElement> =
        if (this == null) emptyList() else this as? JsonArray ?: fail("$where must be an array")

    private fun JsonElement?.optString(where: String): String? =
        if (this == null) null else string() ?: fail("$where must be a string")

    private fun JsonElement?.index(where: String): Long? =
        if (this == null) null else whole() ?: fail("$where must be a whole number of 0 or more")

    private fun List<JsonElement>.objectAt(index: Long): JsonObject? =
        if (index < size) this[index.toInt()] as? JsonObject else null

    private fun sarif(text: String): ReviewReport {
        val log = json(text, "SARIF") as? JsonObject
        val runs = log?.get("runs") as? JsonArray
        if (log?.get("version").string() != "2.1.0" || runs == null) fail("SARIF: expected version \"2.1.0\" with a runs array")
        if (runs.size > MAX_SARIF_RUNS) fail("SARIF: more than $MAX_SARIF_RUNS runs")
        val out = Collector()
        var seen = 0
        for ((r, run) in runs.withIndex()) {
            val at = "SARIF run ${r + 1}"
            if (run !is JsonObject) fail("$at: missing tool.driver.name")
            val driver = (run["tool"] as? JsonObject)?.get("driver") as? JsonObject
            val name = driver?.get("name").string() ?: fail("$at: missing tool.driver.name")
            if ("externalPropertyFileReferences" in run) fail("$at: external property files are not supported")
            val rules = driver?.get("rules").array("$at: tool.driver.rules")
            val artifacts = run["artifacts"].array("$at: artifacts")
            val byId = mutableMapOf<String, JsonObject>()
            for (rule in rules) {
                if (rule !is JsonObject) continue
                val id = rule["id"].string() ?: continue
                byId.putIfAbsent(id, rule)
            }
            if (run["results"] == JsonNull) continue
            for ((i, res) in run["results"].array("$at: results").withIndex()) {
                if (++seen > MAX_SARIF_RESULTS) fail("SARIF: more than $MAX_SARIF_RESULTS results")
                val where = "$at result ${i + 1}"
                if (res !is JsonObject) fail("$where: must be an object")
                val kind = when (val value = res["kind"]) {
                    null, JsonNull -> "fail"
                    else -> value.string()?.takeIf { it in kinds } ?: fail("$where: unknown kind")
                }
                val level = res["level"]?.let { value ->
                    value.string()?.takeIf { it in levels } ?: fail("$where: unknown level")
                }
                val id = res["ruleId"].optString("$where: ruleId")
                val index = res["ruleIndex"].index("$where: ruleIndex")
                val rule = if (index != null) rules.objectAt(index) ?: fail("$where: ruleIndex is out of range") else id?.let { byId[it] }
                val detail = message(res["message"], rule, where)
                val location = location(res["locations"], artifacts, where)
                val state = when (kind) {
                    "pass" -> "passed"
                    "informational", "notApplicable" -> "unscored"
                    else -> "review"
                }
                out.add(state) {
                    val config = rule?.get("defaultConfiguration") as? JsonObject
                    val severity = level ?: config?.get("level").string()?.takeIf { it in levels }
                        ?: if (kind == "fail") "warning" else "none"
                    Item(
                        clean(id ?: rule?.get("id").string().orEmpty(), MAX_TITLE).ifEmpty { clean("$name result", MAX_TITLE) },
                        clean(detail, MAX_DETAIL, false), state,
                        location?.takeIf { it.isNotEmpty() }?.let { clean(it, MAX_LOCATION) },
                        severity.takeUnless { it == "none" },
                    )
                }
            }
        }
        return out.done("SARIF")
    }

    private fun message(msg: JsonElement?, rule: JsonObject?, where: String): String {
        if (msg !is JsonObject) fail("$where: missing message")
        val args = msg["arguments"].array("$where: message.arguments")
        msg["text"].optString("$where: message.text")?.let { return it }
        val id = msg["id"].optString("$where: message.id") ?: fail("$where: message needs text or id")
        val strings = rule?.get("messageStrings") as? JsonObject
        val template = (strings?.get(id) as? JsonObject)?.get("text").string()
            ?: fail("$where: message id \"${clean(id, 80)}\" not found in rule")
        return placeholder.replace(template) { args.getOrNull(it.groupValues[1].toInt()).string() ?: it.value }
    }

    private fun location(value: JsonElement?, artifacts: List<JsonElement>, where: String): String? {
        val first = value.array("$where: locations").firstOrNull() ?: return null
        if (first !is JsonObject) fail("$where: location must be an object")
        val phys = first["physicalLocation"]
        if (phys == null) {
            val logical = first["logicalLocations"].array("$where: logicalLocations").firstOrNull() as? JsonObject ?: return null
            val name = logical["fullyQualifiedName"]?.takeUnless { it == JsonNull } ?: logical["name"]
            return name.optString("$where: logical location name")
        }
        if (phys !is JsonObject) fail("$where: physicalLocation must be an object")
        val art = phys["artifactLocation"]
        if (art != null && art !is JsonObject) fail("$where: artifactLocation must be an object")
        val a = art as? JsonObject
        var uri = a?.get("uri").optString("$where: artifactLocation.uri")
        val index = a?.get("index").index("$where: artifactLocation.index")
        if (uri == null && index != null) {
            val listed = artifacts.objectAt(index) ?: fail("$where: artifact index is out of range")
            uri = (listed["location"] as? JsonObject)?.get("uri").optString("$where: artifact uri")
        }
        val region = phys["region"]
        if (region != null && region !is JsonObject) fail("$where: region must be an object")
        val line = (region as? JsonObject)?.get("startLine").index("$where: region.startLine")
        if (line == 0L) fail("$where: region.startLine must be 1 or more")
        return if (uri != null && line != null) "$uri:$line" else uri
    }

    private class Level {
        var header = false
        var plan: Int? = null
        var count = 0
        val out = Collector()
    }

    private val version = Regex(VERSION)
    private val plan = Regex("""1\.\.([0-9]{1,6})""")
    private val resultStart = Regex("^(?:ok|not ok)(?![A-Za-z0-9_])")
    private val result = Regex("""(ok|not ok) ([1-9][0-9]{0,8})(?: (?:- )?([^\r\n\u2028\u2029]*))?""")
    private val hash = Regex("(?:^|$REVIEW_SPACE)#")
    private val directive = Regex("(?i)(SKIP|TODO|XFAIL|TIMEOUT|ERROR)(?![A-Za-z0-9_])$REVIEW_SPACE*[^\r\n\u2028\u2029]*")
    private val note = Regex("^#$REVIEW_SPACE?")

    private fun ktap(text: String): ReviewReport {
        val stack = mutableListOf<Level>()
        val notes = StringBuilder()
        var noteChars = 0
        for ((i, raw) in lines(text, "KTAP").withIndex()) {
            val where = "KTAP line ${i + 1}"
            val body = raw.trimStart(Char::isReviewSpace)
            if (body.isEmpty()) continue
            val indent = raw.length - body.length
            val isVersion = body.startsWith("KTAP version") || body.startsWith("TAP version")
            val isResult = resultStart.containsMatchIn(body)
            if (!isVersion && !isResult && !body.startsWith("1..") && !body.startsWith("# Subtest:")) {
                if (noteChars < MAX_DETAIL) notes.append('\n').append(note.replaceFirst(body, ""))
                noteChars += body.length
                continue
            }
            if (indent % 4 != 0 || raw.take(indent).any { it != ' ' }) fail("$where: indentation must be a multiple of 4 spaces")
            val depth = indent / 4
            if (depth + 1 < stack.size && !isResult) fail("$where: subtest has no result line")
            if (depth > stack.size) fail("$where: indentation skips a level")
            if (depth >= MAX_KTAP_DEPTH) fail("$where: nested deeper than $MAX_KTAP_DEPTH levels")
            if (depth == stack.size) stack.add(Level())
            val level = stack[depth]
            val line = body.trimEnd(Char::isReviewSpace)
            when {
                isVersion -> {
                    if (!version.matches(line)) fail("$where: unsupported version line")
                    if (level.header || level.count != 0 || level.plan != null) fail("$where: repeated version line")
                    level.header = true
                }
                body.startsWith("1..") -> {
                    val match = plan.matchEntire(line) ?: fail("$where: invalid plan")
                    if (level.plan != null) fail("$where: repeated plan")
                    level.plan = match.groupValues[1].toInt()
                }
                body.startsWith("# Subtest:") -> continue // The closing result names the suite.
                else -> {
                    val match = result.matchEntire(line) ?: fail("$where: invalid result line")
                    val (ok, num, rest) = match.destructured
                    if (num.toInt() != level.count + 1) fail("$where: expected test ${level.count + 1}, found $num")
                    level.count++
                    val mark = hash.find(rest)
                    val name = clean(rest.take(mark?.range?.first ?: rest.length), MAX_TITLE).ifEmpty { "test $num" }
                    val diag = if (mark == null) "" else rest.substring(mark.range.last + 1).trim(Char::isReviewSpace)
                    val word = directive.matchEntire(diag)?.groupValues?.get(1)?.uppercase()
                    val state = when (word) {
                        "SKIP", "TODO", "XFAIL" -> "unscored"
                        null -> if (ok == "not ok") "review" else "passed"
                        else -> "review"
                    }
                    val child = stack.getOrNull(depth + 1)
                    stack.subList(depth + 1, stack.size).clear()
                    if (child != null && child.plan != null && child.count != child.plan) {
                        fail("$where: subtest plan says ${child.plan}, found ${child.count}")
                    }
                    if (child != null && child.count > 0) merge(level.out, child.out, name)
                    // A suite can fail during setup even when every leaf passed.
                    if (child == null || child.count == 0 || (state == "review" && child.out.failed == 0L)) {
                        level.out.add(state) {
                            val summary = if (diag.isEmpty()) "$ok $num" else "$ok $num # $diag"
                            Item(name, clean(summary + notes, MAX_DETAIL, false), state)
                        }
                    }
                    notes.clear()
                    noteChars = 0
                }
            }
        }
        if (stack.size > 1) fail("KTAP: report ends inside a subtest")
        val top = stack.first()
        if (top.plan != null && top.count != top.plan) fail("KTAP: plan says ${top.plan}, found ${top.count}")
        if (top.plan == null && top.count == 0) fail("KTAP: no test results found")
        return top.out.done("KTAP")
    }

    private fun merge(parent: Collector, child: Collector, name: String) {
        parent.passed += child.passed
        parent.failed += child.failed
        parent.unscored += child.unscored
        for (item in child.items) {
            if (parent.items.size == MAX_ITEMS) break
            val path = if (item.location == null) name else "$name/${item.location}"
            parent.items.add(item.copy(location = clean(path, MAX_LOCATION)))
        }
    }
}
