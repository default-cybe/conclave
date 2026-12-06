import Testing
@testable import ConclaveKit

// Port of packages/android/client SessionModesTest.kt (feat/same-model-picker).
struct SessionModesTests {
    @Test func theModelPickersSameModelSwitchIsOffOnlyForAMemberOnARefusedModel() {
        let why = "Same model for all work needs a model your account may use; Opus 5.5 is not one."
        #expect(SessionModes.sameModelRefusal(member: true, unavailable: "Not allowed for you on this hub.", on: false, name: "Opus 5.5") == why)
        // the owner is never checked; a member on a model they may use, or with it on already (so it can go off), is free
        #expect(SessionModes.sameModelRefusal(member: false, unavailable: "Plan refused", on: false, name: "Opus 5.5") == nil)
        #expect(SessionModes.sameModelRefusal(member: true, unavailable: nil, on: false, name: "Opus 5.5") == nil)
        #expect(SessionModes.sameModelRefusal(member: true, unavailable: "Not allowed", on: true, name: "Opus 5.5") == nil)
    }

    // web ComposerParts.tsx optionsChanges / optionsWords, memoryModeOf / memoryPatch, pickers.tsx modePatch
    @Test func optionsChipWordsAndPatches() {
        var s = Session(id: "s")
        #expect(SessionModes.words(SessionModes.changes(s, security: true, cyber: true)) == "Options")
        s.mode = .plan
        s.ultra = true
        var chat = ChatSettings()
        chat.memory = false
        chat.security = true
        chat.sameModel = true
        s.chat = chat
        let all = SessionModes.changes(s, security: true, cyber: false)
        #expect(all == ["No memory", "Security", "Plan", "Ultra", "Same model"])
        #expect(SessionModes.words(all) == "No memory, Security +3")
        // a chat takes neither Ultra nor permissions, except a Bypass that must show
        s.kind = .chat
        s.permissionMode = .bypass
        #expect(SessionModes.changes(s, security: false, cyber: false) == ["No memory", "Plan", "Bypass", "Same model"])
        #expect(SessionModes.words(["Plan", "Bypass", "Ultra"]) == "Plan, Bypass +1")
        s.kind = nil
        s.mode = .chat
        #expect(SessionModes.showsPermissions(s) && !SessionModes.takesUltra(s))
        s.permissionMode = .default
        #expect(!SessionModes.showsPermissions(s))
        chat.memory = true
        chat.memorySave = false
        #expect(SessionModes.memory(chat) == .use)
        #expect(SessionModes.memoryPatch(.save).json == ["memory": true, "memorySave": true])
        let jury = SessionModes.modePatch(.jury, nil).json
        #expect(jury["mode"] == "jury")
        #expect(jury["modeConfig"]?.object?["jury"] != nil)
        #expect(SessionModes.modePatch(.loop, ["loop": ["maxIterations": 3]]).json["modeConfig"] == ["loop": ["maxIterations": 3]])
    }
}
