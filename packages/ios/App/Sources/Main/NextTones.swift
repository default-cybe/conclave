import ConclaveKit
import SwiftUI

/// One Next palette in light and dark (web styles/next.css, made from r5 DESIGN §2 by gen-palettes.py;
/// the color-mix() tokens resolved in oklab). Classic is not a palette: it is ClassicTone.
struct NextTones: Sendable {
    typealias P = (UInt32, UInt32)
    let bg: Color
    let sunk: Color
    let raise: Color
    let hover: Color
    let surface2: Color
    let side: Color
    let sideHover: Color
    let sideActive: Color
    let card: Color
    let rule: Color
    let rule2: Color
    let edge: Color
    let fg: Color
    let fg2: Color
    let fg3: Color
    let fg4: Color
    let signal: Color
    let ok: Color
    let warn: Color
    let fault: Color
    /// --scrim: ink at 20%.
    let scrim: Color
    /// Adaptive's accent per mode (--p-chat ... --p-canvas).
    let accents: [String: Color]

    init(bg: P, sunk: P, raise: P, hover: P, surface2: P, side: P, sideHover: P, sideActive: P, card: P, rule: P, rule2: P, edge: P, fg: P, fg2: P, fg3: P, fg4: P, signal: P, ok: P, warn: P, fault: P, accents: [String: P]) {
        self.bg = Tone.pair(bg.0, bg.1)
        self.sunk = Tone.pair(sunk.0, sunk.1)
        self.raise = Tone.pair(raise.0, raise.1)
        self.hover = Tone.pair(hover.0, hover.1)
        self.surface2 = Tone.pair(surface2.0, surface2.1)
        self.side = Tone.pair(side.0, side.1)
        self.sideHover = Tone.pair(sideHover.0, sideHover.1)
        self.sideActive = Tone.pair(sideActive.0, sideActive.1)
        self.card = Tone.pair(card.0, card.1)
        self.rule = Tone.pair(rule.0, rule.1)
        self.rule2 = Tone.pair(rule2.0, rule2.1)
        self.edge = Tone.pair(edge.0, edge.1)
        self.fg = Tone.pair(fg.0, fg.1)
        self.fg2 = Tone.pair(fg2.0, fg2.1)
        self.fg3 = Tone.pair(fg3.0, fg3.1)
        self.fg4 = Tone.pair(fg4.0, fg4.1)
        self.signal = Tone.pair(signal.0, signal.1)
        self.ok = Tone.pair(ok.0, ok.1)
        self.warn = Tone.pair(warn.0, warn.1)
        self.fault = Tone.pair(fault.0, fault.1)
        self.scrim = Color(UIColor { $0.userInterfaceStyle == .dark ? Tone.rgb(fg.1, 0.2) : Tone.rgb(fg.0, 0.2) })
        self.accents = accents.mapValues { Tone.pair($0.0, $0.1) }
    }

