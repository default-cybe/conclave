import SwiftUI

/// Conclave's color tokens: packages/web/src/styles/index.css (oklch, here as the sRGB it resolves to),
/// the same values as the Android app's ui/theme/Theme.kt. Light and dark. Color means one thing each:
/// signal is live work, focus and the brand; warn waits on you; ok is healthy; fault failed.
enum Tone {
    static var bg: Color { NextLook.tone(\.bg) ?? ClassicTone.bg }
    fileprivate static let _bg = pair(0xF9F9FA, 0x0E0E10)
    static var sunk: Color { NextLook.tone(\.sunk) ?? ClassicTone.sunk }
    fileprivate static let _sunk = pair(0xF1F1F4, 0x08080B)
    static var raise: Color { NextLook.tone(\.raise) ?? ClassicTone.raise }
    fileprivate static let _raise = pair(0xFFFFFF, 0x151518)
    static var hover: Color { NextLook.tone(\.hover) ?? ClassicTone.hover }
    fileprivate static let _hover = pair(0xEEEEF1, 0x19191D)
    /// Phones: the composer and your message bubble (docs/design/MOBILE-V2.md).
    static var surface2: Color { NextLook.tone(\.surface2) ?? ClassicTone.surface2 }
    fileprivate static let _surface2 = pair(0xEDEDF0, 0x1D1D21)
    /// The sidebar and the phone's drawer, a step under the page, and its rows.
    static var side: Color { NextLook.tone(\.side) ?? ClassicTone.side }
    fileprivate static let _side = pair(0xF1F1F3, 0x09090C)
    static var sideHover: Color { NextLook.tone(\.sideHover) ?? ClassicTone.sideHover }
    fileprivate static let _sideHover = pair(0xE7E7EA, 0x131316)
    static var sideActive: Color { NextLook.tone(\.sideActive) ?? ClassicTone.sideActive }
    fileprivate static let _sideActive = pair(0xE1E1E5, 0x18181C)
    static var card: Color { NextLook.tone(\.card) ?? ClassicTone.card }
    fileprivate static let _card = pair(0xFFFFFF, 0x141417)
    static var rule: Color { NextLook.tone(\.rule) ?? ClassicTone.rule }
    fileprivate static let _rule = pair(0xDFDFE3, 0x242428)
    static var rule2: Color { NextLook.tone(\.rule2) ?? ClassicTone.rule2 }
    fileprivate static let _rule2 = pair(0xC3C3C9, 0x36363B)
    static var edge: Color { NextLook.tone(\.edge) ?? ClassicTone.edge }
    fileprivate static let _edge = pair(0x8B8B91, 0x5D5D63)
    static var fg: Color { NextLook.tone(\.fg) ?? ClassicTone.fg }
    fileprivate static let _fg = pair(0x17171C, 0xECECEF)
    static var fg2: Color { NextLook.tone(\.fg2) ?? ClassicTone.fg2 }
    fileprivate static let _fg2 = pair(0x48484F, 0xB2B2B8)
    static var fg3: Color { NextLook.tone(\.fg3) ?? ClassicTone.fg3 }
    fileprivate static let _fg3 = pair(0x686870, 0x828289)
    static var fg4: Color { NextLook.tone(\.fg4) ?? ClassicTone.fg4 }
    fileprivate static let _fg4 = pair(0x85858C, 0x626269)
    static var signal: Color { NextLook.tone(\.signal) ?? ClassicTone.signal }
    fileprivate static let _signal = pair(0x7A4ABA, 0xC6A2F7)
    static var ok: Color { NextLook.tone(\.ok) ?? ClassicTone.ok }
    fileprivate static let _ok = pair(0x007E46, 0x71D29D)
    static var warn: Color { NextLook.tone(\.warn) ?? ClassicTone.warn }
    fileprivate static let _warn = pair(0xA66000, 0xF2BE62)
    static var fault: Color { NextLook.tone(\.fault) ?? ClassicTone.fault }
    fileprivate static let _fault = pair(0xCC3430, 0xF1756C)
    /// --solid and --solid-fg: the ink button (fg on bg).
    static var solid: Color { fg }
    static var solidInk: Color { bg }
    static var scrim: Color { NextLook.scrim ?? ClassicTone.scrim }
    fileprivate static let _scrim = Color(UIColor { $0.userInterfaceStyle == .dark ? rgb(0x050507, 0.6) : rgb(0x1E1E24, 0.28) })

