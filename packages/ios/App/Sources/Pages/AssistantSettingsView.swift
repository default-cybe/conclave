import ConclaveKit
import SwiftUI

/// Settings > Assistant (web settings/assistant.tsx): what reaches you (tell me about, never tell me
/// about, how), when (message hours, time zone, quiet hours now), the heartbeat with its checklist, and
/// the nightly reflection. The lists save together; the hub tidies them, so the page shows what it kept.
struct AssistantSettingsView: View {
    let hub: HubModel
    /// Opens the Reflect page.
    let reflect: () -> Void
    @State private var s: AssistantSettings?
    @State private var error: String?
    @State private var line: String?
    @State private var busy: String?
    @State private var tell = ""
    @State private var never = ""
    @State private var start = ""
    @State private var end = ""
    @State private var zone = ""
    @State private var checklist = ""

    var body: some View {
        Page(title: "Assistant", sub: "What the assistant tells you on its own, and when") {
            if let error { ErrorBox(message: "Could not load the assistant settings. " + error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fault) }
            if let s { content(s) } else if error == nil { LoadingLine(text: "Reading the assistant settings") }
        }
        .refreshable { await load() }
        .task { await load() }
    }

    @ViewBuilder private func content(_ s: AssistantSettings) -> some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let listsDirty: Bool = tell != s.prefs.tell.joined(separator: "\n") || never != s.prefs.never.joined(separator: "\n")
        CardSection(title: "What reaches you", note: "The assistant reads these on every turn, and routines use them to decide what is worth a message. You can also tell it in chat, such as stop telling me about sports.") {
            field("Tell me about", "One per line. Worth a message without asking.", $tell, placeholder: "uni deadlines within 3 days")
            field("Never tell me about", "One per line. Never brought up on its own.", $never, placeholder: "sports")
            HStack(spacing: 10) {
                Button(busy == "lists" ? "Saving" : "Save") { Task { await saveLists() } }
                    .buttonStyle(CVButton(look: .solid, height: 32)).disabled(!listsDirty || busy != nil)
                if listsDirty { Text("Not saved yet").font(.sans(12)).foregroundStyle(Tone.fg3) }
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            // below: beside the words on an iPhone the choice was squeezed to "O... Sh... Ful..."
            CardRow(label: "How", detail: "How a message the assistant sends on its own reads.", below: true) {
                Segmented(options: [("line", "One line"), ("list", "Short list"), ("page", "Full page")],
                          selection: Binding(get: { s.prefs.how }, set: { v in Task { await call("how") { try await hub.client.setAssistantPrefs(["how": .string(v)]) } } }))
            }
        }
        CardSection(title: "When") {
            hoursRow(s)
            zoneRow(s)
            CardRow("Right now", quietLine(s))
        }
        CardSection(title: "Heartbeat", note: "A poll, not a live watch: every 30 minutes inside your message hours. It wakes the model only when something changed, and at least once a day. Runs on the small model.") {
            Toggle(isOn: Binding(get: { s.heartbeat.enabled }, set: { v in Task { await call("hb") { try await hub.client.setHeartbeat(["enabled": .bool(v)]) } } })) {
                label("Heartbeat", "Messages you only when something passes your preferences. Otherwise it stays silent.")
            }
            .tint(Tone.signal).disabled(busy == "hb").padding(.horizontal, 14).padding(.vertical, 10)
            VStack(alignment: .leading, spacing: 6) {
                label("Checklist", "One check per line. It is a note in memory, so the assistant can change it when you ask.")
                TextField("Check the backups ran", text: $checklist, axis: .vertical).font(.mono(13)).lineLimit(4...12)
                    .padding(10).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2).accessibilityLabel("Heartbeat checklist")
                if checklist != (s.heartbeat.checklist ?? "") {
                    Button(busy == "check" ? "Saving" : "Save checklist") { Task { await saveChecklist() } }
                        .buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy != nil)
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            runRow("Last check", s.heartbeat, now: now)
        }
        CardSection(title: "Nightly reflection", note: "At 02:40 it reads the day's chats for what worked and what bothered you, and keeps at most 3 notes on how to work with you. It never takes a note from an email, a web page or a tool result.") {
            Toggle(isOn: Binding(get: { s.reflection.enabled }, set: { v in Task { await call("rf") { try await hub.client.setReflection(enabled: v) } } })) {
                label("Nightly reflection", "Notes go to memory for the assistant only.")
            }
            .tint(Tone.signal).disabled(busy == "rf").padding(.horizontal, 14).padding(.vertical, 10)
            runRow("Last run", s.reflection, now: now)
            Button("Read, edit or run it in Reflect", action: reflect).font(.sans(13.5, .medium)).foregroundStyle(Tone.signal)
                .padding(.horizontal, 14).padding(.vertical, 10)
        }
    }

