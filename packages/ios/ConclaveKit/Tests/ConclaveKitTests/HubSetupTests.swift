import Foundation
import Testing
@testable import ConclaveKit

// web settings/browserWords.ts, browserLoginWords.ts importWords, websearch.tsx MemberProxyGroup
struct HubSetupTests {
    @Test func browserStatusDecodesEnginesAndProxy() throws {
        let json = #"{"available":true,"profiles":[{"name":"jobs","engine":"cloak","label":"CloakBrowser","folder":true,"sites":[]}],"engines":[{"engine":"chromium","label":"Chromium","installed":false,"setup":{"user":"conclave","dir":"/b","steps":[{"kind":"run","say":"Download"}],"lines":["x"],"needBytes":1500000000}},{"engine":"cloak","label":"CloakBrowser","installed":true,"version":"146","where":"hub","setup":{"user":"u","dir":"/b","steps":[{"say":"y"}],"lines":["y"],"needBytes":1,"refusal":{"code":"arch"}}}],"proxy":{"provider":"custom","dataimpulse":{"host":"gw.dataimpulse.com","port":823,"login":false,"password":false},"custom":{"url":"socks5://u@h:1080","password":true}}}"#
        let s = try Wire.decoder().decode(BrowserStatus.self, from: Data(json.utf8))
        #expect(s.profiles.first?.engine == "cloak" && s.profiles.first?.folder == true)
        let chromium = try #require(s.engines?.first)
        #expect(chromium.setup.canRun)
        #expect(s.engines?.last?.setup.canRun == false)
        #expect(BrowserSetupWords.status(s.engines![1]) == "Installed, 146, in the hub's browser folder")
        #expect(BrowserSetupWords.confirm(chromium.setup) == "These run on the hub as conclave, in /b, without root. It needs about 1.5 GB free while it runs.")
        #expect(BrowserSetupWords.provider(s.proxy) == "Custom: socks5://u@h:1080, password saved.")
    }

    @Test func libsWordsAndChoices() {
        #expect(BrowserSetupWords.libs(BrowserLibs()) == nil)
        let l = BrowserLibs(missing: ["libnss3.so"], command: "apt-get install -y libnss3", helper: .init(installed: false, install: "conclave system-helper install"))
        #expect(BrowserSetupWords.libs(l) == "The browser needs a system library it cannot find (libnss3.so). Adding them takes root, once. Pick one:")
        #expect(BrowserSetupWords.libsChoices(l).map(\.title) == ["Let the hub do it", "Or install them yourself"])
        #expect(BrowserSetupWords.libsChoices(BrowserLibs(missing: ["a"], docker: true)).isEmpty)
    }

    @Test func cookieAndProxyLines() {
        let r = CookieImportResult(added: 12, expired: 1, sites: [.init(domain: "facebook.com", cookies: 9), .init(domain: "github.com", cookies: 3)])
        #expect(BrowserSetupWords.imported(r, profile: "default") == "Added 12 cookies to default for 2 sites: facebook.com (9), github.com (3). Left out 1 expired.")
        #expect(BrowserSetupWords.memberProxy(MemberProxy(provider: "dataimpulse", country: "US", loginSet: true, passwordSet: false)) == "DataImpulse, US, login missing.")
        #expect(BrowserSetupWords.test(BrowserProxyTest(ok: false, proxy: "Custom", error: "timeout")) == "Custom did not work: timeout.")
    }
}
