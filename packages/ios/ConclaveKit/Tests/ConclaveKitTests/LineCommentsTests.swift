import Foundation
import Testing
@testable import ConclaveKit

// Port of the web's lineComments.test.ts cases that apply to one line.
struct LineCommentsTests {
    @Test func numbersFollowTheHunks() {
        let lines = Diffs.parse("--- a/x.ts\n+++ b/x.ts\n@@ -10,3 +10,3 @@\n keep\n-old\n+new\n tail\n")
        let n = LineComments.numbers(lines)
        #expect(n[0].old == nil && n[2].new == nil)
        #expect(n[3].old == 10 && n[3].new == 10)
        #expect(n[4].old == 11 && n[4].new == nil)
        #expect(n[5].old == nil && n[5].new == 11)
        #expect(n[6].old == 12 && n[6].new == 12)
        // an input-built diff has no numbers
        #expect(LineComments.numbers(Diffs.parse("@@ edit 1 @@\n-a\n+b"))[2].new == nil)
    }

    @Test func commentAndMessage() throws {
        let lines = Diffs.parse("@@ -10,2 +10,2 @@\n-old\n+new")
        let n = LineComments.numbers(lines)
        let del = try #require(LineComments.on(path: "src/a.ts", line: lines[1], number: n[1], text: " why? "))
        #expect(LineComments.place(del) == "src/a.ts:10 (removed)" && del.text == "why?")
        let add = try #require(LineComments.on(path: "src/a.ts", line: lines[2], number: n[2], text: "Use a const"))
        #expect(LineComments.place(add) == "src/a.ts:10")
        #expect(LineComments.on(path: "x", line: lines[0], number: n[0], text: "hunk") == nil)
        #expect(LineComments.on(path: "x", line: lines[2], number: n[2], text: "  ") == nil)
        #expect(LineComments.format([add]) == "A comment on the diff:\n\nsrc/a.ts:10\n```diff\n+new\n```\nUse a const")
        #expect(LineComments.format([del, add]).hasPrefix("2 comments on the diff:"))
    }
}
