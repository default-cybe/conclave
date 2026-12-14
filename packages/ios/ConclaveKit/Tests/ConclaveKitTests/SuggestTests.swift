import Foundation
import Testing
@testable import ConclaveKit

// The web's Suggested.tsx / suggest.ts words and core roleDevice, plus the templates' create body.
struct SuggestTests {
    @Test func suggestionWordsAndDevices() throws {
        let json = #"{"suggestions":[{"id":"disk-health","name":"Disk health","description":"Sundays 04:10 on the Proxmox host: reads SMART data.","schedule":"10 4 * * 0","agent":"homelab","category":"homelab","deviceRole":"proxmox","recommended":true,"missing":[{"kind":"mcp","id":"bm","label":"Basic Memory MCP server (0.24 or newer)"},{"kind":"secret","id":"t","label":"x","optional":true}],"waitingOn":[],"allow":["Bash(smartctl -a *)"]}],"agents":{"homelab":{"exists":false}},"hubRepos":false}"#
        let list = try Wire.decoder().decode(RoutineSuggestions.self, from: Data(json.utf8))
        let s = try #require(list.suggestions.first)
        #expect(list.agents["homelab"] == false)
        #expect(Suggest.when(s.schedule) == "Sundays at 04:10")
        #expect(Suggest.when("@once 2099-01-01T00:00") == "When its webhook is called")
        #expect(Suggest.when("@every 6h") == "Every 6 hours")
        #expect(Suggest.what(s.description) == "Reads SMART data.")
        #expect(Suggest.missing(s) == "Needs Basic Memory.")
        #expect(Suggest.grouped(list.suggestions).map(\.title) == ["Homelab"])

        let devices = [Device(id: "local", name: "conclave", online: true), Device(id: "d1", name: "arch-desktop", online: true),
                       Device(id: "d2", name: "pve", online: false), Device(id: "d3", name: "macbook", online: true)]
        #expect(Suggest.roleDevice("proxmox", devices)?.id == "d2")
        #expect(Suggest.roleDevice("workstation", devices)?.id == "d1")
        #expect(Suggest.roleDevice("laptop", [devices[0], devices[1]]) == nil)
        #expect(Suggest.meta(s, devices, hubRepos: false) == "Sundays at 04:10, homelab, on pve")

        var each = RoutineSuggestion(id: "h", name: "Harvest", deviceRole: "each")
        each.eachOf = ["workstation", "laptop"]
        #expect(Suggest.defaults(each, devices, hubRepos: false) == ["d1", "d3"])
        #expect(Suggest.whereWords(each, devices, hubRepos: false) == "on arch-desktop and macbook")
        var repo = RoutineSuggestion(id: "l", name: "Librarian", deviceRole: "hub")
        repo.hubNeedsRepos = true
        #expect(Suggest.defaults(repo, devices, hubRepos: false) == ["d1"])

        var ask = s
        ask.askCwd = "your notes folder"
        #expect(Suggest.blockers(ask, devices: [], cwd: " ", scheduleBad: false) == "Needs a device and a folder.")
        #expect(Suggest.blockers(s, devices: ["d2"], cwd: "", scheduleBad: false) == nil)
        let input = Suggest.addInput(s, devices: ["d2"], cwd: "/x", enabled: true, schedule: "10 4 * * 0", prompt: s.prompt, notify: "always", allow: [], timezone: "UTC")
        #expect(input.cwd == nil && input.overrides.schedule == nil && input.overrides.allow == [])
    }

    @Test func templateBodyKeepsItsFields() throws {
        let json = #"[{"id":"morning-brief","template":"morning-brief","name":"Morning brief","description":"Weekdays 07:30: a plan.","schedule":"30 7 * * 1-5","notify":"always","allow":["DayPlan"],"prompt":"Plan my day."}]"#
        let t = try #require(try Wire.decoder().decode([RoutineTemplate].self, from: Data(json.utf8)).first)
        #expect(t.name == "Morning brief" && t.schedule == "30 7 * * 1-5")
        let body = t.input(["schedule": "0 8 * * 1-5", "device": "d1"])
        #expect(body["id"] == nil && body["description"] == nil)
        #expect(body["template"]?.string == "morning-brief" && body["notify"]?.string == "always")
        #expect(body["schedule"]?.string == "0 8 * * 1-5" && body["device"]?.string == "d1")
    }
}
