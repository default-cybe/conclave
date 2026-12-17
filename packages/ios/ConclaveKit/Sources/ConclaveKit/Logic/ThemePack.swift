import Foundation

/// The Next look's theme pack (r8 DESIGN.md 4.11), as Android's ThemePack.kt: the hub resolves the pack and
/// sends `native` with every colour as #rrggbbaa. Only colours, radii, density, fonts, type steps, the four
/// composer slots and adaptiveAccent are read; Codable ignores every other key.
public struct NativePack: Sendable, Hashable, Codable {
    public struct Colors: Sendable, Hashable, Codable { public var light: [String: String]?; public var dark: [String: String]? }
    public struct Shape: Sendable, Hashable, Codable { public var radius: [String: Double]? }
    public struct Space: Sendable, Hashable, Codable { public var density: String?; public var rowTouch: Double? }
    public struct Role: Sendable, Hashable, Codable { public var family: String? }
    public struct Fonts: Sendable, Hashable, Codable { public var roles: [String: Role]? }
    public struct Behavior: Sendable, Hashable, Codable { public var adaptiveAccent: Bool? }

    public var id: String
    public var name: String?
    public var colors: Colors?
    public var shape: Shape?
    public var space: Space?
    public var fonts: Fonts?
    public var slots: [String: [String]]?
    public var behavior: Behavior?
    /// The hub's rev for the pack (next to `native`, not in it).
    public var rev: String?

    /// A radius by name ("composer", "send", "row"...), in points.
    public func radius(_ name: String) -> Double? { shape?.radius?[name] }
}

public enum ThemePack {
    /// next.pack, else the palette (built-in packs keep the palette ids).
    public static func id(of prefs: NextPrefs) -> String { prefs.pack ?? prefs.theme }

    /// `native` out of a GET /api/next/themes/:id body; nil when the pack is invalid or unreadable.
    public static func fromResponse(_ data: Data) -> NativePack? {
        guard let b = try? JSONDecoder().decode(ThemeBody.self, from: data) else { return nil }
        return b.pack
    }

    /// The response body of GET /api/next/themes/:id; only `native` and `rev` are read.
    public struct ThemeBody: Decodable, Sendable {
        public var native: NativePack?
        public var rev: String?
        /// `native` with its rev; nil when the pack is invalid.
        public var pack: NativePack? { native.map { var p = $0; p.rev = rev; return p } }
    }

    /// The built-in palette ids: their colours come from the app's own table (NextTones), which the
    /// hub's built-in packs equal; a custom pack's colours are mixed from its keys.
    public static func isBuiltin(_ id: String) -> Bool { NextPrefs.palettes.contains(id) || id == "adaptive" }

    /// sRGB mix of two 0xRRGGBB values, t of b into a (the web mixes in oklab; close enough for derived tokens).
    public static func mix(_ a: UInt32, _ b: UInt32, _ t: Double) -> UInt32 {
        func ch(_ v: UInt32, _ s: UInt32) -> Double { Double((v >> s) & 0xFF) }
        func m(_ s: UInt32) -> UInt32 { UInt32((ch(a, s) * (1 - t) + ch(b, s) * t).rounded()) << s }
        return m(16) | m(8) | m(0)
    }

    /// "#rrggbbaa", "#rrggbb", "#rgb" as (rgb, alpha 0...1); nil otherwise.
    public static func rgba(_ hex: String) -> (rgb: UInt32, alpha: Double)? {
        let t = hex.trimmingCharacters(in: .whitespaces)
        guard t.hasPrefix("#") else { return nil }
        var h = String(t.dropFirst())
        if h.count == 3 || h.count == 4 { h = h.map { "\($0)\($0)" }.joined() }
        guard h.count == 6 || h.count == 8, let v = UInt64(h, radix: 16) else { return nil }
        return h.count == 6 ? (UInt32(v), 1) : (UInt32(v >> 8), Double(v & 0xFF) / 255)
    }

    public static let cardLeft = "composer.card.left"
    public static let cardRight = "composer.card.right"
    public static let bottomLeft = "composer.bottom.left"
    public static let bottomRight = "composer.bottom.right"
    static let slotNames = [cardLeft, cardRight, bottomLeft, bottomRight]

    public static let composerDefaults: [String: [String]] = [
        cardLeft: ["plus", "model"],
        cardRight: ["steer", "mic", "send"],
        bottomLeft: ["edits", "usage", "context"],
        bottomRight: ["aside", "talk", "options"],
    ]
    /// The ids the app has controls for; others are skipped.
    public static let known: Set<String> = ["plus", "model", "mic", "send", "edits", "options", "usage", "context", "steer", "aside", "talk"]
    /// Ids with no other way in: a pack that leaves one out gets it back in its default slot.
    static let keep = ["plus", "model", "send", "edits", "options", "talk"]

