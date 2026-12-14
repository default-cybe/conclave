import Foundation

// Watch cards in a chat (web features/watches/WatchCards.tsx and words.ts): the items a WatchReport
// found, as tiles with "Watch this daily", and the card WatchCreate leaves.

/// An item on a chat's card (core WatchItemsCard items).
public struct WatchCardItem: Sendable, Hashable, Decodable, Identifiable {
    public var id: String
    public var title = ""
    public var price: Double?
    public var priceText: String?
    public var location: String?
    public var url: String?
    /// The hub keeps a photo of it (the card sends its address or true).
    public var photo = false
    /// available, pending, sold or gone
    public var status: String?
    public var fields: [String: String] = [:]
    public var mark: String?

    private enum K: String, CodingKey { case id, title, price, priceText, location, url, image, status, fields, mark }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .id)
        title = (try? c.decode(String.self, forKey: .title)) ?? ""
        price = try? c.decode(Double.self, forKey: .price)
        priceText = try? c.decode(String.self, forKey: .priceText)
        location = try? c.decode(String.self, forKey: .location)
        url = try? c.decode(String.self, forKey: .url)
        let img = try? c.decode(JSONValue.self, forKey: .image)
        photo = img?.bool == true || !(img?.string ?? "").isEmpty
        status = try? c.decode(String.self, forKey: .status)
        fields = (try? c.decode([String: String].self, forKey: .fields)) ?? [:]
        mark = try? c.decode(String.self, forKey: .mark)
    }
}

/// ToolResultMeta.watch: items found, or a watch made.
public struct WatchCard: Sendable, Hashable, Decodable {
    /// items or created
    public var kind: String
    public var source: String?
    public var currency: String?
    public var items: [WatchCardItem] = []
    /// Set in a watch run, and on a created card.
    public var routineId: String?
    /// The assistant offers to watch these: "Watch this daily".
    public var offer = false
    public var name: String?
    public var schedule: String?
    public var count = 0

    private enum K: String, CodingKey { case kind, source, currency, items, routineId, offer, name, schedule, count }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        kind = try c.decode(String.self, forKey: .kind)
        source = try? c.decode(String.self, forKey: .source)
        currency = try? c.decode(String.self, forKey: .currency)
        items = (try? c.decode([WatchCardItem].self, forKey: .items)) ?? []
        routineId = try? c.decode(String.self, forKey: .routineId)
        offer = (try? c.decode(Bool.self, forKey: .offer)) ?? false
        name = try? c.decode(String.self, forKey: .name)
        schedule = try? c.decode(String.self, forKey: .schedule)
        count = (try? c.decode(Int.self, forKey: .count)) ?? 0
    }
}

extension ConclaveClient {
    /// A chat card item's photo (GET /api/watches/sessions/:id/items/:item/image).
    public func chatItemImage(_ sessionId: String, itemId: String) async throws -> Data {
        try await request("GET", ["api", "watches", "sessions", sessionId, "items", itemId, "image"]).0
    }
}

public enum WatchCards {
    public static let tools: Set<String> = ["WatchReport", "WatchCreate"]
    /// What "Watch this daily" sends: the answer to the assistant's offer.
    public static let daily = "Watch this daily."
    /// Tiles before "Show all".
    public static let first = 6

    public static func isTool(_ name: String) -> Bool { tools.contains(name) }

    /// The card a result carries, when it is one the app can draw (web watchCardOf).
    public static func card(_ result: ToolResultBlock?) -> WatchCard? {
        guard let r = result, !r.isError, let v = r.meta?["watch"],
              let data = try? JSONEncoder().encode(v),
              let c = try? JSONDecoder().decode(WatchCard.self, from: data) else { return nil }
        if c.kind == "items", !c.items.isEmpty { return c }
        if c.kind == "created", c.routineId != nil { return c }
        return nil
    }

    /// A watch was made in this chat: the offer no longer stands.
    public static func made(_ results: [String: ToolResultBlock]) -> Bool {
        results.values.contains { card($0)?.kind == "created" }
    }

    /// "Found 12 items", "Made a watch: Road bikes", "Making a watch".
    public static func line(_ name: String, _ input: JSONObject, _ c: WatchCard?) -> String {
        if name == "WatchCreate" { return c?.kind == "created" ? "Made a watch: \(c?.name ?? "")" : "Making a watch" }
        let n = c?.kind == "items" ? c?.items.count ?? 0 : input["items"]?.array?.count ?? 0
        return "Found \(n) \(n == 1 ? "item" : "items")"
    }

    public static func failed(_ name: String) -> String { name == "WatchCreate" ? "Could not make the watch" : "Could not show the items" }

    /// "$6,500" for USD, "€6,500", "6,500 SEK"; the site's own words when it gave some.
    public static func price(_ v: Double?, text: String?, currency: String?) -> String {
        if let text, !text.isEmpty { return text }
        guard let v else { return "No price" }
        if v == 0 { return "Free" }
        let f = NumberFormatter()
        f.locale = Locale(identifier: "en_US")
        f.numberStyle = .decimal
        f.maximumFractionDigits = v.truncatingRemainder(dividingBy: 1) == 0 ? 0 : 2
        let n = f.string(from: NSNumber(value: v)) ?? "\(v)"
        switch currency {
        case nil: return n
        case "USD": return "$" + n
        case "EUR": return "€" + n
        case "GBP": return "£" + n
        default: return "\(n) \(currency ?? "")"
        }
    }

    /// "Oakland, 56 cm, Carbon": the place, then the fields.
    public static func facts(_ i: WatchCardItem) -> String {
        // shortcut: fields in key order, the hub's own order is lost in [String: String]; keep it if a card needs it
        ([i.location].compactMap { $0 } + i.fields.keys.sorted().compactMap { i.fields[$0] }).filter { !$0.isEmpty }.joined(separator: ", ")
    }

    /// "Watching every day at 08:00, starting from 12 items. You hear from it only when something changes."
    public static func created(_ c: WatchCard) -> String {
        let from = c.count > 0 ? ", starting from \(c.count) \(c.count == 1 ? "item" : "items")" : ""
        return "Watching \(Schedules.words(c.schedule ?? ""))\(from). You hear from it only when something changes."
    }
}

extension Schedules {
    /// "every day at 08:00", "on weekdays at 09:30", "every Monday at 07:00", "every 30 minutes",
    /// "every 2 hours", "once on 2026-12-24 at 10:00"; any other cron as itself.
    public static func words(_ s: String) -> String {
        let p = parse(s)
        let at = "at " + String(format: "%02d:%02d", p.hour, p.minute)
        let days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
        switch p.kind {
        case .daily: return "every day \(at)"
        case .weekdays: return "on weekdays \(at)"
        case .weekly: return "every \(days[p.weekday]) \(at)"
        case .every:
            if p.every % 60 == 0 { return p.every == 60 ? "every hour" : "every \(p.every / 60) hours" }
            return p.every == 1 ? "every minute" : "every \(p.every) minutes"
        case .once: return "once on \(p.date) \(at)"
        case .custom: return s.isEmpty ? "on its schedule" : "on \(s)"
        }
    }
}