    // code (--syn-*)
    static let synKeyword = pair(0x6D41A9, 0xC4A8EC)
    static let synString = pair(0x246E3A, 0x94CF9F)
    static let synNumber = pair(0x9C5313, 0xE9B082)
    static let synType = pair(0x006488, 0x8AC9DD)

    static func pair(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? rgb(dark) : rgb(light) })
    }

    static func rgb(_ v: UInt32, _ alpha: CGFloat = 1) -> UIColor {
        UIColor(red: CGFloat(v >> 16 & 0xFF) / 255, green: CGFloat(v >> 8 & 0xFF) / 255, blue: CGFloat(v & 0xFF) / 255, alpha: alpha)
    }
}

/// Classic's values, unchanged: what every Tone token is unless the owner's Next look is on (NextLook.swift).
enum ClassicTone {
    static let bg = Tone._bg
    static let sunk = Tone._sunk
    static let raise = Tone._raise
    static let hover = Tone._hover
    static let surface2 = Tone._surface2
    static let side = Tone._side
    static let sideHover = Tone._sideHover
    static let sideActive = Tone._sideActive
    static let card = Tone._card
    static let rule = Tone._rule
    static let rule2 = Tone._rule2
    static let edge = Tone._edge
    static let fg = Tone._fg
    static let fg2 = Tone._fg2
    static let fg3 = Tone._fg3
    static let fg4 = Tone._fg4
    static let signal = Tone._signal
    static let ok = Tone._ok
    static let warn = Tone._warn
    static let fault = Tone._fault
    static let scrim = Tone._scrim
}

/// The web's radii (--r-1..3) and the phone shapes of MOBILE-V2 (bubble 20, composer 24, cards 18, tiles 12).
enum Radius {
    static let r1: CGFloat = 3
    static let r2: CGFloat = 5
    static let r3: CGFloat = 10
    /// A sidebar row.
    static let row: CGFloat = 8
    static let tile: CGFloat = 12
    static let phoneCard: CGFloat = 18
    static let bubble: CGFloat = 20
    static let box: CGFloat = 24
}

/// Mona Sans and JetBrains Mono, the web's --sans and --mono, bundled from the Android app (SIL OFL 1.1,
/// licenses in App/Resources/Fonts). Each size scales with Dynamic Type from the text style it reads as.
extension Font {
    static func sans(_ size: CGFloat, _ weight: Font.Weight = .regular, relativeTo style: Font.TextStyle = .body) -> Font {
        // the Next look's UI face (r8 DESIGN 2.1): Source Sans 3 at 400 and 600 only; Classic keeps Mona Sans.
        // NextLook is Observable, so a view that drew text draws again when the look changes.
        // A pack whose ui role names Mona Sans keeps Classic's face; any other family the app lacks is Source Sans 3.
        if NextLook.shared.on, NextLook.shared.uiFamily != "Mona Sans" {
            let next = switch weight {
            case .medium, .semibold, .bold, .heavy, .black: "SourceSans3-Semibold"
            default: "SourceSans3-Regular"
            }
            return .custom(next, size: size, relativeTo: style)
        }
        let name = switch weight {
        case .semibold, .bold, .heavy, .black: "MonaSans-SemiBold"
        case .medium: "MonaSans-Medium"
        default: "MonaSans-Regular"
        }
        return .custom(name, size: size, relativeTo: style)
    }

    static func mono(_ size: CGFloat, _ weight: Font.Weight = .regular, relativeTo style: Font.TextStyle = .callout) -> Font {
        let name = switch weight {
        case .semibold, .bold, .heavy, .black: "JetBrainsMono-Bold"
        case .medium: "JetBrainsMono-Medium"
        default: "JetBrainsMono-Regular"
        }
        return .custom(name, size: size, relativeTo: style)
    }
}

/// Sizes that differ between a computer-wide window (the web's desktop) and a phone (the web's
/// phone sizes and Android): reading 15/1.6 against 16/1.55, rows 13.5 against 15.
struct Metrics {
    let compact: Bool

    /// Phone sizes only on a phone: NavigationSplitView gives the iPad sidebar column a compact
    /// size class too, which drew it at phone sizes. A narrow iPad window keeps the web's desktop sizes.
    @MainActor init(_ sizeClass: UserInterfaceSizeClass?) {
        let phone = UIDevice.current.userInterfaceIdiom == .phone
        compact = sizeClass == .compact && phone
    }

