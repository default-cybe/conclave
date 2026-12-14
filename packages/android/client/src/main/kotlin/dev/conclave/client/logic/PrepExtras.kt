package dev.conclave.client.logic

/** "Also include chats" in a meeting's prep (web ExtraChats): the ticked list and its writes. */
class PrepExtras(private val write: suspend (List<String>) -> Unit) {
    /** The list the hub has. */
    var confirmed: List<String> = emptyList()

    suspend fun set(ids: List<String>) {
        confirmed = ids
        write(ids)
    }

    /** Runs [block], such as Prepare. */
    suspend fun <T> after(block: suspend () -> T): T = block()
}
