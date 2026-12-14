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
}
