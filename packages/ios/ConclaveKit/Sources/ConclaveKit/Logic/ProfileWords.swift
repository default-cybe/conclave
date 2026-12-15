import Foundation
#if canImport(ImageIO)
import ImageIO
import UniformTypeIdentifiers
#endif

/// GET /api/me/usage: calendar periods in the hub's timezone; weeks start Monday.
public struct AccountUsage: Sendable, Hashable, Codable {
    public var week = UsagePeriod()
    public var month = UsagePeriod()
    public init(week: UsagePeriod = UsagePeriod(), month: UsagePeriod = UsagePeriod()) {
        self.week = week
        self.month = month
    }
}

public struct UsagePeriod: Sendable, Hashable, Codable {
    public var from: Double = 0
    public var tokens: Int = 0
    public var costUsd: Double = 0
    public init(from: Double = 0, tokens: Int = 0, costUsd: Double = 0) {
        self.from = from
        self.tokens = tokens
        self.costUsd = costUsd
    }
}

/// Settings > Account on the iPad (web settings YourAccountSection, Android AccountScreen).
public enum ProfileWords {
    /// The hub's cap on a profile picture (server routes-people.ts AVATAR_MAX).
    public static let avatarMax = 512 * 1024
    /// The longest side of the picture the app uploads; the web shows avatars at 64 px at most.
    public static let avatarSide = 512

    /// "12K tokens, $0.40": one period of Account, Usage (Android PeopleWords.periodLine).
    public static func periodLine(_ p: UsagePeriod) -> String {
        "\(ContextWords.compact(p.tokens)) tokens, \(UsageWords.usd(p.costUsd))"
    }

    #if canImport(ImageIO)
    /// Any picture iOS reads (HEIC from the camera too) as a JPEG of `avatarSide` px at most, under
    /// the hub's cap. ImageIO decodes a thumbnail, so a huge photo never decodes full size.
    public static func avatarJPEG(_ data: Data) throws -> Data {
        guard let src = CGImageSourceCreateWithData(data as CFData, nil),
              let img = CGImageSourceCreateThumbnailAtIndex(src, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  kCGImageSourceCreateThumbnailWithTransform: true,
                  kCGImageSourceThumbnailMaxPixelSize: avatarSide,
              ] as CFDictionary)
        else { throw ProfileError("That file is not a picture.") }
        for quality in [0.85, 0.6, 0.4] {
            let out = NSMutableData()
            guard let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { break }
            CGImageDestinationAddImage(dest, img, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
            if CGImageDestinationFinalize(dest), out.length <= avatarMax { return out as Data }
        }
        throw ProfileError("A picture is 512 KB at most.")
    }
    #endif

    public struct ProfileError: LocalizedError {
        public let message: String
        init(_ m: String) { message = m }
        public static let unreadable = ProfileError("Could not read the picture.")
        public var errorDescription: String? { message }
    }
}

/// Banners on this device (Settings > Notifications): Allow and Deny on an approval, and Send a test
/// (Android Notifications.showTest, web settings/notifications.tsx).
public enum NoticeActions {
    public static let approvalCategory = "approval"
    public static let allow = "approval.allow"
    public static let deny = "approval.deny"
    public static let testTitle = "Conclave"
    public static let testBody = "Notifications work. Approvals, questions and failed turns show up like this."

    /// What the hub gets for a tapped action; nil for a tap on the banner itself, which opens the chat.
    public static func response(_ action: String) -> ApprovalResponse? {
        switch action {
        case allow: ApprovalResponse.allowOnce
        case deny: ApprovalResponse.deny()
        default: nil
        }
    }
}

extension ConclaveClient {
    /// Your own tokens and cost this week and this month.
    public func myUsage() async throws -> AccountUsage { try await get(["api", "me", "usage"]) }

    /// PUT /api/me/avatar: the hub reads the type from the bytes; answers the new version.
    public func setAvatar(_ data: Data) async throws -> Int? {
        let v: JSONValue = try await call("PUT", ["api", "me", "avatar"], body: data)
        return v["avatarVersion"]?.number.map { Int($0) }
    }

    public func removeAvatar() async throws { try await sendUnit("DELETE", ["api", "me", "avatar"]) }
}