    /// The four composer slots in the pack's order: unknown ids skipped, each id in its first slot, kept ids restored.
    public static func composer(_ pack: NativePack?) -> [String: [String]] {
        var seen = Set<String>()
        var out: [String: [String]] = [:]
        for s in slotNames {
            out[s] = (pack?.slots?[s] ?? composerDefaults[s]!).filter { known.contains($0) && seen.insert($0).inserted }
        }
        for id in keep where !seen.contains(id) {
            let home = slotNames.first { composerDefaults[$0]!.contains(id) }!
            if id == "edits" { out[home]!.insert(id, at: 0) } else { out[home]!.append(id) }
        }
        return out
    }
}

/// The live progress row (#571), as the web's features/next/chat/progress.ts: only explicit amounts count.
public enum ProgressParse {
    public struct Seen: Sendable, Equatable {
        public var done: Double
        public var total: Double
        public var bytes: Bool
    }

    static let mult: [String: Double] = ["": 1, "b": 1, "k": 1e3, "kb": 1e3, "kib": 1024, "m": 1e6, "mb": 1e6, "mib": 1_048_576, "g": 1e9, "gb": 1e9, "gib": 1_073_741_824, "t": 1e12, "tb": 1e12, "tib": 1_099_511_627_776]
    static let size = #"(\d+(?:[.,]\d+)?)\s*([KMGT]i?B|[KMGT]|B)?"#
    nonisolated(unsafe) static let bytesPair = try! NSRegularExpression(pattern: #"(?:^|[\s(\[])"# + size + #"\s*(?:/|\bof\b)\s*(\d+(?:[.,]\d+)?)\s*([KMGT]i?B|B)(?![A-Za-z/])"#, options: .caseInsensitive)
    nonisolated(unsafe) static let countOf = try! NSRegularExpression(pattern: #"\b(\d+)\s+of\s+(\d+)\b"#, options: .caseInsensitive)
    nonisolated(unsafe) static let countSlash = try! NSRegularExpression(pattern: #"(?:^|[\s(\[])(\d+)/(\d+)(?=$|[\s)\],:])"#)

    static func groups(_ re: NSRegularExpression, _ s: String) -> [String]? {
        let ns = s as NSString
        guard let m = re.firstMatch(in: s, range: NSRange(location: 0, length: ns.length)) else { return nil }
        return (0..<m.numberOfRanges).map { m.range(at: $0).location == NSNotFound ? "" : ns.substring(with: m.range(at: $0)) }
    }

    static func bytes(_ n: String, _ u: String) -> Double { (Double(n.replacingOccurrences(of: ",", with: ".")) ?? 0) * (mult[u.lowercased()] ?? 1) }

    static func line(_ l: String) -> Seen? {
        if let g = groups(bytesPair, l) {
            let total = bytes(g[3], g[4])
            let done = bytes(g[1], g[2].isEmpty ? g[4] : g[2])
            if total > 0, done <= total { return Seen(done: done, total: total, bytes: true) }
        }
        if let g = groups(countOf, l) ?? groups(countSlash, l), let d = Double(g[1]), let t = Double(g[2]), t > 0, d <= t {
            return Seen(done: d, total: t, bytes: false)
        }
        return nil
    }

    /// The newest explicit progress in the output's last 20 lines (\r redraws count as lines).
    public static func parse(_ output: String) -> Seen? {
        let lines = output.components(separatedBy: CharacterSet(charactersIn: "\r\n")).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        for l in lines.reversed().prefix(20) { if let p = line(l) { return p } }
        return nil
    }

    public static func percent(_ p: Seen) -> Int { max(0, min(100, Int(p.done / p.total * 100))) }

    /// "318 MB / 640 MB", "12 / 40".
    public static func amount(_ p: Seen) -> String {
        guard p.bytes else { return "\(Int64(p.done)) / \(Int64(p.total))" }
        func size(_ b: Double) -> String {
            if b >= 1e9 { return String(format: "%.1f GB", locale: Locale(identifier: "en_US_POSIX"), b / 1e9) }
            if b >= 1e6 { return "\(Int((b / 1e6).rounded())) MB" }
            if b >= 1e3 { return "\(Int((b / 1e3).rounded())) KB" }
            return "\(Int64(b)) B"
        }
        return size(p.done) + " / " + size(p.total)
    }
}
