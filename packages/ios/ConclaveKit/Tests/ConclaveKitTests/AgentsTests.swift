import Foundation
import Testing
@testable import ConclaveKit

// Port of packages/android/client ComposerTest.kt aCustomAgentIsPickedUnderPlusOnly, plus the
// Agents page's groups (AgentsScreen.kt) and GET /api/agents decoding.
struct AgentsTests {
    let agents = [
        AgentDef("coder", model: "anthropic/claude-opus-5-5", source: "builtin"),
        AgentDef("assistant", model: "anthropic/claude-sonnet-5-5", source: "builtin"),
        AgentDef("chat", source: "builtin"),
        AgentDef("explore", source: "builtin", subagent: true, primary: false),
        AgentDef("researcher", model: "openai/gpt-5.5"),
    ]

    @Test func aCustomAgentIsPickedUnderPlusOnly() {
        #expect(AgentPicks.customAgents(agents).map(\.name) == ["researcher"])
        #expect(AgentPicks.customAgents(agents, picked: "explore").map(\.name) == ["explore", "researcher"])
    }

    @Test func theNewSessionSheetOffersTheModesAgentFirstThenCustomOnes() {
        #expect(AgentPicks.startChoices(agents, mode: .code).map(\.0) == ["coder", "security", "researcher"])
        #expect(AgentPicks.startChoices(agents, mode: .security).map(\.1) == ["Security", "Coder", "researcher"])
    }

    @Test func theAgentsPageSplitsAgentsFromSubagentsOnce() {
        let (primary, sub) = AgentPicks.sections(agents + [AgentDef("researcher")])
        #expect(primary.map(\.name) == ["coder", "assistant", "chat", "researcher"])
        #expect(sub.map(\.name) == ["explore"])
        #expect(AgentPicks.switchable(agents).map(\.name) == ["coder", "assistant", "researcher"])
    }

    @Test func agentsDecodeWithDefaults() throws {
        let json = #"[{"name":"coder","description":"Writes code","model":"anthropic/claude-opus-5-5","source":"builtin","mode":"agent","tools":["Bash"]},{"name":"x"}]"#
        let list = try JSONDecoder().decode([AgentDef].self, from: Data(json.utf8))
        #expect(list[0].description == "Writes code")
        #expect(list[0].tools == ["Bash"])
        #expect(list[1].source == "user")
        #expect(list[1].prompt.isEmpty)
    }

    // web AgentEditor.tsx: NAME_RE, isReadOnly, the tool toggle, and the PUT body clearing with null
    @Test func theEditorChecksNamesAndKnowsReadOnlyAgents() {
        #expect(AgentEdit.nameError("", taken: []) == "Give it a name.")
        #expect(AgentEdit.nameError("Home Lab", taken: []) == "Use lowercase letters, numbers and dashes.")
        #expect(AgentEdit.nameError("-lab", taken: []) == "Use lowercase letters, numbers and dashes.")
        #expect(AgentEdit.nameError("researcher", taken: ["researcher"]) == "There is already an agent called researcher.")
        #expect(AgentEdit.nameError("homelab-2", taken: ["researcher"]) == nil)
        #expect(AgentEdit.readOnly(AgentDef("coder", source: "builtin")))
        #expect(AgentEdit.readOnly(AgentDef("x", source: "codex")) && AgentEdit.otherCli(AgentDef("x", source: "codex")))
        #expect(!AgentEdit.readOnly(AgentDef("researcher")))
    }

    @Test func untickingATool_startsFromAllAndTickingAllBackIsNil() {
        let all = ["Bash", "Read", "Edit"]
        #expect(AgentEdit.toggle("Bash", in: nil, all: all) == ["Read", "Edit"])
        #expect(AgentEdit.toggle("Bash", in: ["Read", "Edit"], all: all) == nil)
        #expect(AgentEdit.toggle("Read", in: [], all: all) == ["Read"])
    }

    // web AgentEditor.tsx PromptPreview
    @Test func thePromptPreviewAddsProfileNotesAndSkills() throws {
        var d = AgentDef("homelab")
        d.prompt = "  You run the lab.\n"
        d.skills = ["pbs-restore"]
        var low = MemoryEntry(id: "m1", kind: .profile, content: "Uses pnpm")
        low.importance = 0.2
        var high = MemoryEntry(id: "m2", kind: .profile, content: "Wants short answers")
        high.importance = 0.9
        let other = MemoryEntry(id: "m3", scope: .agent, scopeKey: "coder", kind: .profile, content: "Not mine")
        let fact = MemoryEntry(id: "m4", kind: .fact, content: "A fact")
        let skills = try JSONDecoder().decode([NamedItem].self, from: Data("""
        [{"name":"pbs-restore","description":"Restore a backup"},{"name":"other","description":"x"}]
        """.utf8))
        let text = AgentEdit.promptPreview(d, notes: [low, high, other, fact], skills: skills)
        #expect(text == "You run the lab.\n\n## About the owner\n- Wants short answers\n- Uses pnpm\n\n## Skills\n- pbs-restore: Restore a backup")
        d.memory = "none"
        d.prompt = ""
        d.skills = nil
        #expect(AgentEdit.promptPreview(d, notes: [high], skills: skills) == "(no system prompt yet)")
    }

    @Test func theSaveBodyClearsWithNull() {
        var d = AgentDef("homelab", description: "Proxmox admin")
        d.prompt = "You run the lab."
        d.tools = nil
        d.disallowedTools = ["Bash(rm:*)"]
        d.primary = false
        let b = AgentEdit.body(d, scope: "user")
        #expect(b["tools"] == .null)
        #expect(b["model"] == .null)
        #expect(b["disallowedTools"] == .array([.string("Bash(rm:*)")]))
        #expect(b["primary"] == .bool(false))
        #expect(b["platformCard"] == .null)
        #expect(b["scope"] == .string("user"))
    }
}