    static let all: [String: NextTones] = [
        "magenta": NextTones(
            bg: (0xFDF9FD, 0x1A1220), sunk: (0xF6F1F6, 0x1F1725), raise: (0xFFFFFF, 0x24192C), hover: (0xF1ECF2, 0x231B29), surface2: (0xEDE7ED, 0x271E2D), side: (0xF3E6F3, 0x120C17), sideHover: (0xE8DAE8, 0x1B1520), sideActive: (0xF6E3F4, 0x33203D), card: (0xFFFFFF, 0x24192C), rule: (0xE2CFE0, 0x3E2C48), rule2: (0xC6B2C5, 0x55445E), edge: (0x6A5070, 0xCDB6D3), fg: (0x2A1730, 0xF7EEF8), fg2: (0x6A5070, 0xCDB6D3), fg3: (0x89738D, 0xA18EA8), fg4: (0xA290A6, 0x7F6E85), signal: (0x9A1F8C, 0xF08BE0), ok: (0x175A3F, 0x8DE4B4), warn: (0x794400, 0xFFCF7C), fault: (0x95263D, 0xFFADB3),
            accents: ["chat": (0x9A1F8C, 0xF08BE0), "assistant": (0x6B3FB8, 0xC3A6FF), "code": (0x5B3FC4, 0xB4A8FF), "security": (0xA3324A, 0xFFB3A8), "canvas": (0xC02A7A, 0xFF9ACB)]),
        // Classic's own light and near-black tokens (web index.css oklch, resolved)
        "black": NextTones(
            bg: (0xF9F9FA, 0x0E0E10), sunk: (0xF1F1F2, 0x131315), raise: (0xFFFFFF, 0x151518), hover: (0xECECED, 0x171719), surface2: (0xE7E7E8, 0x1A1A1C), side: (0xF1F1F3, 0x09090C), sideHover: (0xE5E5E7, 0x121215), sideActive: (0xE1E1E5, 0x1E1E21), card: (0xFFFFFF, 0x151518), rule: (0xDFDFE3, 0x242428), rule2: (0xBFBFC4, 0x3C3C40), edge: (0x48484F, 0xA4A4AB), fg: (0x17171C, 0xECECEF), fg2: (0x48484F, 0xA4A4AB), fg3: (0x6B6B72, 0x7F7F85), fg4: (0x8A8A8F, 0x626267), signal: (0x7A4ABA, 0xC6A2F7), ok: (0x175A3F, 0x8DE4B4), warn: (0x794400, 0xFFCF7C), fault: (0x95263D, 0xFFADB3),
            accents: ["chat": (0x7A4ABA, 0xC6A2F7), "assistant": (0x126354, 0x77DEBC), "code": (0x344E9F, 0xB5BAFF), "security": (0x913C22, 0xFFC47D), "canvas": (0x713B89, 0xF4ACE2)]),
        "dusk": NextTones(
            bg: (0xFFFDFD, 0x1B2340), sunk: (0xF7F6F6, 0x202845), raise: (0xFFFFFF, 0x232C4C), hover: (0xF2F1F2, 0x242C48), surface2: (0xEDECEE, 0x272F4B), side: (0xF1D8D3, 0x131930), sideHover: (0xE5CECA, 0x1C2239), sideActive: (0xF9ECEA, 0x283255), card: (0xFFFFFF, 0x232C4C), rule: (0xECDFE0, 0x323C60), rule2: (0xCBC3C6, 0x495374), edge: (0x575D69, 0xB0B7D0), fg: (0x1B2A35, 0xF2EFF3), fg2: (0x575D69, 0xB0B7D0), fg3: (0x797E88, 0x8C94AE), fg4: (0x969AA1, 0x6F7894), signal: (0x24588A, 0x9FC6F2), ok: (0x175A3F, 0x8DE4B4), warn: (0x794400, 0xFFCF7C), fault: (0x95263D, 0xFFADB3),
            accents: ["chat": (0x24588A, 0x9FC6F2), "assistant": (0x17694C, 0x8BDAB4), "code": (0x24588A, 0x9FC6F2), "security": (0xAD2740, 0xFF9EA8), "canvas": (0x8F4406, 0xFFC77F)]),
        "orbit": NextTones(
            bg: (0xFCFAFB, 0x192236), sunk: (0xF5F3F4, 0x1E273B), raise: (0xFFFFFF, 0x232F46), hover: (0xF0EEEF, 0x222B3F), surface2: (0xEBE9EB, 0x252E42), side: (0xEBE2E7, 0x101829), sideHover: (0xE0D7DD, 0x192132), sideActive: (0xF8F2F6, 0x293C57), card: (0xFFFFFF, 0x232F46), rule: (0xD9CFD5, 0x38475E), rule2: (0xBDB4BB, 0x4F5D73), edge: (0x625661, 0xBCCBE0), fg: (0x27212B, 0xF1F4FC), fg2: (0x625661, 0xBCCBE0), fg3: (0x827781, 0x94A2B8), fg4: (0x9D949B, 0x758298), signal: (0x813E60, 0xA6CAFF), ok: (0x175A3F, 0x8DE4B4), warn: (0x794400, 0xFFCF7C), fault: (0x95263D, 0xFFADB3),
            accents: ["chat": (0x813E60, 0xA6CAFF), "assistant": (0x126354, 0x77DEBC), "code": (0x344E9F, 0xB5BAFF), "security": (0x913C22, 0xFFC47D), "canvas": (0x713B89, 0xF4ACE2)]),
        "bindery": NextTones(
            bg: (0xFFFCF3, 0x20231F), sunk: (0xF8F5EC, 0x252824), raise: (0xFFFFFB, 0x2A2F29), hover: (0xF3F0E7, 0x292C27), surface2: (0xEEEBE2, 0x2C2F2B), side: (0xF0EBDD, 0x161915), sideHover: (0xE5E0D2, 0x1F221D), sideActive: (0xE1EADF, 0x304137), card: (0xFFFFFB, 0x2A2F29), rule: (0xDAD5C6, 0x40483E), rule2: (0xBEBAAC, 0x575D53), edge: (0x575B50, 0xC1C8B8), fg: (0x24271F, 0xF4F1E5), fg2: (0x575B50, 0xC1C8B8), fg3: (0x797C71, 0x9AA093), fg4: (0x96988D, 0x7B8176), signal: (0x205C46, 0x97DBB4), ok: (0x175A3F, 0x8DE4B4), warn: (0x794400, 0xFFCF7C), fault: (0x95263D, 0xFFADB3),
            accents: ["chat": (0x205C46, 0x97DBB4), "assistant": (0x66501B, 0xEDD589), "code": (0x2E5281, 0xA6CCF9), "security": (0x903C26, 0xFFB188), "canvas": (0x7F3E60, 0xEDB1D3)]),
        "cyanotype": NextTones(
            bg: (0xF5FAFD, 0x092234), sunk: (0xEDF3F7, 0x0F2739), raise: (0xFFFFFF, 0x103044), hover: (0xE8EFF3, 0x132B3D), surface2: (0xE3EAEF, 0x172F40), side: (0xE1EDF4, 0x061826), sideHover: (0xD5E2EA, 0x0F212F), sideActive: (0xD6E8F6, 0x153E55), card: (0xFFFFFF, 0x103044), rule: (0xC6DAE6, 0x2E5164), rule2: (0xAABFCD, 0x476678), edge: (0x405A70, 0xB2D0E2), fg: (0x122C42, 0xEAF8FF), fg2: (0x405A70, 0xB2D0E2), fg3: (0x657B8E, 0x89A6B9), fg4: (0x8497A6, 0x698598), signal: (0x114F92, 0x80D7FC), ok: (0x175A3F, 0x8DE4B4), warn: (0x794400, 0xFFCF7C), fault: (0x95263D, 0xFFADB3),
            accents: ["chat": (0x114F92, 0x80D7FC), "assistant": (0x00615B, 0x72E5CF), "code": (0x4B449A, 0xBFC4FF), "security": (0x823B27, 0xFFC26E), "canvas": (0x87376D, 0xFAB5DE)]),
        "persimmon": NextTones(
            bg: (0xFFF9F3, 0x281C1D), sunk: (0xF8F2EC, 0x2D2122), raise: (0xFFFDFC, 0x352526), hover: (0xF4EDE7, 0x312525), surface2: (0xF0E8E2, 0x352829), side: (0xF5E6DC, 0x1B1316), sideHover: (0xEBDBD1, 0x241C1E), sideActive: (0xF5DCD1, 0x482C2A), card: (0xFFFDFC, 0x352526), rule: (0xE5CFC1, 0x59403D), rule2: (0xCBB4A8, 0x6F5652), edge: (0x694F47, 0xEBCDC3), fg: (0x37211F, 0xFFF0E5), fg2: (0x694F47, 0xEBCDC3), fg3: (0x88716A, 0xBCA29B), fg4: (0xA38F87, 0x97807B), signal: (0x963820, 0xFFA486), ok: (0x175A3F, 0x8DE4B4), warn: (0x794400, 0xFFCF7C), fault: (0x95263D, 0xFFADB3),
            accents: ["chat": (0x963820, 0xFFA486), "assistant": (0x665016, 0xF3D77A), "code": (0x285770, 0x94D6F7), "security": (0x802F47, 0xFFB1C3), "canvas": (0x713B74, 0xEBC0FC)]),
        "lichen": NextTones(
            bg: (0xF8FAF1, 0x192218), sunk: (0xF1F3EA, 0x1E271D), raise: (0xFFFFF9, 0x253022), hover: (0xECEFE5, 0x222B20), surface2: (0xE7EAE1, 0x252E23), side: (0xE7ECDB, 0x111810), sideHover: (0xDCE1D1, 0x1A2118), sideActive: (0xDDE8CC, 0x34442A), card: (0xFFFFF9, 0x253022), rule: (0xCDD6BD, 0x45523C), rule2: (0xB3BCA5, 0x5B6750), edge: (0x4F5C44, 0xC3D1AF), fg: (0x242D21, 0xEFF5DA), fg2: (0x4F5C44, 0xC3D1AF), fg3: (0x717C67, 0x9AA78A), fg4: (0x8F9885, 0x79856D), signal: (0x416219, 0xC1DF80), ok: (0x175A3F, 0x8DE4B4), warn: (0x794400, 0xFFCF7C), fault: (0x95263D, 0xFFADB3),
            accents: ["chat": (0x416219, 0xC1DF80), "assistant": (0x0E6058, 0x83E2CC), "code": (0x3E507B, 0xADCBFF), "security": (0x873D21, 0xFFB483), "canvas": (0x763F69, 0xEDB3D5)]),
    ]

