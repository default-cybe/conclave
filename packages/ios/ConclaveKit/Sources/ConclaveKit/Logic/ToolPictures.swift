import Foundation

/// The pictures of a stretch of work as one row of thumbnails outside the fold (web chat/ToolImages.tsx
/// pictureRows, Android ToolFold.kt ThumbRow): the pictures the tools returned while "Show pictures
/// from tools" is on, then the pictures ShareFile handed the owner (always). A file shows once: a
/// shared picture that a call also returned (a Read of the PNG, then ShareFile) is one thumbnail at the
/// tool picture's place, carrying the shared file's caption.
public enum ToolPictures {
    public struct Thumb: Sendable, Hashable {
        public var media: MediaBlock
        public var caption: String?
        /// The ShareFile call it came from: its file card is not drawn again.
        public var shared: String?

        public init(media: MediaBlock, caption: String? = nil, shared: String? = nil) {
            self.media = media
            self.caption = caption
            self.shared = shared
        }
    }

    /// The setting's key (web store/ui.ts toolImages, on by default).
    public static let settingKey = "toolImages"

    static let kinds: Set<String> = ["image/png", "image/jpeg", "image/gif", "image/webp"]

    /// A shared file that shows as a thumbnail, not a card: a picture the viewer can draw.
    public static func sharedPicture(_ result: ToolResultBlock?) -> Bool {
        guard let f = result?.meta?["file"], result?.isError == false, let t = f["mediaType"]?.string else { return false }
        return kinds.contains(t)
    }

    /// The ShareFile calls whose file is a card under the work, outside any fold (Android FileCards.cards,
    /// web FileCards): every shared file but a picture, videos and PDFs too. The hub's meta.file has no
    /// toolUseId; the result's own names the bytes.
    public static func cards(_ calls: [ToolUseBlock], results: [String: ToolResultBlock]) -> [String] {
        calls.filter { c in
            guard c.name == "ShareFile", let r = results[c.id], !r.isError, let f = r.meta?["file"], f["name"]?.string != nil,
                  !r.toolUseId.isEmpty || f["toolUseId"]?.string != nil else { return false }
            return !sharedPicture(r)
        }.map(\.id)
    }

    /// The row for these calls. `fileURL(toolUseId)` names a shared file's bytes for the media viewer.
    /// `made`: names GenerateImage saved in the reply (GeneratedImages.madeInReply); sharing one adds no thumbnail.
    public static func row(_ calls: [ToolUseBlock], results: [String: ToolResultBlock], tools: Bool, made: Set<String> = [],
                           fileURL: (String) -> String) -> [Thumb] {
        var shared: [(src: Source, thumb: Thumb)] = []
        for c in calls where c.name == "ShareFile" {
            guard let r = results[c.id], sharedPicture(r), let f = r.meta?["file"], let name = f["name"]?.string,
                  !made.contains(GeneratedImages.base(name)) else { continue }
            let id = f["toolUseId"]?.string ?? c.id
            let src = Source(name, named(c.input))
            if shared.contains(where: { same($0.src, src) }) { continue }
            let media = MediaBlock(mediaType: f["mediaType"]?.string ?? "image/png", url: fileURL(id))
            shared.append((src, Thumb(media: media, caption: caption(name: name, title: f["title"]?.string), shared: c.id)))
        }
        var out: [Thumb] = []
        var shown: [Source] = []
        var claimed = Set<Int>()
        for c in calls where tools {
            let path = named(c.input)
            let file = path.flatMap { $0.range(of: #"\.(png|jpe?g|webp|gif)$"#, options: [.regularExpression, .caseInsensitive]) != nil ? $0 : nil }
            for (i, m) in Gallery.pictures(results[c.id]).enumerated() {
                // only a call's first picture is the file it names
                guard let file, i == 0 else { out.append(Thumb(media: m)); continue }
                let src = Source(file, file)
                if shown.contains(where: { same($0, src) }) { continue }
                shown.append(src)
                if let k = shared.indices.first(where: { !claimed.contains($0) && same(shared[$0].src, src) }) {
                    claimed.insert(k)
                    out.append(shared[k].thumb)
                } else {
                    out.append(Thumb(media: m))
                }
            }
        }
        for (k, s) in shared.enumerated() where !claimed.contains(k) && !shown.contains(where: { same($0, s.src) }) {
            out.append(s.thumb)
        }
        return out
    }

    /// The pictures GenerateImage calls made, for one grid under the work, outside any fold (web FileCards ImageGrid).
    public static func generated(_ calls: [ToolUseBlock], results: [String: ToolResultBlock]) -> [GeneratedImages.Picture] {
        calls.flatMap { GeneratedImages.of($0, results[$0.id]) }
    }

    /// A file as a row matches it: its name lowercased, and its path when known.
    struct Source: Equatable {
        var name: String
        var path: String?
        init(_ name: String, _ path: String?) {
            self.name = (name.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? name)
                .trimmingCharacters(in: .whitespaces).lowercased()
            self.path = path
        }
    }

    /// One name, and one path, or one path the end of the other (a relative Read of an absolute share), or a path unknown.
    static func same(_ a: Source, _ b: Source) -> Bool {
        guard a.name == b.name else { return false }
        guard let p = a.path, let q = b.path else { return true }
        return p == q || p.hasSuffix("/" + q) || q.hasSuffix("/" + p)
    }

    /// The path or URL a call names, without a query, with forward slashes and no "./".
    static func named(_ input: JSONObject) -> String? {
        for k in ["file_path", "path", "filePath", "notebook_path", "url"] {
            guard let v = input[k]?.string?.trimmingCharacters(in: .whitespaces), !v.isEmpty else { continue }
            var p = String(v.split(whereSeparator: { $0 == "?" || $0 == "#" }).first ?? "")
            p = p.replacingOccurrences(of: "\\", with: "/")
            while p.hasSuffix("/") { p.removeLast() }
            p = p.replacingOccurrences(of: #"(^|/)(\./)+"#, with: "$1", options: .regularExpression)
            if !p.isEmpty { return p }
        }
        return nil
    }

    /// The card's title when it says more than the file name.
    static func caption(name: String, title: String?) -> String? {
        guard let t = title?.trimmingCharacters(in: .whitespaces), !t.isEmpty else { return nil }
        let n = Source(name, nil).name
        let bare = n.replacingOccurrences(of: #"\.[^.]*$"#, with: "", options: .regularExpression)
        return t.lowercased() == n || t.lowercased() == bare ? nil : t
    }
}
