import Foundation
import Testing
@testable import ConclaveKit

// Port of web conversation/Preview.tsx previewDocument and ChatMarkdown previewLang cases.
struct CodePreviewTests {
    @Test func previewLangAndDocument() {
        #expect(CodePreview.lang("html", "<p>") == "html")
        #expect(CodePreview.lang("xml", "<?xml version=\"1.0\"?>\n<!-- c --><svg viewBox=\"0 0 1 1\"/>") == "svg")
        #expect(CodePreview.lang("xml", "<note/>") == nil)
        #expect(CodePreview.lang("swift", "let a = 1") == nil)

        let off = CodePreview.document("<!DOCTYPE html><p>hi</p>", lang: "html", scripts: false)
        // the CSP sits right after the doctype, before the page, and blocks scripts and the network
        #expect(off.hasPrefix("<!DOCTYPE html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none';"))
        #expect(!off.contains("script-src"))
        #expect(CodePreview.document("<p>", lang: "html", scripts: true).contains("script-src 'unsafe-inline'"))
        #expect(CodePreview.document("<svg/>", lang: "svg", scripts: false).contains("<body><svg/></body>"))
    }
}
