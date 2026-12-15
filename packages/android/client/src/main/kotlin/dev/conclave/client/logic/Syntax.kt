package dev.conclave.client.logic

/**
 * Syntax colours for one line of code in a diff, as the web's highlight.js
 * gives its diffs (Code.tsx): keywords, strings, numbers, types and
 * comments, picked by the file's extension. A line is read on its own, so a
 * block comment or a string that spans lines colours only where it starts.
 * shortcut: a small word scanner, not a grammar per language; take a real
 * highlighter if colours read wrong in practice.
 */
object Syntax {

    enum class Tok { KEYWORD, STRING, NUMBER, TYPE, COMMENT }

    data class Span(val start: Int, val end: Int, val tok: Tok)

    private enum class Comments(val line: List<String>) { C(listOf("//")), HASH(listOf("#")), SQL(listOf("--")), NONE(emptyList()) }

    private val C_LIKE = setOf("ts", "tsx", "js", "jsx", "mjs", "cjs", "kt", "kts", "java", "swift", "go", "rs", "c", "h", "cc", "cpp", "hpp", "cs", "dart", "scala", "php", "css", "scss", "json", "jsonc")
    private val HASH = setOf("py", "sh", "bash", "zsh", "rb", "yml", "yaml", "toml", "conf", "ini", "r", "pl", "nix", "dockerfile", "makefile", "mk")
    private val SQL = setOf("sql", "lua", "hs")

    private val KEYWORDS = setOf(
        "abstract", "as", "async", "await", "break", "case", "catch", "class", "const", "continue", "data", "def", "default", "defer", "del",
        "do", "elif", "else", "enum", "except", "export", "extends", "false", "final", "finally", "fn", "for", "from", "fun", "func", "function",
        "go", "guard", "if", "impl", "implements", "import", "in", "interface", "is", "lambda", "let", "match", "mod", "module", "mut", "new",
        "nil", "none", "None", "not", "null", "object", "or", "and", "override", "package", "pass", "private", "protected", "pub", "public",
        "raise", "return", "self", "static", "struct", "super", "switch", "this", "throw", "throws", "trait", "true", "True", "False", "try",
        "type", "typeof", "undefined", "use", "val", "var", "void", "when", "where", "while", "with", "yield", "select", "insert", "update",
        "delete", "then", "fi", "esac", "local", "echo", "suspend", "internal", "sealed", "companion", "init", "readonly", "keyof", "satisfies",
    )

    /** The language's comment style from a path's extension (or a bare Dockerfile/Makefile); null when unknown. */
    private fun commentsOf(path: String?): Comments? {
        val name = path?.substringAfterLast('/')?.lowercase() ?: return null
        val ext = if ('.' in name) name.substringAfterLast('.') else name
        return when (ext) {
            in C_LIKE -> Comments.C
            in HASH -> Comments.HASH
            in SQL -> Comments.SQL
            "md", "txt", "" -> null
            "html", "xml", "svg", "vue" -> Comments.NONE
            else -> null
        }
    }

    /** True when [path] names a language these colours know. */
    fun knows(path: String?): Boolean = commentsOf(path) != null

    /** The coloured spans of [line]; empty for a language it does not know. */
    fun spans(line: String, path: String?): List<Span> {
        val style = commentsOf(path) ?: return emptyList()
        val out = ArrayList<Span>()
        var i = 0
        val n = line.length
        while (i < n) {
            val c = line[i]
            val comment = style.line.firstOrNull { line.startsWith(it, i) } ?: if (style == Comments.C && line.startsWith("/*", i)) "/*" else null
            when {
                comment != null -> {
                    out += Span(i, n, Tok.COMMENT)
                    return out
                }
                c == '"' || c == '\'' || c == '`' -> {
                    var j = i + 1
                    while (j < n && line[j] != c) j += if (line[j] == '\\') 2 else 1
                    val end = minOf(j + 1, n)
                    out += Span(i, end, Tok.STRING)
                    i = end
                }
                c.isDigit() && (i == 0 || !line[i - 1].isLetterOrDigit() && line[i - 1] != '_') -> {
                    var j = i + 1
                    while (j < n && (line[j].isLetterOrDigit() || line[j] == '.' || line[j] == '_')) j++
                    out += Span(i, j, Tok.NUMBER)
                    i = j
                }
                c.isLetter() || c == '_' || c == '$' || c == '@' -> {
                    var j = i + 1
                    while (j < n && (line[j].isLetterOrDigit() || line[j] == '_' || line[j] == '$')) j++
                    val word = line.substring(i, j)
                    when {
                        word in KEYWORDS -> out += Span(i, j, Tok.KEYWORD)
                        word[0].isUpperCase() && word.any { it.isLowerCase() } -> out += Span(i, j, Tok.TYPE)
                    }
                    i = j
                }
                else -> i++
            }
        }
        return out
    }
}
