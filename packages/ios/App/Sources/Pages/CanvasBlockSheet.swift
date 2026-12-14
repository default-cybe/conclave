import ConclaveKit
import SwiftUI

/// A program block's inspector (web graph/FlowInspector.tsx): its name, each input as a setting (its
/// widget) or a wire from a block above, its last value or error, its code, Add a block below and
/// Remove block. Every change is one edit the hub writes into the .flow.ts file at once.
struct CanvasBlockSheet: View {
    let node: GraphNode
    let spec: FlowBlockSpec?
    let catalog: [FlowBlockSpec]
    /// Names declared by the blocks above it: what an input can be wired from.
    let sources: [String]
    let live: FlowNodeLive?
    let saving: String?
    let apply: (FlowOp) async -> Void
    /// Copy and paste of this one block (web editor.ts): nil where the block cannot be copied.
    var duplicate: (() async -> Void)? = nil
    @Environment(\.dismiss) private var dismiss
    @State private var drafts: [String: String] = [:]
    @State private var name = ""
    @State private var confirmRemove = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(alignment: .firstTextBaseline) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(node.declares.first ?? (node.label.isEmpty ? node.id : node.label)).font(.mono(16, .semibold)).foregroundStyle(Tone.fg).lineLimit(1)
                            .accessibilityAddTraits(.isHeader)
                        Text(about).font(.sans(12.5)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer()
                    if let saving { Text(saving).font(.sans(12)).foregroundStyle(saving.hasPrefix("Not") ? Tone.fault : Tone.fg3) }
                    Button("Done") { dismiss() }.buttonStyle(CVButton(look: .quiet)).accessibilityIdentifier("block-done")
                }
                if let live, !live.ok { Text(live.error ?? "This block failed.").font(.sans(13)).foregroundStyle(Tone.fault).fixedSize(horizontal: false, vertical: true) }
                if node.kind == "block", let declared = node.declares.first {
                    field("Name", help: "What other blocks call its value. Renaming changes it everywhere it is read.") {
                        box(TextField(declared, text: $name).font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .submitLabel(.done).onSubmit { rename(declared) })
                    }
                }
                if node.kind == "block" {
                    ForEach(spec?.inputs ?? [], id: \.name) { inp in input(inp) }
                }
                if let live, live.ok, let v = live.value {
                    field("Value, last run") { code(v) }
                }
                field("Code") { code(node.source.isEmpty ? node.label : node.source) }
                // one row on iPad; on iPhone Remove goes under, so Add a block below is not cut to "Add a bl..."
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) {
                        addAndDuplicate
                        Spacer()
                        removeButton
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 8) { addAndDuplicate }
                        removeButton
                    }
                }
            }
            .padding(24).frame(maxWidth: 620).frame(maxWidth: .infinity)
        }
        .background(Tone.bg.ignoresSafeArea())
        .scrollDismissesKeyboard(.interactively)
        // a new version of the block (after an edit) starts from what the file says
        .onChange(of: node.source, initial: true) {
            drafts = [:]
            name = node.declares.first ?? ""
        }
        .confirmationDialog("Remove this block?", isPresented: $confirmRemove, titleVisibility: .visible) {
            Button("Remove block", role: .destructive) { Task { await apply(.remove(nodeId: node.id)); dismiss() } }
        } message: {
            Text("Its line goes out of the file. Undo puts it back.")
        }
    }

    @ViewBuilder private var addAndDuplicate: some View {
        if !catalog.isEmpty {
            Menu {
                ForEach(CanvasWords.families(catalog), id: \.0) { family, specs in
                    Section(family) {
                        ForEach(specs) { s in Button(s.title) { Task { await apply(.insert(block: s.block, after: node.id)) } } }
                    }
                }
            } label: {
                Label("Add a block below", systemImage: "plus")
            }
            .buttonStyle(CVButton(look: .outline, height: 40))
        }
        if let duplicate, CanvasWords.duplicateOps(node, newId: "") != nil {
            Button("Duplicate") { Task { await duplicate() } }.buttonStyle(CVButton(look: .outline, height: 40))
                .accessibilityIdentifier("block-duplicate")
        }
    }

    private var removeButton: some View {
        Button("Remove block") { confirmRemove = true }.buttonStyle(CVButton(look: .quietFault, height: 40))
            .accessibilityIdentifier("block-remove")
    }

    private var about: String {
        let lines = node.start <= 0 ? "" : node.end > node.start ? " Lines \(node.start) to \(node.end)." : " Line \(node.start)."
        if let spec { return "\(spec.title): \(spec.help)" + (spec.help.hasSuffix(".") ? "" : ".") + lines }
        return node.kind + "." + lines
    }

    @ViewBuilder private func input(_ inp: FlowInputSpec) -> some View {
        let a = node.args[inp.name]
        if let locked = a?.locked {
            field(inp.name, help: locked) { box(Text("computed").font(.sans(14)).foregroundStyle(Tone.fg3)) }
        } else {
            field(inp.name, help: inp.help) {
                VStack(alignment: .leading, spacing: 8) {
                    // a choice or a switch is a setting: a wire of any value into it would not run (web)
                    if node.block != "value", inp.widget == "text" || a?.ref != nil {
                        Menu {
                            Button("A setting") { Task { await apply(.disconnect(nodeId: node.id, input: inp.name)) } }
                            ForEach(sources, id: \.self) { s in
                                Button("From \(s)") { Task { await apply(.connect(nodeId: node.id, input: inp.name, from: s)) } }
                            }
                        } label: {
                            HStack(spacing: 6) {
                                Text(a?.ref.map { "From \($0)" } ?? "A setting").font(.sans(13.5)).foregroundStyle(Tone.fg)
                                Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tone.fg3)
                            }
                            .padding(.horizontal, 12).frame(height: 36)
                            .panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
                        }
                        .accessibilityLabel("\(inp.name) comes from")
                    }
                    if let wire = a?.wire {
                        Text("wired to \(wire)").font(.mono(12)).foregroundStyle(Tone.fg2)
                    } else if inp.widget == "combo" {
                        Picker(inp.name, selection: Binding(get: { a?.text.isEmpty == false ? a!.text : (inp.defaultValue?.string ?? "") },
                                                            set: { v in Task { await apply(.set(nodeId: node.id, input: inp.name, value: .string(v))) } })) {
                            ForEach(inp.options, id: \.self) { Text($0).tag($0) }
                        }
                        .pickerStyle(.menu).tint(Tone.fg)
                    } else if inp.widget == "toggle" {
                        Toggle(inp.name, isOn: Binding(get: { a?.value?.bool ?? (inp.defaultValue?.bool ?? false) },
                                                       set: { v in Task { await apply(.set(nodeId: node.id, input: inp.name, value: .bool(v))) } }))
                            .labelsHidden().tint(Tone.signal)
                    } else {
                        box(TextField(inp.defaultValue.map { JSONText.of($0) } ?? inp.name,
                                      text: Binding(get: { drafts[inp.name] ?? (a?.text ?? "") }, set: { drafts[inp.name] = $0 }), axis: .vertical)
                            .font(inp.widget == "number" ? .mono(13) : .sans(14)).lineLimit(1...8)
                            .keyboardType(inp.widget == "number" ? .numbersAndPunctuation : .default)
                            .textInputAutocapitalization(.never)
                            .onSubmit { commit(inp, a) })
                        if drafts[inp.name] != nil, drafts[inp.name] != (a?.text ?? "") {
                            HStack(spacing: 8) {
                                Button("Save") { commit(inp, a) }.buttonStyle(CVButton(look: .solid, height: 32))
                                Button("Undo changes") { drafts[inp.name] = nil }.buttonStyle(CVButton(look: .quiet, height: 32))
                                if inp.widget == "number", CanvasWords.setting(drafts[inp.name] ?? "", widget: "number") == nil {
                                    Text("A number.").font(.sans(12)).foregroundStyle(Tone.fault)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private func commit(_ inp: FlowInputSpec, _ a: FlowArg?) {
        guard let d = drafts[inp.name], d != (a?.text ?? ""), let v = CanvasWords.setting(d, widget: inp.widget) else { return }
        Task { await apply(.set(nodeId: node.id, input: inp.name, value: v)) }
    }

    private func rename(_ declared: String) {
        let next = name.trimmingCharacters(in: .whitespaces)
        guard !next.isEmpty, next != declared else { return }
        Task { await apply(.rename(nodeId: node.id, name: next)) }
    }

    private func code(_ s: String) -> some View {
        ScrollView(.horizontal) {
            Text(s).font(.mono(12)).foregroundStyle(Tone.fg2).textSelection(.enabled).padding(10)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .panel(Tone.sunk, radius: Radius.r2, border: Tone.rule)
    }

    private func field(_ title: String, help: String? = nil, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.sans(12.5, .semibold)).foregroundStyle(Tone.fg3)
            content()
            if let help { Text(help).font(.sans(12)).foregroundStyle(Tone.fg4).fixedSize(horizontal: false, vertical: true) }
        }
    }

    private func box(_ v: some View) -> some View {
        v.foregroundStyle(Tone.fg).padding(.horizontal, 12).padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .panel(Tone.raise, radius: Radius.r3, border: Tone.rule2)
    }
}

/// A JSON default as a placeholder's words.
private enum JSONText {
    static func of(_ v: JSONValue) -> String {
        switch v {
        case .string(let s): s
        case .number(let n): n == n.rounded() && abs(n) < 1e15 ? String(Int64(n)) : String(n)
        case .bool(let b): b ? "true" : "false"
        default: ""
        }
    }
}
