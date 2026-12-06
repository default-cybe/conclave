import Foundation
import Testing
@testable import ConclaveKit

// Renaming and removing a device (server routes.ts PATCH and DELETE /api/devices/:id), and the
// account list's pure rules (Logic/Accounts.swift). Android has no account switching to port.

struct DevicesAccountsTests {
    // core accounts/prefix.ts prefixProblem and web lib/accounts.ts starterLine
    @Test func shortNamesAndTheStarterLine() {
        #expect(AccountWords.prefixProblem("", taken: ["kai"]) == nil)
        #expect(AccountWords.prefixProblem("neu", taken: ["kai"]) == nil)
        #expect(AccountWords.prefixProblem("Neu Work", taken: []) == "Use 1 to 24 lowercase letters, digits and dashes.")
        #expect(AccountWords.prefixProblem("kai", taken: ["KAI"]) == "Another plan already has the short name kai.")
        #expect(AccountWords.starterLine(AccountStarter(enabled: false, state: "scheduled"), now: 0).0.isEmpty)
        #expect(AccountWords.starterLine(AccountStarter(enabled: true, state: "checking"), now: 0).1 == .live)
        var s = AccountStarter(enabled: true, state: "waiting")
        s.reason = "No usage read yet"
        #expect(AccountWords.starterLine(s, now: 0).0 == "Waiting for the first usage read.")
        // the starter row: signed in plans and key-paid plans (Z.ai), never a plain key
        var key = PlanAccount(id: "api:anthropic", kind: "api")
        #expect(!key.hasWindow)
        key.subscription = "zai-coding"
        #expect(key.hasWindow)
        #expect(PlanAccount(id: "sub:a", kind: "subscription").hasWindow)
    }

    // web settings/refusal.tsx vendorOfRef and lib/accounts.ts refusalMarkedLine
    @Test func refusalVendorsAndTheMarkedLine() {
        #expect(RefusalWords.vendor("cliproxy/claude-opus-5-5") == "anthropic")
        #expect(RefusalWords.vendor("openai/gpt-5.5") == "openai")
        #expect(RefusalWords.vendor("google/gemini-3-pro") == "gemini")
        #expect(RefusalWords.vendor("zai/glm-5") == "zai")
        #expect(RefusalWords.route("cliproxy/claude-opus-5-5", []).0 == "Your order")
        #expect(RefusalWords.markedLine(AccountsStatus()).hasPrefix("No plan or key is marked yet."))
        var a = PlanAccount(id: "sub:a", label: "personal", vendor: "anthropic", vendorName: "Claude", kind: "subscription")
        a.refusal = true
        a.prefix = "kai"
        var b = PlanAccount(id: "api:zai", label: "Z.ai", vendor: "zai", vendorName: "GLM")
        b.refusal = true
        #expect(RefusalWords.markedLine(AccountsStatus(accounts: [a, b])) == "Tried first: kai on Claude; Z.ai on GLM.")
    }

    // Android logic/Locations.kt bannerActions and hiddenKey
    @Test func theLocationBannersActions() {
        var l = SessionLocation(sessionId: "s1", device: "d3", state: "offline", cwd: "/root/scripts")
        #expect(Locations.actions(l, otherComputers: 0) == [.wait])
        #expect(Locations.actions(l, otherComputers: 2) == [.runOnOther, .wait])
        l.suggestion = .init(device: "d1", deviceName: "MacBook")
        #expect(Locations.actions(l, otherComputers: 2) == [.runOnSuggestion, .wait])
        #expect(Locations.label(.runOnSuggestion, l) == "Run on MacBook")
        l.state = "missing"
        l.cloneUrl = "https://github.com/x/y"
        #expect(Locations.actions(l, otherComputers: 0) == [.chooseFolder, .runOnSuggestion, .continueWithoutFiles, .cloneHere])
        l.exists = true
        #expect(Locations.actions(l, otherComputers: 0) == [.chooseFolder, .runOnSuggestion, .lookAgain, .hide, .cloneHere])
        #expect(Locations.line(l) == "The folder /root/scripts is not on d3.")
        #expect(Locations.shows(l, sessionId: "s1", hidden: []))
        #expect(!Locations.shows(l, sessionId: "s1", hidden: [Locations.hiddenKey(l)]))
        #expect(Locations.cloneInto("/home/kai/code/", l) == "/home/kai/code/scripts")
    }

