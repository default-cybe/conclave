import Foundation
import Testing
@testable import ConclaveKit
#if canImport(ImageIO)
import ImageIO
import UniformTypeIdentifiers
#endif

// Settings > Account (web YourAccountSection, Android AccountScreen) and notification actions (#490, #503)
struct ProfileWordsTests {
    @Test func meReadsAvatarVersion() throws {
        let me = try Wire.decoder().decode(Me.self, from: Data(#"{"id":"m1","name":"sam","role":"member","avatarVersion":1765000000000}"#.utf8))
        #expect(me.avatarVersion == 1_765_000_000_000)
        #expect(try Wire.decoder().decode(Me.self, from: Data(#"{"id":"o"}"#.utf8)).avatarVersion == nil)
    }

    @Test func usageAndAvatarCalls() async throws {
        let hub = MockHub()
        hub.enqueue(#"{"week":{"from":1,"tokens":12345,"costUsd":0.4},"month":{"from":0,"tokens":80000,"costUsd":2.1}}"#)
        let u = try await hub.client().myUsage()
        #expect(try #require(hub.take()).path == "/api/me/usage")
        #expect(ProfileWords.periodLine(u.week) == "12K tokens, $0.40")
        #expect(ProfileWords.periodLine(u.month) == "80K tokens, $2.10")

        hub.enqueue(#"{"avatarVersion":7}"#)
        #expect(try await hub.client().setAvatar(Data([0xFF, 0xD8, 0xFF])) == 7)
        let put = try #require(hub.take())
        #expect(put.method == "PUT" && put.path == "/api/me/avatar" && put.body == Data([0xFF, 0xD8, 0xFF]))

        hub.enqueue(#"{"ok":true}"#)
        try await hub.client().removeAvatar()
        let del = try #require(hub.take())
        #expect(del.method == "DELETE" && del.path == "/api/me/avatar")
    }

    @Test func approvalActions() {
        #expect(NoticeActions.response(NoticeActions.allow) == .allowOnce)
        #expect(NoticeActions.response(NoticeActions.deny)?.decision == "deny")
        // a tap on the banner opens the chat and answers nothing
        #expect(NoticeActions.response("com.apple.UNNotificationDefaultActionIdentifier") == nil)
    }

    #if canImport(ImageIO)
    @Test func bigPictureShrinksUnderTheCap() throws {
        // 4000 x 3000 PNG of noise: far over 512 KB, and over 512 px
        let w = 4000, h = 3000
        var px = [UInt8](repeating: 0, count: w * h * 4)
        var seed: UInt32 = 1
        for i in 0..<px.count { seed = seed &* 1_664_525 &+ 1_013_904_223; px[i] = UInt8(truncatingIfNeeded: seed >> 24) }
        let png = NSMutableData()
        px.withUnsafeMutableBytes { raw in
            let ctx = CGContext(data: raw.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
            let dest = CGImageDestinationCreateWithData(png, UTType.png.identifier as CFString, 1, nil)!
            CGImageDestinationAddImage(dest, ctx.makeImage()!, nil)
            _ = CGImageDestinationFinalize(dest)
        }
        #expect(png.length > ProfileWords.avatarMax)

        let out = try ProfileWords.avatarJPEG(png as Data)
        #expect(out.count <= ProfileWords.avatarMax)
        #expect(Array(out.prefix(3)) == [0xFF, 0xD8, 0xFF])
        let src = try #require(CGImageSourceCreateWithData(out as CFData, nil))
        let props = try #require(CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any])
        let side = max(props[kCGImagePropertyPixelWidth] as? Int ?? .max, props[kCGImagePropertyPixelHeight] as? Int ?? .max)
        #expect(side <= ProfileWords.avatarSide)
    }

    @Test func notAPictureSaysSo() {
        #expect(throws: ProfileWords.ProfileError.self) { try ProfileWords.avatarJPEG(Data("hello".utf8)) }
    }
    #endif
}
