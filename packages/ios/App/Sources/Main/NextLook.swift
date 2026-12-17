import ConclaveKit
import Observation
import SwiftUI

/// The Next look on iPad and iPhone (web lib/next, r5 FOUNDATION.md): owner only and silent. It opens
/// only when GET /api/me says `next: true` (the hub's owner, on a hub with ui.next), and is off until the
/// owner turns it on. Off, every Tone token is Classic's (ClassicTone) and nothing here draws.
///
/// Tone reads `tones` through Observation, so a view that drew a token draws again when the look or
/// the palette changes, inside the switch's animation.
@Observable
final class NextLook: @unchecked Sendable {
    // shortcut: written only on the main actor and read from view bodies; @unchecked since Tone's tokens are nonisolated
    static let shared = NextLook()

    /// The hub opened the Next look for this person (Me.nextAllowed).
    private(set) var allowed = false
    private(set) var prefs = NextPrefs()
    /// The sidebar's open mode, for Adaptive accent.
    private(set) var mode = "chat"
    /// The switch's sweep while it runs (NextSeam).
    private(set) var seam: Seam?
    /// The theme pack from the hub (r8 DESIGN 4.11): radii, density, fonts and composer slots; nil until
    /// it loads, or on a hub without packs (the palette table and Classic's radii paint then).
    private(set) var pack: NativePack?
    /// A custom pack's tones; nil for a built-in pack, whose colours are the palette table's.
    private(set) var packTones: NextTones?
    @ObservationIgnored private var tried: String?

    struct Seam: Equatable {
        let id: Int
        /// Classic to Next sweeps left to right; back, right to left.
        let toNext: Bool
    }

    var on: Bool { allowed && prefs.on }

    /// The palette's token, or nil for Classic.
    static func tone(_ key: KeyPath<NextTones, Color>) -> Color? {
        let s = shared
        guard s.on, let t = s.packTones ?? NextTones.all[s.prefs.theme] else { return nil }
        if key == \NextTones.signal, s.prefs.adaptive || s.pack?.behavior?.adaptiveAccent == true, let a = t.accents[s.mode] { return a }
        return t[keyPath: key]
    }

    static var scrim: Color? { tone(\.scrim) }

    /// A pack radius under Next ("composer", "send", "row"...), else `classic`.
    static func radius(_ name: String, _ classic: CGFloat) -> CGFloat {
        let s = shared
        guard s.on, let r = s.pack?.radius(name) else { return classic }
        return CGFloat(r)
    }

    /// The pack's UI face for Font.sans: nil is Source Sans 3; "Mona Sans" is Classic's face, "system-ui" the system's.
    /// shortcut: a pack's own font files are not loaded on iOS yet (Android loads ttf/otf); they draw in Source Sans 3.
    var uiFamily: String? { pack?.fonts?.roles?["ui"]?.family }

    /// The pack named by next.pack (else the palette), fetched once per id or when the hub says it changed.
    /// Any failure keeps what paints now: the look is not work, so no error line.
    @MainActor func loadPack(client: ConclaveClient, force: Bool = false) async {
        guard on else { return }
        let id = ThemePack.id(of: prefs)
        // once per id: a hub without packs answers 404, asked again only when it says packs changed
        if !force, tried == id { return }
        tried = id
        // a built-in's colours are the table's at once, even if the hub never answers
        if pack?.id != id, ThemePack.isBuiltin(id), packTones != nil { packTones = nil }
        // a late answer after a hub switch or a new pick is dropped
        guard let p = try? await client.nextTheme(id), on, tried == id, ThemePack.id(of: prefs) == id else { return }
        withAnimation(.timingCurve(0.2, 0, 0, 1, duration: 0.18)) {
            pack = p
            packTones = ThemePack.isBuiltin(p.id) ? nil : NextTones.from(p)
        }
    }

    // MARK: changes, on the main actor

    /// The hub model whose /api/me counts: a late answer from a hub switched away from is ignored.
    @ObservationIgnored private var source: ObjectIdentifier?

