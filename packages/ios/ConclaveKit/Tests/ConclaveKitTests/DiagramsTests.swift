import Foundation
import Testing
@testable import ConclaveKit

// Diagrams in chat (web conversation/Diagram.tsx): which closed fences draw, and the image page.
struct DiagramsTests {
    @Test func kindOfFence() {
        #expect(Diagrams.kind(lang: "mermaid", code: "flowchart LR\n A --> B", closed: true) == .mermaid)
        #expect(Diagrams.kind(lang: " Mermaid ", code: "graph TD", closed: true) == .mermaid)
        #expect(Diagrams.kind(lang: "MERMAID title", code: "graph TD", closed: true) == .mermaid)
        #expect(Diagrams.kind(lang: "svg", code: "<svg/>", closed: true) == .svg)
        #expect(Diagrams.kind(lang: "SVG", code: "<svg/>", closed: true) == .svg)
        #expect(Diagrams.kind(lang: "xml", code: "<?xml version=\"1.0\"?>\n<!-- c --><svg viewBox=\"0 0 1 1\"/>", closed: true) == .svg)
        #expect(Diagrams.kind(lang: "xml", code: "<note/>", closed: true) == nil)
        #expect(Diagrams.kind(lang: "html", code: "<p>", closed: true) == nil)
        #expect(Diagrams.kind(lang: nil, code: "graph TD", closed: true) == nil)
        // still streaming: code until the closing fence arrives
        #expect(Diagrams.kind(lang: "mermaid", code: "graph TD", closed: false) == nil)
        #expect(Diagrams.kind(lang: "svg", code: "<svg/>", closed: false) == nil)
    }

    private func lines(_ s: String) -> [Substring] { s.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline) }

    @Test func closedFence() {
        #expect(Diagrams.closed(lines("```mermaid\ngraph TD\n```"), first: 0, last: 2))
        #expect(Diagrams.closed(lines("~~~~svg\n<svg/>\n~~~~~ \n"), first: 0, last: 3))
        #expect(Diagrams.closed(lines("> ```mermaid\n> graph TD\n> ```"), first: 0, last: 2))
        #expect(Diagrams.closed(lines("```mermaid\r\ngraph TD\r\n```"), first: 0, last: 2))
        // open: no closing fence yet, a short one, or the other fence character
        #expect(!Diagrams.closed(lines("```mermaid\ngraph TD\n"), first: 0, last: 2))
        #expect(!Diagrams.closed(lines("````mermaid\ngraph TD\n```"), first: 0, last: 2))
        #expect(!Diagrams.closed(lines("```mermaid\ngraph TD\n~~~"), first: 0, last: 2))
        #expect(!Diagrams.closed(lines("```mermaid\n``"), first: 0, last: 1))
        #expect(!Diagrams.closed(lines("```mermaid"), first: 0, last: 0))
        #expect(!Diagrams.closed(lines("    indented code"), first: 0, last: 0))
    }

    @Test func sizeAndSafety() {
        let mermaid = Diagrams.size(#"<svg width="100%" viewBox="0 0 476 234" style="max-width: 476px;">"#)
        #expect(mermaid?.width == 476 && mermaid?.height == 234)
        let plain = Diagrams.size(#"<?xml version="1.0"?><svg width="320px" height='160'>"#)
        #expect(plain?.width == 320 && plain?.height == 160)
        #expect(Diagrams.size("<svg>")?.width == nil)
        #expect(Diagrams.safe("<svg><g><text>hi</text></g></svg>"))
        #expect(!Diagrams.safe("<svg><SCRIPT>alert(1)</SCRIPT></svg>"))
        #expect(!Diagrams.safe("<svg><foreignObject><div/></foreignObject></svg>"))
    }

    @Test func imageDocument() {
        let doc = Diagrams.imageDocument("<svg viewBox=\"0 0 1 1\"/>")
        // nothing loads but the data: image, and the image page runs no script
        #expect(doc.contains("default-src 'none'; img-src data:"))
        #expect(!doc.contains("script-src"))
        let b64 = doc.components(separatedBy: "base64,")[1].components(separatedBy: "\"")[0]
        #expect(String(decoding: Data(base64Encoded: b64)!, as: UTF8.self) == "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"/>")
        let ns = "<svg xmlns=\"http://www.w3.org/2000/svg\"/>"
        let kept = Diagrams.imageDocument(ns).components(separatedBy: "base64,")[1].components(separatedBy: "\"")[0]
        #expect(String(decoding: Data(base64Encoded: kept)!, as: UTF8.self) == ns)
    }
}
