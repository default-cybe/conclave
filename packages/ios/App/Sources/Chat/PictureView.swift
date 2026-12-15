import AVFoundation
import ConclaveKit
import ImageIO
import SwiftUI

/// A picture in the transcript or the Files pane. A trimmed one is read with blockData only once it
/// is on screen (the LazyVStack builds it then), and every picture is decoded at display size, never
/// whole. A tap opens the media viewer of the screen around it (MediaPresenter).
struct PictureView: View {
    let media: MediaBlock
    let client: ConclaveClient
    /// A square tile, cropped to fill (the Files grid); nil draws the whole picture, 240 pt at most.
    var square: CGFloat? = nil
    /// A tile of this size, cropped to fill from the top (a tool picture's thumbnail).
    var box: CGSize? = nil
    private static let side: CGFloat = 240
    @Environment(\.displayScale) private var scale
    @Environment(\.media) private var presenter
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        let tile = box ?? square.map { CGSize(width: $0, height: $0) }
        let side = tile.map { max($0.width, $0.height) } ?? Self.side
        Group {
            if let image {
                Button { presenter?.open(media) } label: {
                    if let tile {
                        Color.clear.overlay(alignment: .top) { Image(uiImage: image).resizable().scaledToFill() }
                            .frame(width: tile.width, height: tile.height)
                            .overlay { if video { Image(systemName: "play.circle.fill").font(.system(size: 22)).foregroundStyle(.white).shadow(radius: 2) } }
                    } else {
                        Image(uiImage: image).resizable().scaledToFit()
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel(video ? "Video, opens full screen" : "Picture, opens full screen")
                .accessibilityIdentifier("picture")
            } else {
                RoundedRectangle(cornerRadius: 12).fill(Tone.sunk)
                    .overlay { failed ? AnyView(Image(systemName: video ? "film" : "photo").foregroundStyle(Tone.fg3)) : AnyView(ProgressView()) }
                    .frame(width: tile?.width ?? side, height: tile?.height ?? side * 0.66)
            }
        }
        .frame(maxWidth: side, maxHeight: side)
        .clipShape(RoundedRectangle(cornerRadius: tile == nil ? 12 : Radius.r2))
        .overlay { if tile != nil { RoundedRectangle(cornerRadius: Radius.r2).strokeBorder(Tone.rule) } }
        .task(id: media) { await load(side) }
    }

    private func load(_ side: CGFloat) async {
        guard let data = await MediaBytes.load(media, client) else {
            failed = true
            return
        }
        let px = side * scale
        let thumb: CGImage?
        if video {
            thumb = await Self.videoFrame(data, name: media.title ?? "video", mediaType: media.mediaType, maxPixels: px)
        } else {
            thumb = await Task.detached { Self.thumbnail(data, maxPixels: px) }.value
        }
        guard let thumb else {
            failed = true
            return
        }
        image = UIImage(cgImage: thumb)
    }

    private var video: Bool { media.mediaType.hasPrefix("video/") }

    /// A video's first frame at display size (web FilesTab Thumb, Android videoFrame).
    nonisolated static func videoFrame(_ data: Data, name: String, mediaType: String, maxPixels: CGFloat) async -> CGImage? {
        guard let url = MediaBytes.file(data, name: name, mediaType: mediaType) else { return nil }
        let gen = AVAssetImageGenerator(asset: AVURLAsset(url: url))
        gen.appliesPreferredTrackTransform = true
        gen.maximumSize = CGSize(width: maxPixels, height: maxPixels)
        return try? await gen.image(at: .zero).image
    }

    nonisolated static func thumbnail(_ data: Data, maxPixels: CGFloat) -> CGImage? {
        guard let src = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary) else { return nil }
        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixels,
        ]
        return CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary)
    }
}
