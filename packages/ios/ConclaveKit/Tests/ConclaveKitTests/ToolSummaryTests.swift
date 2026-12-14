import Testing
@testable import ConclaveKit

// Port of LogicTest.kt's tool summary case.
struct ToolSummaryTests {
    @Test func oneLinePerCall() {
        #expect(ToolSummary.of("Bash", ["command": "npm test\nmore"]) == "Run: npm test")
        #expect(ToolSummary.of("Edit", ["file_path": "/a/b.kt"]) == "Edit /a/b.kt")
        #expect(ToolSummary.of("mcp__x", ["q": "hello"]) == "mcp__x: hello")
        #expect(ToolSummary.of("Thing", [:]) == "Thing")
        #expect(ToolSummary.of("Delegate", ["to": "assistant", "prompt": "plan"]) == "Assistant: plan")
    }

    // Android PathsTest / web format.ts pathIn
    @Test func filesReadRelativeToTheSessionFolder() {
        #expect(ToolSummary.of("Read", ["file_path": "/home/sam/app/src/a.ts"], cwd: "~/app") == "Read src/a.ts")
        #expect(ToolSummary.of("Edit", ["file_path": "/home/sam/app/src/a.ts"], cwd: "/home/sam/app/") == "Edit src/a.ts")
        #expect(ToolSummary.pathIn("/home/sam/other/x/y/notes.md", cwd: "/home/sam/app") == "…/x/y/notes.md")
        #expect(ToolSummary.pathIn("/home/sam/app2/a.ts", cwd: "/home/sam/app") == "~/app2/a.ts")
        #expect(ToolSummary.pathIn(#"C:\Users\Sam\App\src\a.ts"#, cwd: "C:/Users/sam/app") == "src/a.ts")
        #expect(ToolSummary.pathIn("/home/sam/a.ts", cwd: "~") == "~/a.ts")
    }
}
