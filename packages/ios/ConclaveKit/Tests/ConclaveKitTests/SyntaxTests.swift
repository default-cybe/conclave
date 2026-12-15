import Testing
@testable import ConclaveKit

// Diff syntax colours, as Android's Syntax.kt (the web's highlight.js in Code.tsx).
struct SyntaxTests {
    @Test func coloursKeywordsStringsNumbersTypesAndComments() {
        let s = Syntax.spans("let x: Int = \"a\\\"b\" + 42 // hi", path: "src/a.swift")
        #expect(s == [
            .init(0, 3, .keyword),
            .init(7, 10, .type),
            .init(13, 19, .string),
            .init(22, 24, .number),
            .init(25, 30, .comment),
        ])
    }

    @Test func picksCommentsByExtension() {
        #expect(Syntax.spans("x = 1 # note", path: "a.py").last == Syntax.Span(6, 12, .comment))
        #expect(Syntax.spans("-- note", path: "q.sql") == [.init(0, 7, .comment)])
        #expect(Syntax.spans("# not a comment", path: "a.ts").first?.tok != .comment)
        #expect(Syntax.knows("Dockerfile"))
        #expect(!Syntax.knows("README.md"))
        #expect(!Syntax.knows(nil))
        #expect(Syntax.spans("let x = 1", path: "notes.txt").isEmpty)
    }

    @Test func numbersInsideWordsAndOpenStringsStaySafe() {
        #expect(Syntax.spans("v2 = x1", path: "a.go").isEmpty)
        #expect(Syntax.spans("\"open \\", path: "a.js") == [.init(0, 7, .string)])
    }
}
