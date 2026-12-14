import ConclaveKit
import SwiftUI

/// Settings > Appearance, this device (web settings/app.tsx): text size of the conversation with a
/// preview line, density and logos.
struct AppearanceRows: View {
    @Binding var textSize: String
    @Binding var density: String
    @Binding var logos: String

    var body: some View {
        CardRow(label: "Text size", detail: "Replies, your messages, tool rows and code. The rest of the app stays as it is.", below: true) {
            VStack(alignment: .leading, spacing: 8) {
                Segmented(options: AppearanceWords.textSizes, selection: $textSize, id: "text-size")
                Text("A reply reads at this size.").font(.sans(15)).foregroundStyle(Tone.fg)
                    .modifier(TypeSteps(steps: AppearanceWords.textSteps(textSize)))
            }
        }
        CardRow(label: "Density", detail: "Compact makes the text of the whole app a step smaller.", below: true) {
            Segmented(options: [("comfortable", "Comfortable"), ("compact", "Compact")], selection: $density, id: "density")
        }
        CardRow(label: "Logos", detail: "Brand colors where the model or provider is the subject of a row.", below: true) {
            HStack(spacing: 10) {
                Segmented(options: [("brand", "Brand colors"), ("mono", "One color")], selection: $logos, id: "logos")
                HStack(spacing: 5) {
                    ForEach(["anthropic", "openai", "google", "zai", "deepseek", "qwen"], id: \.self) { k in
                        MakerLogo(key: k).frame(width: 16, height: 16).foregroundStyle(Tone.fg2)
                    }
                }
                .accessibilityHidden(true)
            }
        }
    }
}

/// Dynamic Type a number of steps from the size around it: Text size in the transcript, Density at the root.
struct TypeSteps: ViewModifier {
    let steps: Int
    @Environment(\.dynamicTypeSize) private var size

    func body(content: Content) -> some View {
        let all = DynamicTypeSize.allCases
        let i = all.firstIndex(of: size) ?? 0
        content.dynamicTypeSize(all[min(max(i + steps, 0), all.count - 1)])
    }
}