    /// What /api/me said; a member, or a hub without ui.next, is Classic.
    @MainActor func hydrate(_ me: Me?, from hub: AnyObject) {
        guard source == ObjectIdentifier(hub) else { return }
        let ok = Me.nextAllowed(me)
        // assign only on a change: a write re-draws every view that read a token
        if ok != allowed { allowed = ok }
        if ok, let p = me?.preferences.next, p != prefs { prefs = p }
        if !ok {
            if pack != nil { pack = nil; packTones = nil }
            tried = nil
        }
    }

    /// A new hub or account: Classic until its /api/me says otherwise.
    @MainActor func reset(for hub: AnyObject) {
        source = ObjectIdentifier(hub)
        if allowed { allowed = false }
        if pack != nil { pack = nil; packTones = nil }
        tried = nil
    }

    @MainActor func follow(mode m: String) {
        if m != mode { mode = m }
    }

    /// Next on or off: saved on the hub first (a refusal throws and nothing changes), then the morph.
    @MainActor func switchLook(_ next: Bool, theme: String? = nil, client: ConclaveClient) async throws {
        var p = prefs
        p.look = next ? "next" : "classic"
        if let theme { p.theme = theme; if p.pack != nil { p.pack = theme } }
        try await client.updateMe(p.patch)
        apply(p)
        await loadPack(client: client)
    }

    /// A palette or Adaptive change: a short crossfade at once, then saved; a refusal puts it back.
    @MainActor func setPalette(theme: String? = nil, adaptive: Bool? = nil, client: ConclaveClient) async throws {
        let before = prefs
        var p = prefs
        // a hub with packs sends next.pack: picking a palette picks its built-in pack too (r8 DESIGN 4.1)
        if let theme { p.theme = theme; if p.pack != nil { p.pack = theme } }
        if let adaptive { p.adaptive = adaptive }
        apply(p)
        do { try await client.updateMe(p.patch) } catch {
            apply(before)
            throw error
        }
        await loadPack(client: client)
    }

    private var seams = 0

    /// Classic morphs into Next (or back): every token crossfades in 360 ms while the seam sweeps across;
    /// a palette change is a 180 ms crossfade. Reduce Motion: a 120 ms fade, no sweep.
    @MainActor func apply(_ p: NextPrefs) {
        let flip = p.on != prefs.on
        let reduce = Self.reduceMotion
        if flip, !reduce {
            seams += 1
            seam = Seam(id: seams, toNext: p.on)
        }
        let a: Animation = reduce ? .linear(duration: Motion.dur1) : .timingCurve(0.2, 0, 0, 1, duration: flip ? 0.36 : 0.18)
        withAnimation(a) { prefs = p }
    }

    @MainActor func endSeam(_ id: Int) {
        if seam?.id == id { seam = nil }
    }

    /// The app's Reduce motion setting (Settings > Appearance), as the root's transaction reads it.
    @MainActor static var reduceMotion: Bool {
        let d = UserDefaults.standard
        return AppearanceWords.reduceMotion(AppearanceWords.motion(d.string(forKey: "motion"), legacy: d.bool(forKey: "reduceMotion")),
                                            system: UIAccessibility.isReduceMotionEnabled)
    }
}

/// The root's sweep during the switch: a soft band of the new accent crosses the window once, under no
/// touch. Mounted only while a switch runs, so Classic has nothing extra on screen.
struct NextSeamLayer: ViewModifier {
    func body(content: Content) -> some View {
        content.overlay {
            if let s = NextLook.shared.seam { NextSeam(seam: s).id(s.id) }
        }
    }
}

private struct NextSeam: View {
    let seam: NextLook.Seam
    @State private var at: CGFloat = 0

