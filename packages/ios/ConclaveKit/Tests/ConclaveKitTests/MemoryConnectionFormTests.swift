import Foundation
import Testing
@testable import ConclaveKit

// The web's ConnectionForm.tsx build step, on iOS.
struct MemoryConnectionFormTests {
    @Test func presetDecodeAndFields() throws {
        let json = #"[{"key":"mcp-custom","type":"mcp","label":"Other MCP memory server","description":"d","template":{"type":"mcp","name":"MCP memory","mode":"read","options":{"preset":"custom","server":"","searchTool":"search","searchArgs":{"query":"{{query}}"}}},"fields":["server","searchTool","searchArgs?","writeTool?"],"docs":"x"}]"#
        let p = try JSONDecoder().decode([MemoryConnectionPreset].self, from: Data(json.utf8))[0]
        #expect(MemoryConnectionForm.fields(p).map(\.key) == ["server", "searchTool", "searchArgs", "writeTool"])
        #expect(MemoryConnectionForm.fields(p).map(\.optional) == [false, false, true, true])
        let args = MemoryConnectionForm.text("searchArgs", p.template["options"]?["searchArgs"])
        #expect(args.contains(#""query" : "{{query}}""#))

        // server missing, bad JSON
        var r = MemoryConnectionForm.build(preset: p, name: "", mode: "read", search: true, timeout: "", values: ["searchTool": "search", "searchArgs": "{nope"])
        #expect(r.errors["server"] == "Fill in the MCP server.")
        #expect(r.errors["searchArgs"] != nil)
        #expect(r.input["name"] == nil)

        r = MemoryConnectionForm.build(preset: p, name: " Notes ", mode: "read", search: false, timeout: "5000", values: ["server": "notes", "searchTool": "find", "searchArgs": #"{"q":"{{query}}"}"#])
        #expect(r.errors.isEmpty)
        #expect(r.input["name"]?.string == "Notes")
        #expect(r.input["timeoutMs"]?.number == 5000)
        #expect(r.input["options"]?["preset"]?.string == "custom")
        #expect(r.input["options"]?["searchArgs"]?["q"]?.string == "{{query}}")
        #expect(r.input["options"]?["writeTool"] == nil)
        #expect(MemoryConnectionForm.readOnly(r.input))
    }

    @Test func headersEnvAndTimeout() {
        let p = MemoryConnectionPreset(key: "http", type: "http", label: "Plain HTTP", template: ["options": .object(["url": .string("")])], fields: ["url", "headers?"])
        var r = MemoryConnectionForm.build(preset: p, name: "", mode: "mirror", search: true, timeout: "50", values: ["url": "http://x", "headers": "Authorization: Bearer t\n\nX-Empty:"])
        #expect(r.input["options"]?["headers"]?["Authorization"]?.string == "Bearer t")
        #expect(r.input["options"]?["headers"]?["X-Empty"] == nil)
        #expect(r.errors["timeoutMs"] != nil)
        r = MemoryConnectionForm.build(preset: p, name: "", mode: "mirror", search: true, timeout: "", values: ["url": "http://x", "headers": "no colon here"])
        #expect(r.errors["headers"] == "Line 1 should look like Name: value.")
        #expect(MemoryConnectionForm.info("url", type: "mem0").placeholder == "http://mem0:8888")
        #expect(MemoryConnectionForm.info("myToken").kind == .secret)
        #expect(MemoryConnectionForm.text("env", .object(["A": .string("1")])) == "A=1")
    }
}
