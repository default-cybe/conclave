import ConclaveKit
import SwiftUI

/// A Map node's details (web map/Drawer.tsx): kind and parent, state and for how long, Now,
/// About, Recent tools, Usage, Subagents and the finished agents folded in, then Open chat and Stop.
/// A 360 pt column beside the map on iPad, a sheet on a phone.
struct MapNodeDetail: View {
    let node: MapNode
    let snap: MapSnapshot
    let replay: Bool
    var phone = false
    let select: (String) -> Void
    let open: (MapNode) -> Void
    let stop: (MapNode) -> Void
    let close: () -> Void
    @State private var foldedOpen = false

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    head
                    if let e = node.error, node.state == "failed" {
                        Text(e).font(.sans(phone ? 14 : 13)).foregroundStyle(Tone.fault).padding(.top, 8)
                    }
                    ForEach(MapWords.conflicts(snap, node.id), id: \.self) { w in
                        Text(w).font(.sans(phone ? 14 : 13)).foregroundStyle(Tone.fault).padding(.top, 8)
                    }
                    block("Now") { nowRows }
                    block("About") { aboutRows }
                    if !node.tools.isEmpty { block("Recent tools") { ForEach(Array(node.tools.enumerated()), id: \.offset) { _, t in toolRow(t) } } }
                    block("Usage") { usageRows }
                    let kids = MapWords.childrenOf(snap, node.id)
                    if !kids.isEmpty { block(node.kind == "workflow" ? "Agents" : "Subagents") { ForEach(kids) { kidRow($0) } } }
                    if let f = node.folded, let words = MapWords.folded(f) { block("Finished agents") { foldedRows(f, words) } }
                }
                .padding(.horizontal, phone ? 16 : 20).padding(.top, phone ? 4 : 16).padding(.bottom, 16)
            }
            Rectangle().fill(Tone.rule).frame(height: 1)
            actions.padding(.horizontal, phone ? 16 : 20).padding(.vertical, 12)
        }
        .background(Tone.bg)
        .accessibilityIdentifier("map-detail")
    }

    private var at: Int64 { replay ? snap.at : Int64(Date().timeIntervalSince1970 * 1000) }

    private var head: some View {
        let parent = node.parentId.flatMap { p in snap.nodes.first { $0.id == p } }
        let stuck = MapWords.stuck(node, now: at)
        return HStack(alignment: .top, spacing: 8) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 4) {
                    Text(MapWords.kindWord(node.kind) + (parent == nil ? "" : " of")).foregroundStyle(Tone.fg3)
                    if let parent { Button(parent.title) { select(parent.id) }.buttonStyle(.plain).foregroundStyle(Tone.fg2).underline() }
                }
                .font(.sans(phone ? 13 : 12)).lineLimit(1)
                Text(node.title.isEmpty ? MapWords.kindWord(node.kind) : node.title).font(.sans(17, .semibold)).foregroundStyle(Tone.fg)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(stuck ?? MapWords.stateWord(node.state)).font(.sans(phone ? 14 : 13, .medium)).foregroundStyle(stuck != nil ? Tone.warn : mapTone(node.state))
                    if let w = MapWords.when(node, at: at) { Text(w).font(.sans(phone ? 14 : 13)).foregroundStyle(Tone.fg3) }
                    Spacer(minLength: 0)
                    Text(MapWords.shortId(node.id)).font(.mono(11)).foregroundStyle(Tone.fg4)
                }
            }
            if !phone {
                Button(action: close) {
                    Image(systemName: "xmark").font(.system(size: 13, weight: .medium)).foregroundStyle(Tone.fg3).frame(width: 32, height: 32).contentShape(Rectangle())
                }
                .buttonStyle(.plain).accessibilityLabel("Close")
            }
        }
    }

    @ViewBuilder private var nowRows: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(MapWords.now(node)).font(.sans(phone ? 15 : 13.5, node.tool == nil ? .regular : .medium))
                .foregroundStyle(node.tool == nil ? Tone.fg3 : node.state == "waiting" ? Tone.warn : Tone.fg)
            if let t = node.tool?.target { Text(t).font(.mono(12.5)).foregroundStyle(Tone.fg2).lineLimit(1).truncationMode(.middle) }
            Spacer(minLength: 0)
            if let t = node.tool, t.startedAt > 0 { Text(MapWords.span(at - t.startedAt)).font(.sans(12.5)).foregroundStyle(Tone.fg3) }
        }
        if node.state == "waiting" {
            Text(node.waitingOn == "question" ? "It asked you a question." : "It waits for your approval.").font(.sans(phone ? 14 : 13)).foregroundStyle(Tone.warn).padding(.top, 2)
        }
    }

    @ViewBuilder private var aboutRows: some View {
        let device = snap.devices.first { $0.id == node.device }
        row("Agent", node.agent ?? "default")
        if let m = node.model { row("Model", ModelRefs.displayName(m)) }
        row("Device", device.map(\.name).flatMap { $0.isEmpty ? nil : $0 } ?? (node.device == "local" ? "This hub" : node.device))
        if let cwd = node.cwd { row("Folder", cwd, mono: true) }
        row("Started", MapWords.clock(node.startedAt, now: at))
        row("Last activity", MapWords.lastActivity(node, at: at))
    }

    @ViewBuilder private var usageRows: some View {
        let u = node.usage
        row("In", UsageWords.tokens(u.inputTokens))
        row("Out", UsageWords.tokens(u.outputTokens))
        row("Cache", "\(UsageWords.tokens(u.cacheReadTokens)) read, \(UsageWords.tokens(u.cacheWriteTokens)) written")
        row("Cost", UsageWords.usd(u.costUsd))
        row("Tokens a minute", UsageWords.tokens(Int64(node.tokensPerMin.rounded())), tint: node.state == "running" && node.tokensPerMin > 0 ? Tone.signal : nil)
        row("Run time", MapWords.span(MapWords.runFor(node, at: at)))
    }

    private func toolRow(_ t: MapTool) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(t.name).font(.sans(phone ? 14.5 : 13, .medium)).foregroundStyle(Tone.fg2)
            Text(t.target ?? "").font(.mono(12)).foregroundStyle(Tone.fg3).lineLimit(1).truncationMode(.middle)
            Spacer(minLength: 0)
            if let d = t.durationMs { Text(SessionLive.duration(d)).font(.sans(12.5)).foregroundStyle(t.error ? Tone.fault : Tone.fg3) }
        }
        .padding(.vertical, 3)
    }

    private func kidRow(_ k: MapNode) -> some View {
        Button { select(k.id) } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(k.title).font(.sans(phone ? 15 : 13.5)).foregroundStyle(Tone.fg).lineLimit(1)
                Spacer(minLength: 0)
                Text(MapWords.stateWord(k.state)).font(.sans(12.5)).foregroundStyle(mapTone(k.state))
            }
            .padding(.vertical, 6).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder private func foldedRows(_ f: MapFolded, _ words: String) -> some View {
        Button { foldedOpen.toggle() } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(words).font(.sans(phone ? 15 : 13.5)).foregroundStyle(Tone.fg).lineLimit(1)
                Spacer(minLength: 0)
                Text(UsageWords.usd(f.usage.costUsd)).font(.sans(12.5)).foregroundStyle(Tone.fg3)
                Text(foldedOpen ? "Hide" : "Show").font(.sans(12.5)).foregroundStyle(Tone.fg3)
            }
            .padding(.vertical, 6).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        if foldedOpen {
            ForEach(f.nodes) { k in
                Button { open(MapNode(id: k.id)) } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(k.title).font(.sans(phone ? 15 : 13.5)).foregroundStyle(Tone.fg).lineLimit(1)
                        Spacer(minLength: 0)
                        if let e = k.endedAt { Text(MapWords.clock(e, now: at)).font(.sans(12)).foregroundStyle(Tone.fg3) }
                        Text(k.state).font(.sans(12.5)).foregroundStyle(mapTone(k.state))
                    }
                    .padding(.vertical, 6).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    private var actions: some View {
        HStack(spacing: 8) {
            Button(node.kind == "workflow" ? "Open run" : "Open chat") { open(node) }
                .buttonStyle(CVButton(look: .solid, height: phone ? 44 : 34)).frame(maxWidth: phone ? .infinity : nil)
                .accessibilityIdentifier("map-open")
            if MapWords.canStop(node), !replay {
                Button("Stop") { stop(node) }
                    .buttonStyle(CVButton(look: .quietFault, height: phone ? 44 : 34)).frame(maxWidth: phone ? .infinity : nil)
            }
            if !phone { Spacer(minLength: 0) }
        }
    }

    private func block<C: View>(_ title: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Rectangle().fill(Tone.rule).frame(height: 1).padding(.bottom, 8)
            Text(title).font(.sans(phone ? 13 : 12, .medium)).foregroundStyle(Tone.fg3).accessibilityAddTraits(.isHeader).padding(.bottom, 2)
            content()
        }
        .padding(.top, 14)
    }

    private func row(_ k: String, _ v: String, mono: Bool = false, tint: Color? = nil) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(k).font(.sans(phone ? 14 : 12.5)).foregroundStyle(Tone.fg3).frame(width: 112, alignment: .leading)
            Text(v).font(mono ? .mono(12.5) : .sans(phone ? 15 : 13.5)).foregroundStyle(tint ?? Tone.fg).lineLimit(1).truncationMode(.middle)
            Spacer(minLength: 0)
        }
        .padding(.vertical, 3)
        .accessibilityElement(children: .combine)
    }
}

/// The web's STATE_TONE: violet for live work, amber for what needs you, fault for failures.
func mapTone(_ state: String) -> Color {
    switch state {
    case "running": Tone.signal
    case "waiting": Tone.warn
    case "failed": Tone.fault
    default: Tone.fg3
    }
}
