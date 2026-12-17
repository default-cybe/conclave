package dev.conclave.client.logic

import dev.conclave.client.ConclaveJson
import dev.conclave.client.model.Attachment
import kotlinx.serialization.builtins.ListSerializer
import java.io.File

/**
 * A chat's unsent composer text and files, kept on disk per session so they
 * survive Android closing the app, like the web's IndexedDB draft. Text and
 * files are separate files, so typing never rewrites the files. Saving an
 * empty text or no files removes that file; every write goes through a temp
 * file and a rename, so a kill mid-write keeps the last whole draft.
 * Each sign in has a folder of its own under [root] ([use]): another account
 * never reads, writes or clears this one's drafts.
 */
class DraftStore(private val root: File) {
    private val list = ListSerializer(Attachment.serializer())
    private val commentList = ListSerializer(LineComment.serializer())

    /** The folder of the sign in in use, [root] until the first [use]; null while signed out: nothing is read or written. */
    @Volatile
    private var dir: File? = root

    /**
     * Goes up at every sign out and account switch. A save made with an older
     * one is refused, so a screen closing after either cannot write its draft back.
     */
    @Volatile
    var generation = 0
        private set

    fun text(sessionId: String): String = read(sessionId, "txt") ?: ""

    fun files(sessionId: String): List<Attachment> =
        read(sessionId, "files")?.let { runCatching { ConclaveJson.decodeFromString(list, it) }.getOrNull() } ?: emptyList()

    fun saveText(sessionId: String, text: String, gen: Int = generation) = write(sessionId, "txt", text.ifBlank { null }, gen)

    fun saveFiles(sessionId: String, files: List<Attachment>, gen: Int = generation) =
        write(sessionId, "files", if (files.isEmpty()) null else ConclaveJson.encodeToString(list, files), gen)

    /** The comments left on its diff lines, waiting in the tray (LineComments.kt). */
    fun comments(sessionId: String): List<LineComment> =
        read(sessionId, "comments")?.let { runCatching { ConclaveJson.decodeFromString(commentList, it) }.getOrNull() } ?: emptyList()

    fun saveComments(sessionId: String, items: List<LineComment>, gen: Int = generation) =
        write(sessionId, "comments", if (items.isEmpty()) null else ConclaveJson.encodeToString(commentList, items), gen)

    // deleted chats: a save still on its way for one is refused, so it cannot come back
    private val gone = HashSet<String>() // read and changed only under the lock

    /**
     * The sign in in use, by its token ([key]; null when signed out). The folder
     * is named by the token's hash, so no secret reaches the disk. A change
     * refuses every save still on its way for the last one.
     */
    @Synchronized
    fun use(key: String?) {
        val next = key?.let { File(root, sha256(it).take(24)) }
        if (next == dir) return
        generation++
        gone.clear()
        dir = next
        // drafts from before folders per sign in go to the first one in use
        if (next != null) root.listFiles(java.io.FileFilter { it.isFile })?.forEach { next.mkdirs(); it.renameTo(File(next, it.name)) }
    }

    /** The chat was deleted. */
    @Synchronized
    fun clear(sessionId: String) {
        gone += sessionId
        write(sessionId, "txt", null, generation)
        write(sessionId, "files", null, generation)
        write(sessionId, "comments", null, generation)
    }

    /** Sign out: no draft outlives the account. Only the one in use: the other sign ins kept on this phone keep theirs. */
    @Synchronized
    fun clearAll() {
        generation++
        dir?.deleteRecursively()
    }

    // session ids are the hub's; anything else in one cannot leave the folder
    private fun file(dir: File, sessionId: String, ext: String) = File(dir, sessionId.replace(Regex("[^A-Za-z0-9_-]"), "_") + "." + ext)

    private fun read(sessionId: String, ext: String): String? =
        dir?.let { file(it, sessionId, ext) }?.takeIf { it.isFile }?.let { runCatching { it.readText() }.getOrNull() }

    @Synchronized
    private fun write(sessionId: String, ext: String, body: String?, gen: Int) {
        val dir = dir
        if (gen != generation || dir == null) return
        val f = file(dir, sessionId, ext)
        if (body == null || sessionId in gone) {
            f.delete()
            return
        }
        dir.mkdirs()
        val tmp = File(dir, f.name + ".tmp")
        tmp.writeText(body)
        if (!tmp.renameTo(f)) {
            f.delete()
            if (!tmp.renameTo(f)) {
                tmp.delete()
                throw java.io.IOException("could not save the draft")
            }
        }
    }

    private fun sha256(s: String): String =
        java.security.MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }
}
