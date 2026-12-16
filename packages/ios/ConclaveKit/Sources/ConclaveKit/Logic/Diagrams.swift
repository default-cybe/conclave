import Foundation

/// ```mermaid and ```svg fences in a reply drawn as pictures (web conversation/Diagram.tsx,
/// Settings > Appearance > Draw diagrams in chat).
public enum Diagrams {
    /// Settings > Appearance > Draw diagrams in chat, on by default.
    public static let settingKey = "diagrams"

    public enum Kind: Sendable, Equatable { case mermaid, svg }

    /// What a fence draws as: mermaid, svg (an svg fence, or xml whose first element is <svg>), or
    /// nil for code. A fence still open while the reply streams stays code until it closes.
    public static func kind(lang: String?, code: String, closed: Bool) -> Kind? {
        guard closed else { return nil }
        let l = lang?.split(whereSeparator: \.isWhitespace).first.map { $0.lowercased() }
        if l == "mermaid" { return .mermaid }
        return CodePreview.lang(l, code) == "svg" ? .svg : nil
    }

    /// Whether the fenced block on `lines[first...last]` (0-based, as the parser reports it) ends
    /// with its closing fence. cmark runs an unclosed fence to the end of the text, so the last
    /// non-blank line is the closing fence only when there is one.
    public static func closed(_ lines: [Substring], first: Int, last: Int) -> Bool {
        guard first >= 0, first < last, last < lines.count else { return false }
        // a fence in a quote or a list item: its line starts with "> " or spaces
        func strip(_ s: Substring) -> Substring { s.drop { $0 == " " || $0 == "\t" || $0 == ">" } }
        let open = strip(lines[first])
        guard let c = open.first, c == "`" || c == "~" else { return false }
        let run = open.prefix { $0 == c }.count
        guard let end = lines[(first + 1)...last].last(where: { !strip($0).allSatisfy(\.isWhitespace) }) else { return false }
        let close = strip(end).trimmingCharacters(in: .whitespacesAndNewlines)
        return close.count >= run && close.allSatisfy { $0 == c }
    }

    /// The picture's size from the root <svg>: its viewBox, else numeric width and height.
    public static func size(_ svg: String) -> (width: Double, height: Double)? {
        guard let r = svg.range(of: #"<svg\b[^>]*>"#, options: [.regularExpression, .caseInsensitive]) else { return nil }
        let tag = String(svg[r])
        func attr(_ name: String) -> String? {
            guard let a = tag.range(of: #"\b\#(name)\s*=\s*["']([^"']*)["']"#, options: [.regularExpression, .caseInsensitive]) else { return nil }
            return tag[a].split(whereSeparator: { $0 == "\"" || $0 == "'" }).dropFirst().first.map(String.init)
        }
        if let vb = attr("viewBox") {
            let n = vb.split(whereSeparator: { $0 == " " || $0 == "," }).compactMap { Double($0) }
            if n.count == 4, n[2] > 0, n[3] > 0 { return (n[2], n[3]) }
        }
        func px(_ s: String?) -> Double? { s.flatMap { Double($0.lowercased().replacingOccurrences(of: "px", with: "").trimmingCharacters(in: .whitespaces)) } }
        if let w = px(attr("width")), let h = px(attr("height")), w > 0, h > 0 { return (w, h) }
        return nil
    }

    /// Mermaid's output is drawn only without script or HTML in it (strict mode should leave neither).
    public static func safe(_ svg: String) -> Bool {
        svg.range(of: "<script", options: .caseInsensitive) == nil && svg.range(of: "<foreignObject", options: .caseInsensitive) == nil
    }

    /// The page that shows the picture: the SVG as a data: <img>, under a CSP that loads nothing else.
    /// An SVG drawn as an image runs no script and loads nothing external, so that is the sanitiser.
    public static func imageDocument(_ svg: String) -> String {
        var s = svg
        // an image needs the SVG namespace; a hand-written fence often leaves it out
        if let r = s.range(of: #"<svg\b[^>]*>"#, options: [.regularExpression, .caseInsensitive]), !s[r].contains("xmlns=") {
            let tag: String = "<svg xmlns=\"http://www.w3.org/2000/svg\"" + s[r].dropFirst(4)
            s.replaceSubrange(r, with: tag)
        }
        let csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'"
        return #"<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="\#(csp)"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5"><style>html,body{margin:0;height:100%;background:transparent}img{display:block;width:100%;height:100%;object-fit:contain}</style></head><body><img alt="" src="data:image/svg+xml;base64,\#(Data(s.utf8).base64EncodedString())"></body></html>"#
    }
}
