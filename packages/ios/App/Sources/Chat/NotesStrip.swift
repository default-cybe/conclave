import ConclaveKit
import SwiftUI

/// The notes line under a chat's title (Android chat/NotesStrip.kt, web chat/notes.ts): "3 to do: Call the
/// bank", a tap opens the checklist to check off and Add a note. Nothing until the first note.
struct NotesStrip: View {
    let hub: HubModel
    /// The account's tasks, read on open and again on each of the hub's task events (HubModel.taskTick).
    @State private var tasks: [BoardTask] = []
    @State private var open = false
    @State private var adding = false
    @State private var text = ""

    var body: some View {
        let notes = Notes.shown(tasks, now: Int64(Date().timeIntervalSince1970 * 1000))
        Group {
            if !notes.isEmpty {
                VStack(spacing: 0) {
                    Button { withAnimation(.snappy(duration: 0.2)) { open.toggle() } } label: {
                        HStack(spacing: 8) {
                            Text(Notes.line(notes)).font(.sans(13)).foregroundStyle(Tone.fg).lineLimit(1)
                            Spacer(minLength: 4)
                            Image(systemName: open ? "chevron.down" : "chevron.right").font(.system(size: 11)).foregroundStyle(Tone.fg4)
                        }
                        .padding(.horizontal, 16).frame(minHeight: 40).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint(open ? "Hides the notes" : "Shows the notes")
                    .accessibilityIdentifier("notes-strip")
                    if open {
                        ForEach(notes) { t in
                            Rectangle().fill(Tone.rule).frame(height: 1)
                            let done = t.status == .done
                            Button { Task { await check(t, !done) } } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: done ? "checkmark.square.fill" : "square").font(.system(size: 17)).foregroundStyle(done ? Tone.fg3 : Tone.fg2)
                                    Text(t.title).font(.sans(14)).foregroundStyle(done ? Tone.fg3 : Tone.fg).strikethrough(done, color: Tone.fg3).lineLimit(2)
                                    Spacer(minLength: 0)
                                }
                                .padding(.horizontal, 16).frame(minHeight: 44).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(done ? .isSelected : [])
                        }
                        Rectangle().fill(Tone.rule).frame(height: 1)
                        Button("Add a note") { adding = true }
                            .font(.sans(14)).foregroundStyle(Tone.fg2).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).padding(.horizontal, 16)
                    }
                    Rectangle().fill(Tone.rule).frame(height: 1)
                }
            } else {
                // something to hang .task on: a view that renders nothing never runs its task
                Color.clear.frame(height: 0).accessibilityHidden(true)
            }
        }
        // a note checked off or added on another screen or device shows here too
        .task(id: hub.taskTick) { await load() }
        .alert("Add a note", isPresented: $adding) {
            TextField("Call the bank", text: $text)
            Button("Add") { Task { await add() } }
            Button("Cancel", role: .cancel) { text = "" }
        } message: { Text("Shown at the top of every chat.") }
    }

    private func load() async { if let t = try? await hub.client.tasks() { tasks = t } }

    private func check(_ t: BoardTask, _ done: Bool) async {
        if let n = try? await hub.client.updateTask(t.id, TaskInput(status: done ? .done : .todo)) { upsert(n) }
    }

    private func add() async {
        let title = text.trimmingCharacters(in: .whitespaces)
        text = ""
        guard !title.isEmpty, let n = try? await hub.client.createTask(TaskInput(title: title, status: .todo, labels: [Notes.label])) else { return }
        upsert(n)
        open = true
    }

    private func upsert(_ t: BoardTask) { tasks = tasks.filter { $0.id != t.id } + [t] }
}
