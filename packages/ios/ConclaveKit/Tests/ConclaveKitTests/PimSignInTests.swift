import Foundation
import Testing
@testable import ConclaveKit

// web settings/calmailWords.ts googleChoice, pastedCallback, hubOrigin
struct PimSignInTests {
    private func google(_ json: String) throws -> PimSettings.Google {
        try JSONDecoder().decode(PimSettings.Google.self, from: Data(json.utf8))
    }

    @Test func googleChoiceOrder() throws {
        let web = try google(#"{"builtin":{"desktop":true,"web":true},"hub":{"webClientId":"w","webSecret":true,"desktopSecret":false},"redirect":{"web":"https://hub.example/cb","loopback":"http://127.0.0.1:7777/cb"},"relay":"https://conclave.dev/r","how":"","ready":true}"#)
        #expect(GoogleSignIn.choice(web) == .client("web", paste: false))
        let relay = try google(#"{"builtin":{"desktop":true},"hub":{"webSecret":false},"relay":"https://conclave.dev/r"}"#)
        #expect(GoogleSignIn.choice(relay) == .client("relay", paste: false))
        let desk = try google(#"{"builtin":{"desktop":true},"hub":{}}"#)
        #expect(GoogleSignIn.choice(desk) == .client("desktop", paste: true))
        if case .missing = try GoogleSignIn.choice(google("{}")) {} else { Issue.record("an empty status has no client") }
        #expect(GoogleSignIn.waitWords(.client("desktop", paste: true)).contains("paste"))
    }

    @Test func mcpOAuthLine() throws {
        let list = try JSONDecoder().decode([McpServer].self, from: Data(#"[{"name":"linear","status":"failed","auth":"needs-auth"},{"name":"gh","status":"connected","tools":3,"auth":"connected"}]"#.utf8))
        #expect(ExtensionWords.mcpLine(list[0]) == "Not connected")
        #expect(ExtensionWords.mcpLine(list[1]) == "Connected, 3 tools, signed in with OAuth")
    }

    @Test func pastedAddressAndOrigin() {
        let cb = GoogleSignIn.pasted(" http://127.0.0.1:7777/api/pim/oauth/google/callback?state=abc&code=4%2F0x&scope=x#frag ")
        #expect(cb == GoogleCallback(state: "abc", code: "4/0x", error: nil))
        #expect(GoogleSignIn.pasted("http://127.0.0.1/cb?state=abc&error=access_denied")?.error == "access_denied")
        #expect(GoogleSignIn.pasted("http://127.0.0.1/cb?state=abc") == nil)
        #expect(GoogleSignIn.pasted("no query here") == nil)
        #expect(GoogleSignIn.origin("https://hub.example:8443/api") == "https://hub.example:8443")
        #expect(GoogleSignIn.origin("http://10.0.0.2:7777") == "http://10.0.0.2:7777")
        #expect(GoogleSignIn.origin("capacitor://localhost") == nil)
    }
}