    var body: some View {
        GeometryReader { g in
            let w = g.size.width
            let band = max(w * 0.38, 160)
            ZStack {
                LinearGradient(colors: [.clear, Tone.signal.opacity(0.16), Tone.signal.opacity(0.05), .clear], startPoint: .leading, endPoint: .trailing)
                    .frame(width: band)
                Rectangle().fill(Tone.signal.opacity(0.45)).frame(width: 1.5)
                    .offset(x: seam.toNext ? band * 0.1 : -band * 0.1)
            }
            .frame(width: band, height: g.size.height)
            // from just off one edge to just off the other
            .offset(x: seam.toNext ? -band + at * (w + band) : w - at * (w + band))
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
        .onAppear {
            withAnimation(.timingCurve(0.3, 0, 0.2, 1, duration: 0.42)) { at = 1 }
            let id = seam.id
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(460))
                NextLook.shared.endSeam(id)
            }
        }
    }
}

/// A palette's swatch (web .nx-sw): the rail, the page and the accent as a short bar. Classic shows Classic's.
struct NextSwatch: View {
    /// A palette name, or "classic".
    let palette: String
    var picked = false

    var body: some View {
        let t = NextTones.all[palette]
        HStack(spacing: 0) {
            Rectangle().fill(t?.side ?? ClassicTone.side).frame(width: 10)
            ZStack {
                Rectangle().fill(t?.bg ?? ClassicTone.bg)
                Capsule().fill(t?.signal ?? ClassicTone.fg3).frame(height: 3).padding(.horizontal, 7)
            }
        }
        .frame(width: 40, height: 26)
        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
        .hairline(ClassicTone.rule2, radius: 6)
        .padding(3)
        .overlay { if picked { RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Tone.signal, lineWidth: 2) } }
    }
}

/// The palettes in a row, Classic first: Classic turns Next off, a palette turns it on (web NextLookGroup).
struct NextPaletteRow: View {
    let picked: String
    let pick: (String) -> Void

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 6) {
                ForEach(["classic"] + NextPrefs.palettes, id: \.self) { p in
                    Button { pick(p) } label: {
                        VStack(spacing: 3) {
                            NextSwatch(palette: p, picked: p == picked)
                            Text(NextTones.names[p] ?? "Classic").font(.sans(11)).foregroundStyle(p == picked ? Tone.fg : Tone.fg3)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(NextTones.names[p] ?? "Classic")
                    .accessibilityAddTraits(p == picked ? .isSelected : [])
                    .accessibilityIdentifier("palette-\(p)")
                }
            }
        }
        .scrollIndicators(.hidden)
    }
}

/// Settings > Appearance > Look, the owner's only (web NextLookGroup): Next look, Palette and Adaptive accent.
/// Nothing at all for anyone the hub did not open it for.
struct NextLookSection: View {
    let hub: HubModel
    @State private var going = false
    @State private var error: String?

    var body: some View {
        let look = NextLook.shared
        if look.allowed {
            CardSection(title: "Look", note: error) {
                CardRow(label: "Next look", detail: "The new look on your account: palettes, chat folders, the Assistant as one chat.") {
                    Toggle("Next look", isOn: Binding(get: { look.on }, set: { v in
                        if v { going = true } else { run { try await look.switchLook(false, client: hub.client) } }
                    }))
                    .labelsHidden().tint(Tone.signal)
                    .accessibilityIdentifier("next-look")
                }
                CardRow(label: "Palette", below: true) {
                    NextPaletteRow(picked: look.on ? look.prefs.theme : "classic") { p in
                        if p == "classic" {
                            if look.on { run { try await look.switchLook(false, client: hub.client) } }
                        } else if look.on {
                            run { try await look.setPalette(theme: p, client: hub.client) }
                        } else {
                            run { try await look.switchLook(true, theme: p, client: hub.client) }
                        }
                    }
                }
                if look.on {
                    CardRow(label: "Adaptive accent", detail: "The accent follows the mode: Chat, Assistant, Code, Security and Canvas.") {
                        Toggle("Adaptive accent", isOn: Binding(get: { look.prefs.adaptive }, set: { v in run { try await look.setPalette(adaptive: v, client: hub.client) } }))
                            .labelsHidden().tint(Tone.signal)
                    }
                }
            }
            .sheet(isPresented: $going) { GoNextGenSheet(hub: hub) }
        }
    }

