package dev.conclave.client.logic

/**
 * Wrap on code and text blocks, as the web app's lib/wrap.ts: prose (plain
 * text, markdown, an email or a letter) wraps by default, a programming
 * language scrolls sideways. The owner's choice per kind is kept in DataStore
 * (SettingsStore.wrapProse, wrapCode).
 */
object Wrap {
    private val PROSE = setOf("", "text", "txt", "plain", "plaintext", "markdown", "md", "mdx", "email", "eml", "mail", "letter", "prose", "rst", "org", "log", "csv", "tsv")

    /** True when a fence language (or a file extension) is words, not code. */
    fun isProse(lang: String?): Boolean = (lang ?: "").lowercase() in PROSE

    /** Does a block wrap: the owner's choice for its kind, else prose yes and code no. */
    fun wraps(lang: String?, prose: Boolean?, code: Boolean?): Boolean =
        if (isProse(lang)) prose ?: true else code ?: false
}
