package dev.conclave.client.logic

import dev.conclave.client.model.ChatInviteCard

/** The side panel's "Shared with you" lines, as the web's SharedChatsGroup (features/chat/shared.tsx) and the iPad's SharedChats. */
object SharedChatWords {
    const val HEADING = "Shared with you"

    fun role(access: String): String = if (access == "viewer") "Viewer" else "Participant"

    /** A chat someone else owns that you are in: "Maya's chat, Participant". */
    fun cardLine(c: ChatInviteCard): String = "${c.owner}'s chat, ${role(c.access)}"

    /** An invite waiting: "Maya invited you as a Viewer, with earlier messages". */
    fun inviteLine(c: ChatInviteCard): String = "${c.owner} invited you as a ${role(c.access)}" + if (c.history == "all") ", with earlier messages" else ""
}

/** The Inbox's Show filter, as the web's ApprovalsPage: its words, and what each says when nothing is there. */
enum class InboxFilter(val label: String, val empty: String) {
    ALL("All", "Nothing is waiting on you. Approvals and questions from running sessions, and notes and shares from friends, land here."),
    APPROVALS("Approvals", "No approvals waiting."),
    QUESTIONS("Questions", "No questions waiting."),
    ALERTS("Alerts", "No alerts. A session that stops making progress, or two chats editing one file, shows up here."),
    FRIENDS("Friends", "Nothing from friends. Their notes, shares and requests land here."),
    RESULTS("Results", "Sessions that finish today, and what you decide here, show up here."),
    ;

    fun approvals() = this == ALL || this == APPROVALS
    fun questions() = this == ALL || this == QUESTIONS
    fun alerts() = this == ALL || this == ALERTS
    fun friends() = this == ALL || this == FRIENDS
    /** Import offers sit at the top of All only. */
    fun offers() = this == ALL
    fun results() = this == ALL || this == RESULTS
}
