import Foundation
import Testing
@testable import ConclaveKit

// Port of web features/watches/words.ts and chat/ToolImages.tsx pictureRows cases.
struct WatchCardsTests {
    @Test func watchCardFromMetaAndItsWords() throws {
        let item: JSONValue = ["id": "a", "title": "Canyon Endurace", "price": 1450, "location": "Oakland", "fields": ["size": "56 cm"], "image": "https://x/1.jpg"]
        let r = ToolResultBlock(toolUseId: "w", meta: ["watch": ["kind": "items", "currency": "USD", "offer": true, "items": [item]]])
        let c = try #require(WatchCards.card(r))
        #expect(c.offer && c.items[0].photo)
        #expect(WatchCards.line("WatchReport", [:], c) == "Found 1 item")
        #expect(WatchCards.price(1450, text: nil, currency: "USD") == "$1,450")
        #expect(WatchCards.price(6500, text: nil, currency: "SEK") == "6,500 SEK")
        #expect(WatchCards.price(nil, text: "Ask", currency: "USD") == "Ask")
        #expect(WatchCards.facts(c.items[0]) == "Oakland, 56 cm")
        #expect(!WatchCards.made(["w": r]))
        // an empty list and an error draw nothing
        #expect(WatchCards.card(ToolResultBlock(meta: ["watch": ["kind": "items", "items": []]])) == nil)
        #expect(WatchCards.card(ToolResultBlock(isError: true, meta: r.meta)) == nil)

        let made = ToolResultBlock(toolUseId: "m", meta: ["watch": ["kind": "created", "routineId": "rt1", "name": "Road bikes", "schedule": "0 8 * * *", "count": 12]])
        let m = try #require(WatchCards.card(made))
        #expect(WatchCards.line("WatchCreate", [:], m) == "Made a watch: Road bikes")
        #expect(WatchCards.created(m) == "Watching every day at 08:00, starting from 12 items. You hear from it only when something changes.")
        #expect(WatchCards.made(["w": r, "m": made]))
        #expect(Schedules.words("@every 2h") == "every 2 hours")
        #expect(Schedules.words("30 9 * * 1-5") == "on weekdays at 09:30")
    }

    @Test func toolPictureRowShowsEachFileOnce() {
        let png: JSONValue = ["type": "image", "mediaType": "image/png", "data": "AAAA"]
        let read = ToolUseBlock(id: "r1", name: "Read", input: ["file_path": "/w/out/chart.png"])
        let shot = ToolUseBlock(id: "b1", name: "browser_screenshot")
        let share = ToolUseBlock(id: "s1", name: "ShareFile", input: ["path": "out/chart.png"])
        let results: [String: ToolResultBlock] = [
            "r1": ToolResultBlock(toolUseId: "r1", content: [png]),
            "b1": ToolResultBlock(toolUseId: "b1", content: [png]),
            "s1": ToolResultBlock(toolUseId: "s1", meta: ["file": ["toolUseId": "s1", "name": "chart.png", "mediaType": "image/png", "title": "Sales by month"]]),
        ]
        let row = ToolPictures.row([read, shot, share], results: results, tools: true) { "f:" + $0 }
        // the Read's picture is the shared file: one thumbnail with its caption, at the Read's place
        #expect(row.count == 2)
        #expect(row[0].media.url == "f:s1" && row[0].caption == "Sales by month" && row[0].shared == "s1")
        #expect(row[1].media.data == "AAAA")
        // tool pictures off: the shared picture still shows
        let off = ToolPictures.row([read, shot, share], results: results, tools: false) { "f:" + $0 }
        #expect(off.map(\.media.url) == ["f:s1"])
    }

    // the hub's meta.file as ShareFile writes it: no toolUseId (core files/share.ts SharedFileMeta)
    @Test func everySharedFileButAPictureIsACard() {
        func share(_ id: String, _ name: String, _ type: String, poster: Bool = false) -> (ToolUseBlock, ToolResultBlock) {
            var f: JSONObject = ["path": .string("/w/out/" + name), "device": "local", "name": .string(name), "mediaType": .string(type), "size": 1000]
            if poster { f["poster"] = "/w/out/poster.png" }
            return (ToolUseBlock(id: id, name: "ShareFile", input: ["path": .string("out/" + name)]), ToolResultBlock(toolUseId: id, meta: ["file": .object(f)]))
        }
        let calls = [share("v1", "reel.mp4", "video/mp4", poster: true), share("v2", "clip.mp4", "video/mp4"),
                     share("p1", "plan.pdf", "application/pdf"), share("i1", "sheet.png", "image/png"), share("z1", "photos.zip", "application/zip")]
        let read = ToolUseBlock(id: "r1", name: "Read", input: ["file_path": "/w/out/contact-sheet.png"])
        var results = Dictionary(uniqueKeysWithValues: calls.map { ($0.0.id, $0.1) })
        results["r1"] = ToolResultBlock(toolUseId: "r1", content: [["type": "image", "mediaType": "image/png", "data": "AAAA"]])
        let uses = [read] + calls.map { $0.0 }
        // a video with or without a poster, a PDF and an archive are cards; the picture is a thumbnail only
        #expect(ToolPictures.cards(uses, results: results) == ["v1", "v2", "p1", "z1"])
        #expect(ToolPictures.row(uses, results: results, tools: true) { "f:" + $0 }.compactMap(\.shared) == ["i1"])
        // a failed share and a share with no result yet draw nothing
        results["v2"] = ToolResultBlock(toolUseId: "v2", isError: true, meta: results["v2"]?.meta)
        results["p1"] = nil
        #expect(ToolPictures.cards(uses, results: results) == ["v1", "z1"])
    }
}