    /// A custom theme pack's tones (r8 DESIGN 4.11), mapped as web next.css maps --p-* onto the tokens;
    /// nil when it lacks a key the mapping needs in either polarity (the palette table paints then).
    /// shortcut: sRGB mixes and alpha dropped; the web mixes in oklab. Upgrade if packs look off here.
    static func from(_ pack: NativePack) -> NextTones? {
        func pair(_ k: String) -> P? {
            guard let l = pack.colors?.light?[k].flatMap(ThemePack.rgba), let d = pack.colors?.dark?[k].flatMap(ThemePack.rgba) else { return nil }
            return (l.rgb, d.rgb)
        }
        func mix(_ a: P, _ b: P, _ t: Double) -> P { (ThemePack.mix(a.0, b.0, t), ThemePack.mix(a.1, b.1, t)) }
        guard let page = pair("page"), let rail = pair("rail"), let lift = pair("lift"), let sel = pair("sel"),
              let rule = pair("rule"), let ink = pair("ink"), let dim = pair("dim"), let base = pair("base") else { return nil }
        let rule2 = mix(rule, ink, 0.14)
        var accents: [String: P] = [:]
        for m in ["chat", "assistant", "code", "security", "canvas"] { accents[m] = pair(m) ?? base }
        return NextTones(
            bg: page, sunk: mix(page, ink, 0.03), raise: lift, hover: mix(page, ink, 0.05), surface2: mix(page, ink, 0.07),
            side: rail, sideHover: mix(rail, ink, 0.05), sideActive: sel, card: lift, rule: rule, rule2: rule2, edge: dim,
            fg: ink, fg2: dim, fg3: mix(dim, page, 0.22), fg4: mix(dim, page, 0.40), signal: base,
            ok: pair("ok") ?? (0x175A3F, 0x8DE4B4), warn: pair("warn") ?? (0x794400, 0xFFCF7C), fault: pair("fault") ?? (0x95263D, 0xFFADB3),
            accents: accents)
    }

    /// Names in Settings, in NextPrefs.palettes order.
    static let names = ["magenta": "Purple Magenta", "black": "Classic Black", "dusk": "Dusk", "orbit": "Orbit", "bindery": "Paper", "cyanotype": "Sea", "persimmon": "Ember", "lichen": "Lichen"]
}
