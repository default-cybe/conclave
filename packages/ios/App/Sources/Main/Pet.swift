import ConclaveKit
import SwiftUI

/// The pet (CHAT-AND-MOTION 1.11), the SwiftUI side of web Pet.tsx and Android motion/Pet.kt: a dome
/// with the knot's curl on top, dot eyes, a mouth and one arm for a prop, on its own shadow, drawn on
/// the web's 32x24 grid. It breathes and blinks while idle, thinking or waiting, and the signal light
/// runs round the body while it thinks; with Reduce Motion it holds the key pose. Decorative: say the
/// state in words next to it.
struct Pet: View {
    var pose: PetPose = .idle
    var size: CGFloat = 24
    @Environment(\.accessibilityReduceMotion) private var reduced

    private var live: Bool { pose == .idle || pose == .thinking || pose == .waiting }

    var body: some View {
        Group {
            if reduced || !live {
                frame(0)
            } else {
                TimelineView(.animation) { ctx in frame(ctx.date.timeIntervalSinceReferenceDate) }
            }
        }
        .frame(width: size, height: size * 3 / 4)
        .accessibilityHidden(true)
    }

    private func frame(_ t: Double) -> some View {
        Canvas { g, _ in
            g.scaleBy(x: size / 32, y: size / 32)
            let ink = GraphicsContext.Shading.color(Tone.fg2)
            g.stroke(Self.line(6.5, 23, 21.5, 23), with: .color(Tone.fg2.opacity(0.2)), style: Self.round(1))
            // the breath, from the seat (web LOOP_BREATH 3.2 s)
            let breath = t == 0 ? 1 : 1 + 0.03 * sin(t / 3.2 * 2 * .pi)
            var b = g
            b.concatenate(CGAffineTransform(translationX: 14, y: 20.5).scaledBy(x: 1, y: breath).translatedBy(x: -14, y: -20.5))
            b.stroke(Self.curl, with: pose == .thinking ? .color(Tone.signal) : ink, style: Self.round(1.4))
            b.fill(Self.dome, with: .color(Tone.fg2.opacity(0.08)))
            b.stroke(Self.dome, with: ink, style: Self.round(1.5))
            if pose == .thinking, t > 0 {
                let head = t.truncatingRemainder(dividingBy: 2.4) / 2.4
                b.stroke(Self.dome.trimmedPath(from: max(0, head - 0.18), to: head), with: .color(Tone.signal), style: Self.round(1.5))
            }
            b.stroke(Self.line(9.2, 21.7, 11.4, 21.7), with: ink, style: Self.round(1.5))
            b.stroke(Self.line(16.6, 21.7, 18.8, 21.7), with: ink, style: Self.round(1.5))
            eyes(b, blink: t > 0 && t.truncatingRemainder(dividingBy: 3.2) < 0.14)
            mouth(b)
            prop(g)
        }
    }

    private func eyes(_ g: GraphicsContext, blink: Bool) {
        let look: CGPoint = switch pose {
        case .thinking: CGPoint(x: 0.6, y: -0.8)
        case .researching: CGPoint(x: 0.7, y: 0)
        case .building: CGPoint(x: 0.6, y: 0.5)
        case .testing: CGPoint(x: 0.7, y: -0.3)
        case .waiting: CGPoint(x: 0.5, y: -0.8)
        case .failed: CGPoint(x: 0, y: 0.6)
        default: .zero
        }
        for x in [11.0, 17.0] {
            let c = CGPoint(x: x + look.x, y: 12.6 + look.y)
            if pose == .parked {
                // shut asleep
                var p = Path()
                p.move(to: CGPoint(x: x - 1.4, y: 12.6)); p.addQuadCurve(to: CGPoint(x: x + 1.4, y: 12.6), control: CGPoint(x: x, y: 13.8))
                g.stroke(p, with: .color(Tone.fg2), style: Self.round(1.25))
            } else if pose == .done {
                // ^^
                var p = Path()
                p.move(to: CGPoint(x: x - 1.4, y: 13.3)); p.addLine(to: CGPoint(x: x, y: 11.8)); p.addLine(to: CGPoint(x: x + 1.4, y: 13.3))
                g.stroke(p, with: .color(Tone.fg2), style: Self.round(1.25))
            } else if blink {
                g.stroke(Self.line(c.x - 1.3, c.y, c.x + 1.3, c.y), with: .color(Tone.fg2), style: Self.round(1.25))
            } else {
                g.fill(Path(ellipseIn: CGRect(x: c.x - 1.45, y: c.y - 1.45, width: 2.9, height: 2.9)), with: .color(Tone.fg2))
            }
        }
    }

    private func mouth(_ g: GraphicsContext) {
        if pose == .waiting {
            g.stroke(Path(ellipseIn: CGRect(x: 13.25, y: 15.45, width: 1.5, height: 1.5)), with: .color(Tone.fg2), style: Self.round(1.25))
            return
        }
        var p = Path()
        switch pose {
        case .idle, .researching, .testing, .done:
            p.move(to: CGPoint(x: 13, y: 15.7)); p.addQuadCurve(to: CGPoint(x: 15, y: 15.7), control: CGPoint(x: 14, y: 16.6))
        case .failed:
            p.move(to: CGPoint(x: 12.7, y: 16.9)); p.addQuadCurve(to: CGPoint(x: 15.3, y: 16.9), control: CGPoint(x: 14, y: 15.7))
        default:
            p = Self.line(13.4, 16.1, 14.6, 16.1)
        }
        g.stroke(p, with: .color(pose == .failed ? Tone.fault : Tone.fg2), style: Self.round(1.25))
    }

