import Foundation

/// Syntax colours for one line of code in a diff, as the web's highlight.js gives its diffs
/// (Code.tsx) and Android's Syntax.kt: keywords, strings, numbers, types and comments, picked by
/// the file's extension. A line is read on its own, so a block comment or a string that spans
/// lines colours only where it starts.
/// shortcut: a small word scanner, not a grammar per language; take a real highlighter if colours read wrong in practice.
public enum Syntax {
    public enum Tok: Equatable, Sendable { case keyword, string, number, type, comment }

    public struct Span: Equatable, Sendable {
        public let start: Int
        public let end: Int
        public let tok: Tok
        public init(_ start: Int, _ end: Int, _ tok: Tok) { self.start = start; self.end = end; self.tok = tok }
    }

    private enum Comments { case c, hash, sql, none
        var line: [String] {
            switch self {
            case .c: ["//"]
            case .hash: ["#"]
            case .sql: ["--"]
            case .none: []
            }
        }
    }

    private static let cLike: Set<String> = ["ts", "tsx", "js", "jsx", "mjs", "cjs", "kt", "kts", "java", "swift", "go", "rs", "c", "h", "cc", "cpp", "hpp", "cs", "dart", "scala", "php", "css", "scss", "json", "jsonc"]
    private static let hash: Set<String> = ["py", "sh", "bash", "zsh", "rb", "yml", "yaml", "toml", "conf", "ini", "r", "pl", "nix", "dockerfile", "makefile", "mk"]
    private static let sql: Set<String> = ["sql", "lua", "hs"]

    private static let keywords: Set<String> = [
        "abstract", "as", "async", "await", "break", "case", "catch", "class", "const", "continue", "data", "def", "default", "defer", "del",
        "do", "elif", "else", "enum", "except", "export", "extends", "false", "final", "finally", "fn", "for", "from", "fun", "func", "function",
        "go", "guard", "if", "impl", "implements", "import", "in", "interface", "is", "lambda", "let", "match", "mod", "module", "mut", "new",
        "nil", "none", "None", "not", "null", "object", "or", "and", "override", "package", "pass", "private", "protected", "pub", "public",
        "raise", "return", "self", "static", "struct", "super", "switch", "this", "throw", "throws", "trait", "true", "True", "False", "try",
        "type", "typeof", "undefined", "use", "val", "var", "void", "when", "where", "while", "with", "yield", "select", "insert", "update",
        "delete", "then", "fi", "esac", "local", "echo", "suspend", "internal", "sealed", "companion", "init", "readonly", "keyof", "satisfies",
    ]

    /// The language's comment style from a path's extension (or a bare Dockerfile/Makefile); nil when unknown.
    private static func comments(_ path: String?) -> Comments? {
        guard let path else { return nil }
        let name = (path.split(separator: "/").last.map(String.init) ?? path).lowercased()
        let ext = name.contains(".") ? String(name.split(separator: ".", omittingEmptySubsequences: false).last ?? "") : name
        if cLike.contains(ext) { return .c }
        if hash.contains(ext) { return .hash }
        if sql.contains(ext) { return .sql }
        if ["html", "xml", "svg", "vue"].contains(ext) { return Comments.none }
        return nil
    }

    /// True when `path` names a language these colours know.
    public static func knows(_ path: String?) -> Bool { comments(path) != nil }

    /// The coloured spans of `line`, as character offsets; empty for a language it does not know.
    public static func spans(_ line: String, path: String?) -> [Span] {
        guard let style = comments(path) else { return [] }
        let s = Array(line)
        let n = s.count
        var out: [Span] = []
        var i = 0
        func at(_ p: String, _ i: Int) -> Bool {
            let p = Array(p)
            return i + p.count <= n && Array(s[i..<i + p.count]) == p
        }
        func wordChar(_ c: Character) -> Bool { c.isLetter || c.isNumber || c == "_" || c == "$" }
        while i < n {
            let c = s[i]
            if style.line.contains(where: { at($0, i) }) || (style == .c && at("/*", i)) {
                out.append(Span(i, n, .comment))
                return out
            } else if c == "\"" || c == "'" || c == "`" {
                var j = i + 1
                while j < n && s[j] != c { j += s[j] == "\\" ? 2 : 1 }
                let end = min(j + 1, n)
                out.append(Span(i, end, .string))
                i = end
            } else if c.isNumber && (i == 0 || !(s[i - 1].isLetter || s[i - 1].isNumber) && s[i - 1] != "_") {
                var j = i + 1
                while j < n && (s[j].isLetter || s[j].isNumber || s[j] == "." || s[j] == "_") { j += 1 }
                out.append(Span(i, j, .number))
                i = j
            } else if c.isLetter || c == "_" || c == "$" || c == "@" {
                var j = i + 1
                while j < n && wordChar(s[j]) { j += 1 }
                let word = String(s[i..<j])
                if keywords.contains(word) {
                    out.append(Span(i, j, .keyword))
                } else if word.first?.isUppercase == true && word.contains(where: \.isLowercase) {
                    out.append(Span(i, j, .type))
                }
                i = j
            } else {
                i += 1
            }
        }
        return out
    }
}