    private func hoursRow(_ s: AssistantSettings) -> some View {
        let dirty: Bool = start != s.prefs.start || end != s.prefs.end
        let ok: Bool = AssistantWords.validTime(start) && AssistantWords.validTime(end)
        return VStack(alignment: .leading, spacing: 6) {
            label("Message hours", "Outside them are your quiet hours: routine messages wait. Approvals, questions and failures always go out.")
            HStack(spacing: 8) {
                timeBox($start, "09:00", "Messages from")
                Text("to").font(.sans(13)).foregroundStyle(Tone.fg3)
                timeBox($end, "21:30", "Messages until")
                if dirty {
                    Button(busy == "hours" ? "Saving" : "Save") {
                        Task { await call("hours") { try await hub.client.setAssistantPrefs(["hours": .object(["start": .string(start), "end": .string(end)])]) } }
                    }
                    .buttonStyle(CVButton(look: .solid, height: 32)).disabled(!ok || busy != nil)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func zoneRow(_ s: AssistantSettings) -> some View {
        let whereWord: String = s.timezone.source == "set" ? "set here" : s.timezone.source == "profile" ? "from profile memory" : "the hub's own"
        let dirty: Bool = zone.trimmingCharacters(in: .whitespaces) != (s.prefs.timezone ?? "")
        return VStack(alignment: .leading, spacing: 6) {
            label("Time zone", "\(s.timezone.zone), \(whereWord). Set it here when that is wrong.")
            HStack(spacing: 8) {
                TextField(s.timezone.zone, text: $zone).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .padding(.horizontal, 10).frame(height: 34).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2).frame(maxWidth: 240)
                    .accessibilityLabel("Time zone")
                if dirty {
                    let z = zone.trimmingCharacters(in: .whitespaces)
                    Button(busy == "zone" ? "Saving" : z.isEmpty ? "Clear" : "Save") { Task { await call("zone") { try await hub.client.setAssistantPrefs(["timezone": .string(z)]) } } }
                        .buttonStyle(CVButton(look: .solid, height: 32)).disabled(busy != nil)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func quietLine(_ s: AssistantSettings) -> String {
        guard s.quiet.now else { return "Messages go out until \(s.prefs.end)" }
        let until: String = s.quiet.until.map { Date(timeIntervalSince1970: Double($0) / 1000).formatted(date: .omitted, time: .shortened) } ?? s.prefs.start
        let waits: String = s.waiting > 0 ? ", \(s.waiting) \(s.waiting == 1 ? "message waits" : "messages wait")" : ""
        return "Quiet hours until \(until)\(waits)"
    }

    private func runRow(_ title: String, _ r: AssistantSettings.Routine, now: Int64) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.sans(14)).foregroundStyle(Tone.fg)
            Text(AssistantWords.run(r, now: now)).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func field(_ title: String, _ help: String, _ text: Binding<String>, placeholder: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            label(title, help)
            TextField(placeholder, text: text, axis: .vertical).font(.sans(14)).lineLimit(3...8)
                .padding(10).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2).accessibilityLabel(title)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func timeBox(_ text: Binding<String>, _ placeholder: String, _ a11y: String) -> some View {
        TextField(placeholder, text: text).font(.mono(13)).keyboardType(.numbersAndPunctuation).multilineTextAlignment(.center)
            .frame(width: 72, height: 34).panel(Tone.sunk, radius: Radius.r2, border: AssistantWords.validTime(text.wrappedValue) ? Tone.rule2 : Tone.fault)
            .accessibilityLabel(a11y)
    }

    private func label(_ title: String, _ help: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.sans(14)).foregroundStyle(Tone.fg)
            Text(help).font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func fill(_ v: AssistantSettings) {
        s = v
        tell = v.prefs.tell.joined(separator: "\n")
        never = v.prefs.never.joined(separator: "\n")
        start = v.prefs.start
        end = v.prefs.end
        zone = v.prefs.timezone ?? ""
        checklist = v.heartbeat.checklist ?? ""
    }

    private func load() async {
        do {
            fill(try await hub.client.assistantSettings())
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }

    /// One save; the answer is the settings as the hub kept them. The text the user typed elsewhere stays.
    private func call(_ key: String, _ op: () async throws -> AssistantSettings) async {
        busy = key
        defer { busy = nil }
        do {
            let v = try await op()
            s = v
            line = nil
        } catch {
            line = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func saveLists() async {
        await call("lists") { try await hub.client.setAssistantPrefs(["tell": .array(AssistantWords.lines(tell).map(JSONValue.string)), "never": .array(AssistantWords.lines(never).map(JSONValue.string))]) }
        if let s { tell = s.prefs.tell.joined(separator: "\n"); never = s.prefs.never.joined(separator: "\n") }
    }

    private func saveChecklist() async {
        await call("check") { try await hub.client.setHeartbeat(["checklist": .string(checklist)]) }
        if let s { checklist = s.heartbeat.checklist ?? "" }
    }
}
