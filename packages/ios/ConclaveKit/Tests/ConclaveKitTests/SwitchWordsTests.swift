import Foundation
import Testing
@testable import ConclaveKit

// Port of the web's switch.test.ts and Android SwitchWordsTest.
struct SwitchWordsTests {
    @Test func pricesAndLines() throws {
        #expect(SwitchWords.usd(0.004) == "under a cent")
        #expect(SwitchWords.usd(0.145) == "$0.15")
        #expect(SwitchWords.usd(12.3) == "$12.30")
        #expect(SwitchWords.priceLine(SwitchMath(onceUsd: 0.4, paybackReplies: 9)) == "About $0.40 once, pays back after about 9 replies")
        #expect(SwitchWords.priceLine(SwitchMath(onceUsd: 0.4, paybackReplies: 1)) == "About $0.40 once, pays back after about 1 reply")
        #expect(SwitchWords.priceLine(SwitchMath(onceUsd: 0.4, paybackReplies: 0)).hasSuffix("cheaper than staying from the first reply"))
        #expect(SwitchWords.priceLine(SwitchMath(onceUsd: 0.4)).hasSuffix("each reply costs more than staying"))

        let json = #"{"tokens":182000,"full":{"onceUsd":0.91,"paybackReplies":null},"brief":{"onceUsd":0.12,"paybackReplies":2},"askUsd":0.3,"confirm":true,"suggestBrief":true}"#
        let e = try JSONDecoder().decode(SwitchEstimate.self, from: Data(json.utf8))
        #expect(e.confirm && e.brief?.paybackReplies == 2 && e.full.paybackReplies == nil)
        #expect(SwitchWords.sizeLine(e, name: "GPT-5.5").hasPrefix("This chat holds about 182k tokens."))
        #expect(SwitchWords.suggestion(e, briefPicked: false) == "A short handover would save about $0.79 here.")
        #expect(SwitchWords.suggestion(e, briefPicked: true) == nil)
        #expect(SwitchWords.askLine(e, name: "GPT-5.5") == "One answer from GPT-5.5, about $0.30")
    }

    // a failed price check no longer switches with the full history on its own
    @Test func aFailedPriceCheckAsksUnlessCancelledOrAnOlderHub() {
        #expect(SwitchWords.onEstimateError(CancellationError()) == .stop)
        #expect(SwitchWords.onEstimateError(URLError(.cancelled)) == .stop)
        #expect(SwitchWords.onEstimateError(ConclaveAPIError(status: 404, message: "Not found")) == .switchFull)
        #expect(SwitchWords.onEstimateError(URLError(.timedOut)) == .ask)
        #expect(SwitchWords.onEstimateError(ConclaveAPIError(status: 500, message: "HTTP 500")) == .ask)
        #expect(SwitchWords.onEstimateError(DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "bad"))) == .ask)
    }

    // a reply with no Boolean confirm is not "no need to ask": it fails to decode, so the sheet asks
    @Test func anEstimateWithoutConfirmAsks() {
        for json in [#"{}"#, #"{"tokens":182000,"confirm":null}"#] {
            do {
                _ = try JSONDecoder().decode(SwitchEstimate.self, from: Data(json.utf8))
                Issue.record("decoded \(json)")
            } catch {
                #expect(SwitchWords.onEstimateError(error) == .ask)
            }
        }
        #expect((try? JSONDecoder().decode(SwitchEstimate.self, from: Data(#"{"confirm":false}"#.utf8)))?.confirm == false)
    }
}