    private func run(_ work: @escaping @MainActor () async throws -> Void) {
        Task { @MainActor in
            do { try await work(); error = nil } catch { self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription }
        }
    }
}

/// "Go next gen": the two looks side by side, a palette to start with, then the morph. The save comes
/// first; a refusal keeps Classic and offers Retry.
struct GoNextGenSheet: View {
    let hub: HubModel
    @Environment(\.dismiss) private var dismiss
    @State private var theme = NextLook.shared.prefs.theme
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Go next gen").font(.sans(20, .semibold)).foregroundStyle(Tone.fg)
            Text("Palettes, chat folders and the Assistant as one chat. Classic stays one tap away in Settings.")
                .font(.sans(13.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                NextPreview(palette: nil, label: "Classic")
                NextPreview(palette: theme, label: NextTones.names[theme] ?? "Next")
            }
            NextPaletteRow(picked: theme) { p in
                withAnimation(.timingCurve(0.2, 0, 0, 1, duration: 0.18)) { theme = p == "classic" ? theme : p }
            }
            if let error { Text(error).font(.sans(12.5)).foregroundStyle(Tone.fault) }
            HStack(spacing: 8) {
                Spacer()
                Button("Not now") { dismiss() }.buttonStyle(CVButton(look: .quiet))
                Button(error == nil ? "Go next gen" : "Retry") { go() }
                    .buttonStyle(CVButton(look: .accent))
                    .disabled(busy)
                    .accessibilityIdentifier("go-next-gen")
            }
        }
        .padding(20)
        .frame(maxWidth: 520)
        .presentationDetents([.medium, .large])
        .presentationBackground(Tone.bg)
    }

    private func go() {
        busy = true
        Task { @MainActor in
            do {
                // the sheet leaves first, so the morph plays on the app, not under the sheet
                var p = NextLook.shared.prefs
                p.look = "next"
                p.theme = theme
                try await hub.client.updateMe(p.patch)
                dismiss()
                try? await Task.sleep(for: .milliseconds(240))
                NextLook.shared.apply(p)
            } catch {
                self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
            }
            busy = false
        }
    }
}

/// A small drawing of a look: its rail with three rows, its page with lines and the accent.
private struct NextPreview: View {
    let palette: String?
    let label: String

    var body: some View {
        let t = palette.flatMap { NextTones.all[$0] }
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 0) {
                VStack(alignment: .leading, spacing: 5) {
                    ForEach(0..<4, id: \.self) { i in
                        Capsule().fill(i == 1 ? (t?.sideActive ?? ClassicTone.sideActive) : (t?.rule ?? ClassicTone.rule)).frame(width: i == 1 ? 34 : 28, height: 5)
                    }
                    Spacer(minLength: 0)
                }
                .padding(8)
                .frame(width: 50, alignment: .leading)
                .frame(maxHeight: .infinity)
                .background(t?.side ?? ClassicTone.side)
                VStack(alignment: .leading, spacing: 6) {
                    Capsule().fill(t?.signal ?? ClassicTone.fg3).frame(width: 40, height: 5)
                    Capsule().fill(t?.rule2 ?? ClassicTone.rule2).frame(height: 5)
                    Capsule().fill(t?.rule2 ?? ClassicTone.rule2).frame(width: 60, height: 5)
                    Spacer(minLength: 0)
                    RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(t?.rule ?? ClassicTone.rule).frame(height: 16)
                }
                .padding(8)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(t?.bg ?? ClassicTone.bg, in: UnevenRoundedRectangle(topLeadingRadius: t == nil ? 0 : 8, bottomLeadingRadius: t == nil ? 0 : 8))
                .background(t?.side ?? ClassicTone.side)
            }
            .frame(height: 104)
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .hairline(t?.rule ?? ClassicTone.rule, radius: 10)
            Text(label).font(.sans(12)).foregroundStyle(Tone.fg3)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(label) preview")
    }
}