    /// One prop per job, beside the body, from the shoulder at 23.3, 14.6.
    private func prop(_ g: GraphicsContext) {
        let ink = GraphicsContext.Shading.color(Tone.fg2)
        switch pose {
        case .researching:
            g.stroke(Self.line(23.3, 14.6, 25.7, 12.3), with: ink, style: Self.round(1.5))
            g.stroke(Path(ellipseIn: CGRect(x: 25.2, y: 8.1, width: 4.6, height: 4.6)), with: ink, style: Self.round(1.1))
        case .building:
            g.stroke(Self.line(23.3, 14.6, 26.2, 11.6), with: ink, style: Self.round(1.5))
            g.stroke(Self.line(25, 10.3, 27.6, 12.9), with: ink, style: Self.round(1.1))
            g.stroke(Path(roundedRect: CGRect(x: 27.5, y: 17.8, width: 2.6, height: 2.6), cornerRadius: 0.4), with: ink, style: Self.round(1))
            g.stroke(Path(roundedRect: CGRect(x: 27.5, y: 15, width: 2.6, height: 2.6), cornerRadius: 0.4), with: ink, style: Self.round(1))
        case .testing:
            for y in [5.5, 10, 14.5] {
                var p = Path()
                p.move(to: CGPoint(x: 26.6, y: y)); p.addLine(to: CGPoint(x: 27.8, y: y + 1.2)); p.addLine(to: CGPoint(x: 30.1, y: y - 1.5))
                g.stroke(p, with: .color(Tone.ok), style: Self.round(1.25))
            }
        case .reviewing:
            for x in [11.0, 17.0] {
                g.stroke(Path(ellipseIn: CGRect(x: x - 2.5, y: 10.1, width: 5, height: 5)), with: ink, style: Self.round(1.1))
            }
            // the glasses' bridge
            var bridge = Path()
            bridge.move(to: CGPoint(x: 13.5, y: 12.6)); bridge.addQuadCurve(to: CGPoint(x: 14.5, y: 12.6), control: CGPoint(x: 14, y: 12))
            g.stroke(bridge, with: ink, style: Self.round(1.1))
        case .waiting:
            var arm = Path()
            arm.move(to: CGPoint(x: 23.3, y: 14.6))
            arm.addCurve(to: CGPoint(x: 26.2, y: 8.2), control1: CGPoint(x: 25.2, y: 13.4), control2: CGPoint(x: 26.3, y: 11))
            g.stroke(arm, with: .color(Tone.warn), style: Self.round(1.5))
            g.fill(Path(ellipseIn: CGRect(x: 25.1, y: 5.9, width: 2.2, height: 2.2)), with: .color(Tone.warn))
        default:
            break
        }
    }

    /// web PET_BODY: "M8.2 20.5C5.3 20.5 4 18.9 4 16.3C4 10 8.5 5 14 5C19.5 5 24 10 24 16.3C24 18.9 22.7 20.5 19.8 20.5Z"
    private static let dome: Path = {
        var p = Path()
        p.move(to: CGPoint(x: 8.2, y: 20.5))
        p.addCurve(to: CGPoint(x: 4, y: 16.3), control1: CGPoint(x: 5.3, y: 20.5), control2: CGPoint(x: 4, y: 18.9))
        p.addCurve(to: CGPoint(x: 14, y: 5), control1: CGPoint(x: 4, y: 10), control2: CGPoint(x: 8.5, y: 5))
        p.addCurve(to: CGPoint(x: 24, y: 16.3), control1: CGPoint(x: 19.5, y: 5), control2: CGPoint(x: 24, y: 10))
        p.addCurve(to: CGPoint(x: 19.8, y: 20.5), control1: CGPoint(x: 24, y: 18.9), control2: CGPoint(x: 22.7, y: 20.5))
        p.closeSubpath()
        return p
    }()

    /// web PET_CURL: "M14 5C13.5 3.3 14.6 1.9 16 2.1C17.3 2.3 17.4 3.9 16.1 4.2"
    private static let curl: Path = {
        var p = Path()
        p.move(to: CGPoint(x: 14, y: 5))
        p.addCurve(to: CGPoint(x: 16, y: 2.1), control1: CGPoint(x: 13.5, y: 3.3), control2: CGPoint(x: 14.6, y: 1.9))
        p.addCurve(to: CGPoint(x: 16.1, y: 4.2), control1: CGPoint(x: 17.3, y: 2.3), control2: CGPoint(x: 17.4, y: 3.9))
        return p
    }()

    private static func line(_ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: x1, y: y1))
        p.addLine(to: CGPoint(x: x2, y: y2))
        return p
    }

    private static func round(_ w: CGFloat) -> StrokeStyle { StrokeStyle(lineWidth: w, lineCap: .round, lineJoin: .round) }
}
