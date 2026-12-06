import Foundation
import Testing
@testable import ConclaveKit

// web features/devices/words.ts, lib/updates.ts deviceUpdateView, Folders.tsx path pairs.
struct DeviceDetailTests {
    @Test func agentsToolsAndUpdate() {
        var d = Device(id: "d1", name: "box", online: true, info: MachineInfo(platform: "linux", clis: ["claude": "2.1", "git": "2.47", "codex": "0.6"]))
        #expect(DeviceDetailWords.harnesses(d).map(\.name) == ["Claude Code", "Codex"])
        #expect(DeviceDetailWords.missing(d) == "Not installed: OpenCode and Gemini CLI.")
        #expect(DeviceDetailWords.otherTools(d).map(\.0) == ["git"])
        d.info?.clis = [:]
        #expect(DeviceDetailWords.missing(d) == "No coding agents found. Install Claude Code, Codex, OpenCode or Gemini CLI on box to run sessions with it.")
        let u = DeviceUpdate(deviceId: "d1", target: "0.4.116", behind: true)
        #expect(DeviceDetailWords.update(u, online: true).action)
        #expect(DeviceDetailWords.update(u, online: false).words == "Older than the hub. Update it when it is online.")
        #expect(DeviceDetailWords.update(DeviceUpdate(deviceId: "d1", target: "x", mode: "app", behind: true), online: true).tone == "dim")
        #expect(DeviceDetailWords.update(DeviceUpdate(deviceId: "d1", target: "x", state: "updating"), online: true).words == "Updating to x.")
    }

    @Test func folderPairs() throws {
        let f = try JSONDecoder().decode(DeviceFolders.self, from: Data(#"{"locations":[],"prefixes":[{"id":"p","fromDevice":"local","fromPrefix":"/home/k","toDevice":"d1","toPrefix":"/Users/k","confirmations":1}],"suggestions":[],"syncthing":{"line":"none"}}"#.utf8))
        #expect(DeviceDetailWords.pair(f.prefixes[0], here: "d1", name: { $0 == "local" ? "hub" : $0 }) == "/home/k on hub is /Users/k here, confirmed once")
        #expect(DeviceDetailWords.pair(f.prefixes[0], here: "local", name: { $0 }) == "/Users/k on d1 is /home/k here, confirmed once")
    }
}
