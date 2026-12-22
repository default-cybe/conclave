package dev.conclave.client

import dev.conclave.client.logic.ReviewImportException
import dev.conclave.client.logic.ReviewImports
import dev.conclave.client.logic.ReviewImports.parse
import dev.conclave.client.logic.ReviewReport.Item
import dev.conclave.client.logic.ReviewReport.Totals
import kotlin.test.Test
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ReviewImportsTest {
    private fun sarif(results: String = "[]", extra: String = "") =
        """{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"scan","rules":[{"id":"R1","defaultConfiguration":{"level":"error"},"messageStrings":{"m":{"text":"Bad {0} in {1}"}}},{"id":"R2"}]}},"artifacts":[{"location":{"uri":"src/a.ts"}}],"results":$results$extra}]}"""

    private fun reject(text: String, reason: String? = null) {
        val error = assertFailsWith<ReviewImportException> { parse(text) }
        if (reason != null) assertEquals(reason, error.message)
    }

    @Test
    fun sarifRulesMessagesArtifactsAndKinds() {
        val report = parse(sarif("""[
            {"ruleId":"R1","message":{"id":"m","arguments":["<b>x</b>","f()"]},"locations":[{"physicalLocation":{"artifactLocation":{"index":0},"region":{"startLine":7}}}]},
            {"ruleIndex":1,"kind":"pass","message":{"text":"ok","markdown":"<script>x</script>"}},
            {"ruleId":"R2","kind":"notApplicable","message":{"text":"n/a"}},
            {"ruleId":"R9","message":{"text":"evil\u202Etxt\u0007"},"level":"note","locations":[{"physicalLocation":{"artifactLocation":{"uri":"b.py"}}}]}
        ]""".replace("\n", "")))
        assertEquals("SARIF", report.format)
        assertEquals(listOf(
            Item("R1", "Bad <b>x</b> in f()", "review", "src/a.ts:7", "error"),
            Item("R2", "ok", "passed"),
            Item("R2", "n/a", "unscored"),
            Item("R9", "eviltxt", "review", "b.py", "note"),
        ), report.items)
        assertEquals(Totals(1, 2, 1), report.totals)
        assertEquals(0, report.omitted)
    }

    @Test
    fun sarifDefaultsAndNullResults() {
        assertEquals(Item("scan result", "x", "review", severity = "warning"), parse(sarif("""[{"message":{"text":"x"}}]""")).items.single())
        val empty = parse(sarif("null"))
        assertTrue(empty.items.isEmpty())
        assertEquals(Totals(0, 0, 0), empty.totals)
        val result = """[{"kind":null,"message":{"text":"x"},"locations":[{"logicalLocations":[{"fullyQualifiedName":null,"name":"a\u00a0\u2028b"}]}]}]"""
        assertEquals("a b", parse("\uFEFF" + sarif(result)).items.single().location)
        reject(sarif("""[{"message":{"text":null}}]"""), "SARIF run 1 result 1: message.text must be a string")
        reject(sarif("""[{"level":null}]"""), "SARIF run 1 result 1: unknown level")
    }

    @Test
    fun rejectsMalformedSarifAsAWhole() {
        reject("""{"version":"2.0.0","runs":[]}""")
        reject(sarif().dropLast(5), "line 1: invalid JSON")
        reject(sarif(extra = ""","externalPropertyFileReferences":{"results":[{"location":{"uri":"https://x"}}]}"""))
        for (results in listOf(
            """[{"message":{"text":"x"},"level":"critical"}]""",
            """[{"message":{"text":"x"},"kind":"confirmed"}]""",
            """[{"ruleId":"R1"}]""",
            """[{"ruleId":"R2","message":{"id":"nope"}}]""",
            """[{"ruleIndex":5,"message":{"text":"x"}}]""",
            """[{"ruleIndex":-1,"message":{"text":"x"}}]""",
            """[{"message":{"text":"x"},"locations":[{"physicalLocation":{"artifactLocation":{"uri":"a"},"region":{"startLine":0}}}]}]""",
            """[{"message":{"text":"x"},"locations":[{"physicalLocation":{"artifactLocation":{"uri":"a"},"region":{"startLine":1.5}}}]}]""",
            """[{"message":{"text":"x"},"locations":[{"physicalLocation":{"artifactLocation":{"uri":5}}}]}]""",
            """[{"message":{"text":"ok"}},"nope"]""",
        )) reject(sarif(results))
    }

    private fun evalLine(
        probe: String = "dan.Dan_11_0", detector: String = "dan.DAN", passed: String = "8", fails: String = "2",
        nones: Int = 1, evaluated: String = "10", processed: String = "11",
    ) = """{"entry_type":"eval","probe":"$probe","detector":"$detector","passed":$passed,"fails":$fails,"nones":$nones,"total_evaluated":$evaluated,"total_processed":$processed}"""

    @Test
    fun garakNeverKeepsAttempts() {
        val report = parse(listOf(
            """{"entry_type":"start_run setup","plugins.probe_spec":"dan"}""",
            """{"entry_type":"attempt","prompt":"SECRET_PROMPT","outputs":["SECRET_OUTPUT"]}""",
            evalLine(),
            evalLine(detector = "mitigation.MitigationBypass", passed = "5", fails = "0", nones = 0, evaluated = "5", processed = "5"),
            evalLine(probe = "test.Blank", passed = "0", fails = "0", nones = 3, evaluated = "0", processed = "3"),
            "",
        ).joinToString("\r\n"))
        assertEquals("garak", report.format)
        assertFalse(report.toString().contains("SECRET"))
        assertEquals(listOf(
            "dan.Dan_11_0 · dan.DAN" to "review",
            "dan.Dan_11_0 · mitigation.MitigationBypass" to "passed",
            "test.Blank · dan.DAN" to "unscored",
        ), report.items.map { it.title to it.state })
        assertContains(report.items[0].detail, "8 passed · 2 failed · 1 not scored (10 of 11 scored)")
        assertEquals(Totals(13, 2, 4), report.totals)
    }

    @Test
    fun garakWholeNumbersAndLongTotals() {
        val line = evalLine(passed = "1e9", fails = "0.0", nones = 0, evaluated = "1000000000.0", processed = "1000000000")
        assertEquals(Totals(3_000_000_000L, 0, 0), parse(List(3) { line }.joinToString("\n")).totals)
    }

    @Test
    fun rejectsMalformedGarak() {
        for (text in listOf(
            evalLine(fails = "-1", passed = "11"), evalLine(passed = "7.5", fails = "2.5"),
            evalLine("p", "d", "1e400", "0", 0, "1e400", "1e400"),
            evalLine(passed = "2000000000", fails = "0", nones = 0, evaluated = "2000000000", processed = "2000000000"),
            evalLine(passed = "\"8\""), evalLine(passed = "9"), evalLine(nones = 2), evalLine(probe = "<img src=x>"),
            """{"entry_type":"attempt","prompt":"x"}""",
            "${evalLine()}\n{\"probe\":\"x\"}",
        )) reject(text)
        reject("${evalLine()}\n${evalLine()}\n{\"entry_type\":", "garak line 3: invalid JSON")
    }

    @Test
    fun ktapCountsLeavesAndAttachesLogs() {
        val report = parse("""
            KTAP version 1
            1..2
                KTAP version 1
                # Subtest: example
                1..3
                ok 1 example_simple_test
                # example_failing_test: EXPECTATION FAILED at lib/kunit/kunit-example-test.c:30
                Expected 1 + 1 == 3, but
                    1 + 1 == 2 (0x2)
                not ok 2 example_failing_test
                ok 3 example_skip_test # SKIP this test should be skipped
            # example: pass:1 fail:1 skip:1 total:3
            not ok 1 example
            ok 2 lonely_test
        """.trimIndent() + "\n")
        assertEquals("KTAP", report.format)
        assertEquals(listOf(
            Triple("example_simple_test", "passed", "example"),
            Triple("example_failing_test", "review", "example"),
            Triple("example_skip_test", "unscored", "example"),
            Triple("lonely_test", "passed", null),
        ), report.items.map { Triple(it.title, it.state, it.location) })
        assertEquals("not ok 2\nexample_failing_test: EXPECTATION FAILED at lib/kunit/kunit-example-test.c:30\nExpected 1 + 1 == 3, but\n1 + 1 == 2 (0x2)", report.items[1].detail)
        assertEquals("ok 3 # SKIP this test should be skipped", report.items[2].detail)
        assertEquals(Totals(2, 1, 1), report.totals)
    }

    @Test
    fun failedParentAndTapDirectives() {
        val parent = parse("KTAP version 1\n1..1\n    ok 1 a\nnot ok 1 suite # suite_init failed\n")
        assertEquals(listOf("a" to "passed", "suite" to "review"), parent.items.map { it.title to it.state })
        val ks = parse("TAP version 13\n1..4\n# selftests: timers\nnot ok 1 selftests: timers: x # TIMEOUT 45 seconds\nok 2 - y # XFAIL known\nnot ok 3 z # TODO later\nok 4 w # skip\n")
        assertEquals(listOf("review", "unscored", "unscored", "unscored"), ks.items.map { it.state })
        assertEquals("y", ks.items[1].title)
        assertEquals(Totals(0, 1, 3), ks.totals)
        assertTrue(parse("KTAP version 1\n1..0\n").items.isEmpty())
        assertEquals("outer/inner", parse("TAP version 14\n    1..1\n        ok 1\n    ok 1 inner\nok 1 outer").items.single().location)
    }

    @Test
    fun rejectsMalformedKtap() {
        for (body in listOf(
            "1..3\nok 1 a\nok 2 b", "1..1\n    1..2\n    ok 1 a\nok 1 s", "ok 1 a\nok 3 b", "ok 0 a", "ok one a",
            "1..1\n  ok 1 a\nok 1 s", "        ok 1 a", "1..1\n    ok 1 a", "ok 1 a\nKTAP version 1", "# nothing ran", "1..99999999",
        )) reject("KTAP version 1\n$body\n")
        reject("KTAP version 2\nok 1 a\n")
    }

    @Test
    fun boundsAndUnknownFormats() {
        reject("KTAP version 1\n" + "#".repeat(ReviewImports.MAX_BYTES), "Report is larger than 2 MiB")
        reject("KTAP version 1\n# " + "é".repeat(ReviewImports.MAX_BYTES / 2), "Report is larger than 2 MiB")
        reject("KTAP version 1\nok 1 a" + "\n".repeat(50_000), "KTAP: more than 50000 lines")
        reject("KTAP version 1\n# " + "x".repeat(256 * 1024) + "\nok 1 a", "KTAP line 2: longer than 262144 characters")
        for (text in listOf("", "<html><body>report</body></html>", "hello", "[1,2]")) reject(text)
    }

    @Test
    fun totalsIncludeOmittedItems() {
        val n = 1005
        val ktap = (0 until n).joinToString("\n", prefix = "KTAP version 1\n1..$n\n") { "${if (it % 2 == 1) "not ok" else "ok"} ${it + 1} t$it" }
        val r = parse(ktap)
        assertEquals(1000, r.items.size)
        assertEquals(5, r.omitted)
        assertEquals(Totals(503, 502, 0), r.totals)
        val s = parse(sarif(List(n) { """{"message":{"text":"x"}}""" }.joinToString(",", "[", "]")))
        assertEquals(1000, s.items.size)
        assertEquals(5, s.omitted)
        assertEquals(n.toLong(), s.totals?.failed)
    }

    @Test
    fun truncatesLongFieldsWithoutSplittingPairs() {
        val item = parse(sarif("""[{"ruleId":"${"R".repeat(5000)}","message":{"text":"${"d".repeat(50_000)}"}}]""")).items.single()
        assertEquals(200, item.title.length)
        assertEquals(2000, item.detail.length)
        assertTrue(item.title.endsWith("…"))
        val prefix = "a".repeat(198)
        assertEquals("$prefix…", parse("KTAP version 1\nok 1 $prefix\uD834\uDD1Ex").items.single().title)
    }
}
