import ConclaveKit
import SwiftUI

/// The pet (CHAT-AND-MOTION 1.11), as the web's Pet.tsx and Android's ui/motion/Pet.kt: a soft dome
/// with a curl on top, two dot eyes, a mouth and one stubby arm for a prop, on its own shadow. The face
/// and prop say the state. It breathes while idle, thinking or waiting; with Reduce Motion it holds
/// the key pose. Decorative: say the state in words next to it. On the 32x24 grid of the web's SVG.
struct PetView: View {
    var pose: Pets.Pose = .idle
    /// Width in points (the height is 3/4 of it).
    var size: CGFloat = 24
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        let live = !reduce && [.idle, .thinking, .waiting].contains(pose)
        TimelineView(.animation(paused: !live)) { ctx in
            let t = ctx.date.timeIntervalSinceReferenceDate
            // one breath per 4.375 s (motion Loop.BREATH)
            let breath = live ? 1 + 0.03 * sin(t / 4.375 * 2 * .pi) : 1
            Canvas { g, _ in
                g.scaleBy(x: size / 32, y: size / 32)
                draw(&g, breath: breath)
            }
        }
        .frame(width: size, height: size * 3 / 4)
        .accessibilityHidden(true)
    }

    private func line(_ w: CGFloat) -> StrokeStyle { StrokeStyle(lineWidth: w, lineCap: .round, lineJoin: .round) }

    private func draw(_ g: inout GraphicsContext, breath: Double) {
        let ink = Tone.fg2
        g.stroke(Path { $0.move(to: .init(x: 6.5, y: 23)); $0.addLine(to: .init(x: 21.5, y: 23)) }, with: .color(ink.opacity(0.2)), style: line(1))
        var b = g
        // the breath: the body rises and falls from its seat
        b.translateBy(x: 14, y: 20.5)
        b.scaleBy(x: 1, y: breath)
        b.translateBy(x: -14, y: -20.5)
        b.stroke(Self.curl, with: .color(pose == .thinking ? Tone.signal : ink), style: line(1.4))
        b.fill(Self.body, with: .color(ink.opacity(0.08)))
        b.stroke(Self.body, with: .color(ink), style: line(1.5))
        b.stroke(Self.feet, with: .color(ink), style: line(1.5))
        eyes(&b, ink)
        mouth(&b, ink)
        prop(&g, ink)
    }

    private static let body = Path { p in
        p.move(to: .init(x: 8.2, y: 20.5))
        p.addCurve(to: .init(x: 4, y: 16.3), control1: .init(x: 5.3, y: 20.5), control2: .init(x: 4, y: 18.9))
        p.addCurve(to: .init(x: 14, y: 5), control1: .init(x: 4, y: 10), control2: .init(x: 8.5, y: 5))
        p.addCurve(to: .init(x: 24, y: 16.3), control1: .init(x: 19.5, y: 5), control2: .init(x: 24, y: 10))
        p.addCurve(to: .init(x: 19.8, y: 20.5), control1: .init(x: 24, y: 18.9), control2: .init(x: 22.7, y: 20.5))
        p.closeSubpath()
    }
    private static let curl = Path { p in
        p.move(to: .init(x: 14, y: 5))
        p.addCurve(to: .init(x: 16, y: 2.1), control1: .init(x: 13.5, y: 3.3), control2: .init(x: 14.6, y: 1.9))
        p.addCurve(to: .init(x: 16.1, y: 4.2), control1: .init(x: 17.3, y: 2.3), control2: .init(x: 17.4, y: 3.9))
    }
    private static let feet = Path { p in
        p.move(to: .init(x: 9.2, y: 21.7)); p.addLine(to: .init(x: 11.4, y: 21.7))
        p.move(to: .init(x: 16.6, y: 21.7)); p.addLine(to: .init(x: 18.8, y: 21.7))
    }
    private static let eyeX: [CGFloat] = [11, 17]
    private static let eyeY: CGFloat = 12.6
    private static let shoulder = CGPoint(x: 23.3, y: 14.6)

    /// Where the eyes look, per pose (the web's .p-look).
    private var look: CGSize {
        switch pose {
        case .thinking: CGSize(width: 0.6, height: -0.8)
        case .researching: CGSize(width: 0.7, height: 0)
        case .building: CGSize(width: 0.6, height: 0.5)
        case .testing: CGSize(width: 0.7, height: -0.3)
        case .waiting: CGSize(width: 0.5, height: -0.8)
        case .failed: CGSize(width: 0, height: 0.6)
        default: .zero
        }
    }

    private func eyes(_ g: inout GraphicsContext, _ ink: Color) {
        let y = Self.eyeY
        switch pose {
        case .parked, .done:
            // shut asleep, ^^ when done
            let p = Path { p in
                for x in Self.eyeX {
                    if pose == .parked {
                        p.move(to: .init(x: x - 1.4, y: y)); p.addQuadCurve(to: .init(x: x + 1.4, y: y), control: .init(x: x, y: y + 1.2))
                    } else {
                        p.move(to: .init(x: x - 1.4, y: y + 0.7)); p.addLine(to: .init(x: x, y: y - 0.8)); p.addLine(to: .init(x: x + 1.4, y: y + 0.7))
                    }
                }
            }
            g.stroke(p, with: .color(ink), style: line(1.25))
        default:
            for x in Self.eyeX {
                let c = CGPoint(x: x + look.width, y: y + look.height)
                g.fill(Path(ellipseIn: CGRect(x: c.x - 1.45, y: c.y - 1.45, width: 2.9, height: 2.9)), with: .color(ink))
                g.fill(Path(ellipseIn: CGRect(x: c.x + 0.05, y: c.y - 1, width: 0.9, height: 0.9)), with: .color(Tone.bg))
            }
        }
    }

    private func mouth(_ g: inout GraphicsContext, _ ink: Color) {
        if pose == .waiting {
            g.stroke(Path(ellipseIn: CGRect(x: 13.25, y: 15.45, width: 1.5, height: 1.5)), with: .color(ink), style: line(1.25))
            return
        }
        // (start, control, end) of the web's quadratic mouths; a straight one has its control on the line
        let m: (CGFloat, CGFloat, CGFloat, CGFloat, CGFloat, CGFloat) = switch pose {
        case .idle: (13, 15.7, 14, 16.6, 15, 15.7)
        case .thinking: (13.5, 16.1, 14, 16.1, 14.5, 16.1)
        case .researching, .testing: (13.2, 15.9, 14, 16.4, 14.8, 15.9)
        case .building: (13.1, 16, 14, 16, 14.9, 16)
        case .reviewing: (13.3, 16.1, 14, 16.1, 14.7, 16.1)
        case .parked: (13.6, 16.2, 14, 16.2, 14.4, 16.2)
        case .done: (12.3, 15.4, 14, 17.6, 15.7, 15.4)
        case .failed: (12.7, 16.9, 14, 15.7, 15.3, 16.9)
        case .waiting: (0, 0, 0, 0, 0, 0)
        }
        let p = Path { p in p.move(to: .init(x: m.0, y: m.1)); p.addQuadCurve(to: .init(x: m.4, y: m.5), control: .init(x: m.2, y: m.3)) }
        g.stroke(p, with: .color(pose == .failed ? Tone.fault : ink), style: line(1.25))
    }

    private func prop(_ g: inout GraphicsContext, _ ink: Color) {
        let s = Self.shoulder
        func arm(_ x: CGFloat, _ y: CGFloat) -> Path { Path { $0.move(to: s); $0.addLine(to: .init(x: x, y: y)) } }
        switch pose {
        case .researching:
            g.stroke(arm(25.7, 12.3), with: .color(ink), style: line(1.5))
            g.stroke(Path(ellipseIn: CGRect(x: 25.2, y: 8.1, width: 4.6, height: 4.6)), with: .color(ink), style: line(1.1))
        case .building:
            g.stroke(arm(26.2, 11.6), with: .color(ink), style: line(1.5))
            g.stroke(Path { $0.move(to: .init(x: 25, y: 10.3)); $0.addLine(to: .init(x: 27.6, y: 12.9)) }, with: .color(ink), style: line(1.1))
            for y: CGFloat in [15, 17.8] {
                g.stroke(Path(roundedRect: CGRect(x: 27.5, y: y, width: 2.6, height: 2.6), cornerRadius: 0.4), with: .color(ink), style: line(1))
            }
        case .testing:
            let p = Path { p in
                for y: CGFloat in [5.5, 10, 14.5] {
                    p.move(to: .init(x: 26.6, y: y)); p.addLine(to: .init(x: 27.8, y: y + 1.2)); p.addLine(to: .init(x: 30.1, y: y - 1.5))
                }
            }
            g.stroke(p, with: .color(Tone.ok), style: line(1.25))
        case .reviewing:
            let y = Self.eyeY
            var p = Path()
            for x in Self.eyeX { p.addEllipse(in: CGRect(x: x - 2.5, y: y - 2.5, width: 5, height: 5)) }
            p.move(to: .init(x: 13.5, y: y)); p.addQuadCurve(to: .init(x: 14.5, y: y), control: .init(x: 14, y: y - 0.6))
            g.stroke(p, with: .color(ink), style: line(1.1))
        case .waiting:
            g.stroke(Path { $0.move(to: s); $0.addCurve(to: .init(x: 26.2, y: 8.2), control1: .init(x: 25.2, y: 13.4), control2: .init(x: 26.3, y: 11)) },
                     with: .color(Tone.warn), style: line(1.5))
            g.fill(Path(ellipseIn: CGRect(x: 25.1, y: 5.9, width: 2.2, height: 2.2)), with: .color(Tone.warn))
        default: break
        }
    }
}
