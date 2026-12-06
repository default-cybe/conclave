import Foundation
import Testing
@testable import ConclaveKit

// web hooks/recipe-words.ts, RecipeSheet config, discover/hub-setup.ts
struct HookRecipeTests {
    private static let row = #"{"id":"git-work-saver","title":"Git work saver","summary":"s","category":"safety","recommended":true,"handlers":[{"event":"PreToolUse","matcher":"Bash","type":"command","command":"{script}","timeout":10,"runOn":"device"}],"needs":["bash","jq"],"env":[{"name":"MAX","default":"5","description":"d"}],"targets":["conclave","claude-code","codex"],"budget":"b","safety":"x","testCount":3,"installed":[{"scope":"codex","device":"d1","env":{},"installedAt":1}],"ready":{"ok":false,"missing":["jq"]}}"#

    @Test func recipeWordsAndConfig() throws {
        let r = try JSONDecoder().decode(HookRecipe.self, from: Data(Self.row.utf8))
        #expect(RecipeWords.meta(r) { $0 == "d1" ? "studio" : $0 } == "PreToolUse Bash, safety, recommended, 3 tests, added to Codex on studio")
        #expect(RecipeWords.installed(RecipeInstall(scope: "project", cwd: "/home/kai/code/x")) == "project ~/code/x")
        #expect(RecipeWords.shown([r], goal: "security").isEmpty)
        #expect(RecipeWords.shown([r], goal: "safety").count == 1)
        #expect(RecipeWords.envOK("a b/c") && !RecipeWords.envOK("$(rm)"))
        let cfg = RecipeWords.config(r, changed: ["MAX": "it's"], where: "user", cli: "codex", scriptPath: "/s.sh")
        #expect(cfg.contains(#""command" : "MAX='it'\\''s' /s.sh""#))
        #expect(cfg.contains(#""recipe" : "git-work-saver""#))
        #expect(cfg.contains(#""matcher" : "Bash""#))
        let codex = RecipeWords.config(r, changed: [:], where: "cli", cli: "codex", scriptPath: "/s.sh")
        #expect(!codex.contains("recipe"))
        #expect(RecipeWords.starterLine(ok: 8, of: 8, failed: 0, notes: []) == "Added 8 recipes. Every test passed.")
        #expect(RecipeWords.result("context") == "added context")
    }

    @Test func hubSetupFixes() throws {
        let offer = try JSONDecoder().decode(HubSetupOffer.self, from: Data(#"{"target":{"step":1,"variant":0},"user":"conclave","home":"/home/conclave","commands":[{"say":"Install uv","run":"curl -LsSf https://astral.sh/uv/install.sh -o i.sh"},{"say":"Add it","run":"uv tool install x"}],"byHand":[],"checks":["uvx"]}"#.utf8))
        #expect(HubFix.step(run: "uvx x", on: "hub", offer: offer, hub: "hub")?.isRun == true)
        #expect(HubFix.step(run: "uvx x", on: "device", offer: offer, hub: "hub", device: "studio") == .manual(line: "This runs on studio, not on hub. Run it there.", command: nil))
        var done = offer
        done.done = true
        #expect(HubFix.step(run: "x", on: "hub", offer: done, hub: "hub") == .done("Done: uvx is on hub."))
        let req = HubFix.request(offer)
        #expect(req["step"] == .number(1) && req["commands"]?.array?.count == 2)
        #expect(HubFix.confirm(offer, hub: "hub").hasPrefix("These 2 run on hub as conclave, in /home/conclave, one after another"))
        let refused = try JSONDecoder().decode(HubSetupOffer.self, from: Data(#"{"commands":[],"byHand":[{"bin":"jq","why":"needs root","run":"apt install jq","root":true}],"refusal":"nothing","why":"Needs root."}"#.utf8))
        #expect(HubFix.card(installed: false, missingOnHub: true, offer: refused) == .manual(line: "Needs root.", command: "apt install jq"))
        #expect(HubFix.card(installed: true, missingOnHub: true, offer: offer) == nil)
        let failed = try JSONDecoder().decode(CatalogSetupResult.self, from: Data(#"{"ok":false,"exitCode":2,"ran":["a","uv tool install x"],"user":"c","tail":"","durationMs":1}"#.utf8))
        #expect(HubFix.result(failed, hub: "hub").text == "Failed at uv tool install with exit code 2.")
        let still = try JSONDecoder().decode(CatalogSetupResult.self, from: Data(#"{"ok":true,"exitCode":0,"ran":["a"],"ready":{"ok":false,"missing":[{"bin":"uvx","where":"hub"}]}}"#.utf8))
        let w = HubFix.result(still, hub: "hub")
        #expect(!w.ok && w.text == "It ran, but uvx is still missing on hub.")
        let p = try JSONDecoder().decode(DiscoverPreview.self, from: Data(#"{"planId":"p","steps":[{"say":"s","run":"uvx x","on":"hub"}],"item":{"ready":{"ok":false,"missing":[{"bin":"uvx","where":"hub"}],"hubSetup":{"commands":[{"say":"a","run":"b"}],"byHand":[]}}}}"#.utf8))
        #expect(p.hubFix?.isRun == true && p.steps.count == 1)
    }
}
