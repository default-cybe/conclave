package dev.conclave.client.logic

/**
 * The Files tab's type filter (web core/session/files.ts fileType and
 * ConclaveKit Logic/FileTypes.swift): change all three together.
 */
object FileTypes {
    /** id to label, in the order the chips show. */
    val TYPES = listOf(
        "image" to "Images",
        "document" to "Documents",
        "code" to "Code",
        "data" to "Data",
        "media" to "Media",
        "archive" to "Archives",
        "other" to "Other",
    )

    private val EXT: Map<String, String> = buildMap {
        fun add(t: String, list: String) = list.split(' ').forEach { put(it, t) }
        add("image", "png jpg jpeg gif webp svg bmp ico heic heif avif tif tiff")
        add("document", "pdf doc docx md markdown txt rtf odt pptx ppt odp epub log")
        add("code", "js mjs cjs ts tsx jsx py rb go rs java kt kts swift c h cc cpp hpp cs php sh bash zsh fish ps1 lua sql html htm css scss sass less vue svelte yaml yml toml xml ini dart scala r pl ex exs hs ml zig")
        add("data", "csv tsv json jsonl ndjson xlsx xls ods parquet sqlite db")
        add("media", "mp3 wav ogg oga flac m4a aac opus mid midi mp4 m4v mov webm mkv avi wmv")
        add("archive", "zip tar gz tgz bz2 xz 7z rar zst tbz2 txz jar apk dmg iso")
    }

    private val ARCHIVE = Regex("zip|tar|gzip|compressed|x-7z|rar|bzip|x-xz|zstd")
    private val DATA = Regex("csv|json|spreadsheet|ms-excel|parquet|sqlite")
    private val DOCUMENT = Regex("msword|wordprocessing|presentation|powerpoint|opendocument\\.text|rtf")
    private val CODE = Regex("javascript|typescript|x-sh|x-python|xml|yaml")

    /** A file's type: by its extension first, else by its media type. */
    fun of(name: String, mediaType: String): String {
        val dot = name.lastIndexOf('.')
        val ext = if (dot > 0) name.substring(dot + 1).lowercase() else ""
        EXT[ext]?.let { return it }
        val t = mediaType.substringBefore(';').trim().lowercase()
        return when {
            t.startsWith("image/") -> "image"
            t.startsWith("audio/") || t.startsWith("video/") -> "media"
            ARCHIVE.containsMatchIn(t) -> "archive"
            DATA.containsMatchIn(t) -> "data"
            t == "application/pdf" || t == "text/plain" || t == "text/markdown" || DOCUMENT.containsMatchIn(t) -> "document"
            t.startsWith("text/") || CODE.containsMatchIn(t) -> "code"
            else -> "other"
        }
    }

    /** The types the list has, in [TYPES] order: id, label and count. */
    fun <T> counts(files: List<T>, name: (T) -> String, mediaType: (T) -> String): List<Triple<String, String, Int>> {
        val n = files.groupingBy { of(name(it), mediaType(it)) }.eachCount()
        return TYPES.mapNotNull { (id, label) -> n[id]?.let { Triple(id, label, it) } }
    }

    /** What the tab shows (web core filesView): the group and type on, the group's files, its type counts, the shown files and the groups with files of the type. */
    data class View<T>(val group: String, val type: String, val inGroup: List<T>, val types: List<Triple<String, String, Int>>, val files: List<T>, val groups: Set<String>)

    /** Types count the group's files; a group or type the list lacks falls back to "all", so a count never opens a blank list. */
    fun <T> view(files: List<T>, group: String, type: String, groupOf: (T) -> String, name: (T) -> String, mediaType: (T) -> String): View<T> {
        val g = if (group != "all" && files.any { groupOf(it) == group }) group else "all"
        val inGroup = if (g == "all") files else files.filter { groupOf(it) == g }
        val types = counts(inGroup, name, mediaType)
        val t = if (type != "all" && types.any { it.first == type }) type else "all"
        val ofType = if (t == "all") files else files.filter { of(name(it), mediaType(it)) == t }
        return View(g, t, inGroup, types, inGroup.filter { t == "all" || of(name(it), mediaType(it)) == t }, ofType.map(groupOf).toSet())
    }

    /** A tap on a type filters by it; a tap on the one already on goes back to "all". */
    fun next(on: String, tapped: String): String = if (on == tapped) "all" else tapped
}