    var read: CGFloat { compact ? 16 : 15 }
    /// Extra space between lines for the reading leading (Mona Sans sets about 1.25 by itself).
    var readSpacing: CGFloat { compact ? 4.8 : 5.25 }
    var meta: CGFloat { compact ? 13.5 : 12.5 }
    /// Sidebar rows: 13 on iPad, a step under the web's 13.5 px, since the iPad is 1180 pt wide
    /// against the web's 1440 and the same size read larger next to it (chat-desktop-dark.png).
    var row: CGFloat { compact ? 15 : 13 }
    var code: CGFloat { compact ? 13 : 12.5 }
    var gutter: CGFloat { compact ? 16 : 32 }
}

/// The web's motion tokens (--ease, --dur-1..3, motion.css). Every animation goes through `Motion.of`, so
/// Reduce Motion turns movement off; fades that carry meaning stay, short.
enum Motion {
    static let ease = Animation.timingCurve(0.2, 0.7, 0.2, 1, duration: 0.24)
    static let dur1 = 0.12
    static let dur2 = 0.18
    static let dur3 = 0.24

    static func ease(_ d: Double) -> Animation { .timingCurve(0.2, 0.7, 0.2, 1, duration: d) }

    /// The animation, or a quick fade under Reduce Motion.
    static func of(_ a: Animation, reduce: Bool) -> Animation { reduce ? .linear(duration: dur1) : a }
}

/// Cards and new messages come in as on the web (anim-rise: 6 pt up and a fade, 240 ms); with Reduce
/// Motion they only fade.
struct Rise: ViewModifier {
    var delay: Double = 0
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var shown = false

    func body(content: Content) -> some View {
        content
            .opacity(shown ? 1 : 0)
            .offset(y: shown || reduce ? 0 : 6)
            .onAppear {
                guard !shown else { return }
                withAnimation(Motion.of(Motion.ease.delay(delay), reduce: reduce)) { shown = true }
            }
    }
}

extension View {
    func rise(delay: Double = 0) -> some View { modifier(Rise(delay: delay)) }

    /// A 1 pt line around a rounded shape, the web's `border border-rule`.
    func hairline(_ color: Color = Tone.rule, radius: CGFloat, width: CGFloat = 1) -> some View {
        overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(color, lineWidth: width))
    }

    func panel(_ fill: Color, radius: CGFloat, border: Color? = nil) -> some View {
        background(fill, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay { if let border { RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(border, lineWidth: 1) } }
    }
}

/// Press feedback of a quiet row or icon: the hover fill while held, no system highlight.
struct QuietPress: ButtonStyle {
    var fill: Color = Tone.hover
    var radius: CGFloat = Radius.row
    var selected = false
    var selectedFill: Color = Tone.sideActive

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(RoundedRectangle(cornerRadius: radius))
            .background(selected ? selectedFill : configuration.isPressed ? fill : .clear, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
    }
}

/// The web's Button (components/ui/Button.tsx): solid ink, outline, quiet and quiet-fault; md is 30 pt, touch 44.
struct CVButton: ButtonStyle {
    enum Look { case solid, accent, outline, quiet, quietFault }
    var look: Look = .outline
    var height: CGFloat = 30
    var radius: CGFloat = Radius.r2
    var size: CGFloat = 13
    var full = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let pressed = configuration.isPressed
        let (fill, ink, line): (Color, Color, Color?) = switch look {
        case .solid: enabled ? (Tone.solid, Tone.solidInk, nil) : (Tone.hover, Tone.fg3, Tone.rule)
        case .accent: enabled ? (Tone.signal, Tone.bg, nil) : (Tone.hover, Tone.fg3, Tone.rule)
        case .outline: (pressed ? Tone.hover : .clear, enabled ? Tone.fg : Tone.fg3, Tone.rule2)
        case .quiet: (pressed ? Tone.hover : .clear, enabled ? Tone.fg2 : Tone.fg3, nil)
        case .quietFault: (pressed ? Tone.fault.opacity(0.1) : .clear, enabled ? (pressed ? Tone.fault : Tone.fg2) : Tone.fg3, nil)
        }
        configuration.label
            .font(.sans(size, .medium))
            .lineLimit(1)
            .padding(.horizontal, look == .quiet || look == .quietFault ? 8 : 12)
            .frame(maxWidth: full ? .infinity : nil, minHeight: height)
            .foregroundStyle(ink)
            .background(fill, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay { if let line { RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(line, lineWidth: 1) } }
            .brightness(pressed && (look == .solid || look == .accent) ? -0.06 : 0)
            .contentShape(RoundedRectangle(cornerRadius: radius))
            .animation(.linear(duration: Motion.dur1), value: pressed)
    }
}
