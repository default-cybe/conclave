import Foundation

/// What friends put in the Inbox (web lib/friendInbox.ts, docs/design/FRIENDS.md 6): a request to
/// accept, a key change to confirm, notes not read yet, a share sent, and a shared project invite.
public struct FriendInboxRow: Sendable, Hashable, Identifiable {
    public enum Kind: String, Sendable { case request, key, note, share, project }
    public var id: String
    public var kind: Kind
    /// The friend's id, the share's or the project's: what Accept and Decline act on.
    public var target: String
    public var name: String
    public var line: String
    /// Notes count each; the rest count one.
    public var count: Int
    public var at: Int64
    /// Accept and Decline in place: a request, a share offer, a project invite.
    public var answers = false
}

public enum FriendInboxWords {
    /// Newest first. A share counts while it waits: an offer, or a newer revision of one accepted.
    public static func rows(friends: [Friend], shares: [ReceivedShare], projects: [SharedProject]) -> [FriendInboxRow] {
        var out: [FriendInboxRow] = []
        for f in friends where f.status != "removed" {
            let at = f.lastSeen ?? 0
            if f.asked { out.append(FriendInboxRow(id: "request:\(f.id)", kind: .request, target: f.id, name: f.name, line: "Wants to be friends", count: 1, at: at, answers: true)) }
            if f.status == "blocked" {
                out.append(FriendInboxRow(id: "key:\(f.id)", kind: .key, target: f.id, name: f.name, line: "Has a new key. Confirm it before anything more moves.", count: 1, at: at))
            }
            if let n = f.unread, n > 0 {
                out.append(FriendInboxRow(id: "note:\(f.id)", kind: .note, target: f.id, name: f.name, line: n == 1 ? "1 new note" : "\(n) new notes", count: n, at: at))
            }
        }
        for s in shares where s.state == "offered" || (s.state == "accepted" && s.updateWaiting) {
            let line = s.state == "offered" ? "Sent '\(s.title)'" : "Sent revision \(s.revision) of '\(s.title)'"
            out.append(FriendInboxRow(id: "share:\(s.id)", kind: .share, target: s.id, name: s.friendName, line: line, count: 1, at: s.receivedAt, answers: s.state == "offered"))
        }
        for p in projects {
            if p.state == "invited" {
                out.append(FriendInboxRow(id: "project:\(p.id)", kind: .project, target: p.id, name: p.owner.name, line: "Invited you to '\(p.name)'", count: 1, at: p.updatedAt, answers: true))
            } else if p.state == "active", p.unread > 0 {
                let line = p.unread == 1 ? "Something new from a member" : "\(p.unread) new things from members"
                out.append(FriendInboxRow(id: "project:\(p.id)", kind: .project, target: p.id, name: p.name, line: line, count: min(p.unread, 99), at: p.updatedAt))
            }
        }
        return out.sorted { $0.at > $1.at }
    }
}