    // web FolderChooser: a move that found no folder opens Choose folder with its candidates; offline does not
    @Test func aMoveWithNoFolderOpensChooseFolder() throws {
        let json = #"{"resolved":false,"reason":"not-found","line":"No folder.","candidates":[{"device":"d3","path":"/srv/scripts","level":"strong","via":"search","line":"Same history"}],"cloneUrl":"https://x/y.git","browseFrom":"/srv"}"#
        let r = try JSONDecoder().decode(MoveResult.self, from: Data(json.utf8))
        let c = try #require(FolderChoice.after(r, sessionId: "s3", device: "d3", deviceName: "NAS", cwd: "/root/scripts"))
        #expect(c.candidates.map(\.path) == ["/srv/scripts"])
        #expect(c.browseFrom == "/srv" && c.cloneUrl == "https://x/y.git" && c.line == "No folder.")
        #expect(c.folderName == "scripts")
        #expect(FolderChoice.levelWord("mismatch") == "different history")
        let off = try JSONDecoder().decode(MoveResult.self, from: Data(#"{"resolved":false,"reason":"offline","line":"NAS is offline."}"#.utf8))
        #expect(FolderChoice.after(off, sessionId: "s3", device: "d3", deviceName: "NAS") == nil)
        #expect(off.candidates.isEmpty)
    }

    @Test func renameSendsTheNameAndReadsTheDevice() async throws {
        let hub = MockHub()
        hub.enqueue(#"{"id":"mac-1","name":"Studio","online":true,"roots":[],"createdAt":1}"#)
        let d = try await hub.client().updateDevice("mac-1", name: "Studio")
        #expect(d.id == "mac-1")
        #expect(d.name == "Studio")
        let req = try #require(hub.take())
        #expect(req.method == "PATCH")
        #expect(req.path == "/api/devices/mac-1")
        #expect(req.json == ["name": "Studio"])
        #expect(req.headers["Authorization"] == "Bearer secret-token")
    }

    @Test func removeDeletesTheDevice() async throws {
        let hub = MockHub()
        hub.enqueue(#"{"ok":true}"#)
        try await hub.client().deleteDevice("mac-1")
        let req = try #require(hub.take())
        #expect(req.method == "DELETE")
        #expect(req.path == "/api/devices/mac-1")
    }

    @Test func aRefusedRemoveThrowsTheHubsWords() async throws {
        let hub = MockHub()
        hub.enqueue(#"{"error":"the hub device cannot be removed"}"#, status: 400)
        await #expect(throws: ConclaveAPIError.self) { try await hub.client().deleteDevice("local") }
    }

    @Test func removingPicksTheNextAccount() {
        // the one in use goes: the next takes its place, or the one before when it was last
        #expect(Accounts.activeAfterRemoving(1, active: 1, count: 3) == 1)
        #expect(Accounts.activeAfterRemoving(2, active: 2, count: 3) == 1)
        #expect(Accounts.activeAfterRemoving(0, active: 0, count: 2) == 0)
        // another goes: the one in use stays, its index moves when it was after
        #expect(Accounts.activeAfterRemoving(0, active: 2, count: 3) == 1)
        #expect(Accounts.activeAfterRemoving(2, active: 0, count: 3) == 0)
        // the last one: none left, Connect shows
        #expect(Accounts.activeAfterRemoving(0, active: 0, count: 1) == nil)
    }

    @Test func theSamePersonOnTheSameHubIsOneAccount() {
        let owner = SignInKey(addresses: ["https://hub.example.com", "http://192.168.1.2:7777"], publicKey: "k1", account: "owner", token: "t1")
        // paired again: a new token and another address order, same key and person
        #expect(Accounts.same(owner, SignInKey(addresses: ["http://192.168.1.2:7777"], publicKey: "k1", account: "owner", token: "t2")))
        // another person on the same hub
        #expect(!Accounts.same(owner, SignInKey(addresses: owner.addresses, publicKey: "k1", account: "sam", token: "t3")))
        // another hub with the same address (a reinstall): the key decides
        #expect(!Accounts.same(owner, SignInKey(addresses: owner.addresses, publicKey: "k2", account: "owner", token: "t4")))
        // no key on one side: a shared address is the same hub
        #expect(Accounts.same(owner, SignInKey(addresses: ["https://hub.example.com"], publicKey: nil, account: "owner", token: "t5")))
        // a pairing from before accounts: only the same token is the same sign in
        let old = SignInKey(addresses: ["https://hub.example.com"], publicKey: nil, account: nil, token: "t1")
        #expect(Accounts.same(old, owner))
        #expect(!Accounts.same(old, SignInKey(addresses: ["https://hub.example.com"], publicKey: nil, account: "owner", token: "t9")))
    }

    // web lib/accounts.ts sharedModels, the per model orders and the key's budget line
    @Test func perModelOrdersAndBudgets() throws {
        let json = #"{"management":true,"accounts":[{"id":"p1","kind":"subscription","vendor":"anthropic","models":[{"id":"claude-opus-5-5","name":"Claude Opus 5.5","vendor":"anthropic"},{"id":"kiro/claude-sonnet-5.1-high","name":"Claude Sonnet 5.1 (High)","vendor":"anthropic"},{"id":"odd","name":"Odd"}]},{"id":"k1","kind":"api","vendor":"anthropic","budget":{"usd":100,"period":"week","spentUsd":12.4}}],"routes":[{"vendor":"anthropic","order":["p1","k1"]},{"vendor":"anthropic","match":"claude-opus-5-5","order":["p1","gone"]}]}"#
        let s = try JSONDecoder().decode(AccountsStatus.self, from: Data(json.utf8))
        let orders = AccountWords.modelOrders(s)
        #expect(orders.count == 1 && orders[0].0.match == "claude-opus-5-5" && orders[0].1.map(\.id) == ["p1"])
        // the taken model and the one the hub cannot place drop out; the variant names its base
        #expect(AccountWords.sharedModels(s).map(\.id) == ["claude-sonnet-5-1"])
        #expect(AccountWords.sharedModels(s).map(\.name) == ["Claude Sonnet 5.1"])
        #expect(AccountWords.budgetLine(s.accounts[1].budget) == "Budget $100 a week, $12.40 spent")
        #expect(AccountWords.budgetLine(nil) == "No budget")
    }
}
