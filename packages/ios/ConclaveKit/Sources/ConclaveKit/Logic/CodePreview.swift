import Foundation

/// Previews of html and svg code blocks (web conversation/Preview.tsx and ChatMarkdown previewLang).
/// The page runs with a CSP that blocks the network; "Allow scripts" adds inline scripts only.
public enum CodePreview {
    static let csp = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:"

    /// html or svg when the block previews; an xml block previews when its first element is <svg>.
    public static func lang(_ lang: String?, _ code: String) -> String? {
        switch lang?.lowercased() {
        case "html", "htm": return "html"
        case "svg": return "svg"
        case "xml":
            let svg = #"^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]"#
            return code.range(of: svg, options: [.regularExpression, .caseInsensitive]) != nil ? "svg" : nil
        default: return nil
        }
    }

    /// The document the view shows: the CSP goes first, before anything that could load.
    public static func document(_ code: String, lang: String, scripts: Bool) -> String {
        let policy = scripts ? "\(csp); script-src 'unsafe-inline'" : csp
        let meta = #"<meta http-equiv="Content-Security-Policy" content="\#(policy)"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">"#
        if lang == "svg" {
            let style = "<style>html,body{margin:0;height:100%;background:#fff}body{display:grid;place-items:center;padding:16px;box-sizing:border-box}svg{max-width:100%;max-height:100%;height:auto}</style>"
            return "<!doctype html><html><head>\(meta)\(style)</head><body>\(code)</body></html>"
        }
        let c = code.trimmingCharacters(in: .whitespacesAndNewlines)
        if let r = c.range(of: "^<!doctype[^>]*>", options: [.regularExpression, .caseInsensitive]) {
            return String(c[r]) + meta + String(c[r.upperBound...])
        }
        return "<!doctype html>" + meta + c
    }
}
