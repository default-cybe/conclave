import ConclaveKit
import SwiftUI

/// An invite link from the owner (web connect/InvitePage.tsx): paste or open
/// https://<hub>/invite/<secret>, see whose account it is, set a password, Join.
struct InviteSheet: View {
    @Environment(AppModel.self) private var model
    @State private var info: InviteInfo?
    /// The link was checked and the hub said no: used, or older than 7 days.
    @State private var dead = false
    @State private var checking = false
    @State private var password = ""
    @State private var again = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        @Bindable var model = model
        let link = InviteLink.parse(model.inviteLink)
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                KnotMark(size: 28)
                TextField("Invite link", text: $model.inviteLink, prompt: Text("https://hub.example.com/invite/…"))
                    .font(.mono(13)).textContentType(.URL).keyboardType(.URL)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .padding(.horizontal, 12).frame(height: 44)
                    .panel(Tone.raise, radius: Radius.r2, border: Tone.rule2)
                    .accessibilityIdentifier("invite-link")
                if model.inviteLink.isEmpty {
                    Text("The owner of a hub sends you a link. It works once and for 7 days.").font(.sans(14)).foregroundStyle(Tone.fg3)
                } else if link == nil {
                    Text("This is not an invite link. It looks like https://hub.example.com/invite/…").font(.sans(14)).foregroundStyle(Tone.fault)
                } else if checking {
                    Text("Checking the link").font(.sans(14)).foregroundStyle(Tone.fg3)
                } else if dead {
                    Text("This link does not work any more").font(.sans(20, .semibold)).foregroundStyle(Tone.fg)
                    Text("An invite works once and for 7 days. Ask the owner of the hub for a new one.").font(.sans(14)).foregroundStyle(Tone.fg2)
                } else if let info {
                    form(info, link!)
                }
            }
            .frame(maxWidth: 440, alignment: .leading)
            .padding(24)
            .frame(maxWidth: .infinity)
        }
        .background(Tone.bg.ignoresSafeArea())
        .task(id: model.inviteLink) { await check(link) }
    }

    @ViewBuilder
    private func form(_ info: InviteInfo, _ link: (base: String, secret: String)) -> some View {
        Text("Join \(info.hub)").font(.sans(24, .semibold)).foregroundStyle(Tone.fg)
        (Text("The owner made the account ") + Text(info.name).fontWeight(.medium).foregroundColor(Tone.fg)
            + Text(" for you. Other people on this hub do not see your chats, memory or keys. The owner runs the computer the hub is on and could read what is stored there."))
            .font(.sans(14)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
        VStack(alignment: .leading, spacing: 10) {
            SecureField("Password", text: $password).textContentType(.newPassword).field()
                .accessibilityIdentifier("invite-password")
            SecureField("Password again", text: $again).textContentType(.newPassword).field()
                .onSubmit { Task { await join(link) } }
            if let p = InviteLink.problem(password, again) { Text(p).font(.sans(13)).foregroundStyle(Tone.fault) }
        }
        Button {
            Task { await join(link) }
        } label: {
            if busy { ProgressView() } else { Text("Join") }
        }
        .buttonStyle(CVButton(look: .solid, height: 48, radius: 12, size: 16, full: true))
        .disabled(!InviteLink.ready(password, again) || busy)
        .accessibilityIdentifier("invite-join")
        if let error { Text(error).font(.sans(13)).foregroundStyle(Tone.fault) }
    }

    private func check(_ link: (base: String, secret: String)?) async {
        info = nil
        dead = false
        guard let link else { return }
        checking = true
        let got = await model.inviteInfo(link.base, link.secret)
        checking = false
        info = got
        dead = got == nil
    }

    private func join(_ link: (base: String, secret: String)) async {
        guard InviteLink.ready(password, again), !busy else { return }
        busy = true
        error = nil
        error = await model.joinInvite(link.base, link.secret, password: password)
        busy = false
    }
}

private extension View {
    func field() -> some View {
        font(.sans(15)).padding(.horizontal, 12).frame(height: 44)
            .panel(Tone.raise, radius: Radius.r2, border: Tone.rule2)
    }
}
