import Foundation

/// The Files tab's type filter (web core/session/files.ts fileType and Android
/// client logic/FileTypes.kt): change all three together.
public enum FileTypes {
    /// id and label, in the order the chips show.
    public static let types: [(id: String, label: String)] = [
        ("image", "Images"), ("document", "Documents"), ("code", "Code"), ("data", "Data"),
        ("media", "Media"), ("archive", "Archives"), ("other", "Other"),
    ]

    private static let ext: [String: String] = {
        var m: [String: String] = [:]
        func add(_ t: String, _ list: String) { for e in list.split(separator: " ") { m[String(e)] = t } }
        add("image", "png jpg jpeg gif webp svg bmp ico heic heif avif tif tiff")
        add("document", "pdf doc docx md markdown txt rtf odt pptx ppt odp epub log")
        add("code", "js mjs cjs ts tsx jsx py rb go rs java kt kts swift c h cc cpp hpp cs php sh bash zsh fish ps1 lua sql html htm css scss sass less vue svelte yaml yml toml xml ini dart scala r pl ex exs hs ml zig")
        add("data", "csv tsv json jsonl ndjson xlsx xls ods parquet sqlite db")
        add("media", "mp3 wav ogg oga flac m4a aac opus mid midi mp4 m4v mov webm mkv avi wmv")
        add("archive", "zip tar gz tgz bz2 xz 7z rar zst tbz2 txz jar apk dmg iso")
        return m
    }()

    private static func has(_ t: String, _ words: [String]) -> Bool { words.contains { t.contains($0) } }

    /// A file's type: by its extension first, else by its media type.
    public static func of(_ name: String, mediaType: String) -> String {
        if let dot = name.lastIndex(of: "."), dot > name.startIndex, let t = ext[name[name.index(after: dot)...].lowercased()] { return t }
        let t = (mediaType.split(separator: ";").first.map(String.init) ?? "").trimmingCharacters(in: .whitespaces).lowercased()
        if t.hasPrefix("image/") { return "image" }
        if t.hasPrefix("audio/") || t.hasPrefix("video/") { return "media" }
        if has(t, ["zip", "tar", "gzip", "compressed", "x-7z", "rar", "bzip", "x-xz", "zstd"]) { return "archive" }
        if has(t, ["csv", "json", "spreadsheet", "ms-excel", "parquet", "sqlite"]) { return "data" }
        if ["application/pdf", "text/plain", "text/markdown"].contains(t) || has(t, ["msword", "wordprocessing", "presentation", "powerpoint", "opendocument.text", "rtf"]) { return "document" }
        if t.hasPrefix("text/") || has(t, ["javascript", "typescript", "x-sh", "x-python", "xml", "yaml"]) { return "code" }
        return "other"
    }

    /// The types the list has, in `types` order, each with its count.
    public static func counts(_ files: [SessionFile]) -> [(id: String, label: String, count: Int)] {
        var n: [String: Int] = [:]
        for f in files { n[of(f.name, mediaType: f.mediaType), default: 0] += 1 }
        return types.compactMap { t in n[t.id].map { (t.id, t.label, $0) } }
    }

    /// The files of one type; "all" keeps every file.
    public static func filter(_ files: [SessionFile], _ type: String) -> [SessionFile] {
        type == "all" ? files : files.filter { of($0.name, mediaType: $0.mediaType) == type }
    }

    /// What the tab shows (web core filesView): the group and type on, the group's files, its type counts,
    /// the shown files and the groups with files of the type.
    public struct Shown {
        public let group: String
        public let type: String
        public let inGroup: [SessionFile]
        public let types: [(id: String, label: String, count: Int)]
        public let files: [SessionFile]
        public let groups: Set<String>
    }

    /// Types count the group's files; a group or type the list lacks falls back to "all", so a count never opens a blank list.
    public static func view(_ files: [SessionFile], group: String, type: String) -> Shown {
        let g = group != "all" && files.contains { $0.group.rawValue == group } ? group : "all"
        let inGroup = g == "all" ? files : files.filter { $0.group.rawValue == g }
        let types = counts(inGroup)
        let t = type != "all" && types.contains { $0.id == type } ? type : "all"
        return Shown(group: g, type: t, inGroup: inGroup, types: types, files: filter(inGroup, t), groups: Set(filter(files, t).map(\.group.rawValue)))
    }

    /// A tap on a type filters by it; a tap on the one already on goes back to "all".
    public static func next(_ on: String, _ tapped: String) -> String { on == tapped ? "all" : tapped }
}
