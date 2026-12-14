import ConclaveKit
import SwiftUI
import UIKit
import WebKit

/// A maps call in a chat (web MapsLine, Android MapsCards): one quiet line, "Found 3 places for coffee",
/// and under it the card: places with Open in Maps and Directions, a route with leave-by, or the map picture.
struct MapsLine: View {
    let use: ToolUseBlock
    let result: ToolResultBlock?
    let running: Bool
    let client: ConclaveClient
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let compact = Metrics(sizeClass).compact
        let card = Maps.card(result)
        VStack(alignment: .leading, spacing: 6) {
            if let result, result.isError {
                Text(Maps.failed(use.name)).font(.sans(compact ? 13.5 : 12.5)).foregroundStyle(Tone.fault)
                Text(result.text).font(.sans(13)).foregroundStyle(Tone.fg2).lineLimit(4)
            } else {
                Text(running && result == nil ? Maps.working(use.name) : Maps.line(use.name, use.input, card))
                    .font(.sans(compact ? 13.5 : 12.5)).foregroundStyle(Tone.fg3)
                if let card { MapsCardView(card: card, client: client) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("maps-line")
    }
}

struct MapsCardView: View {
    let card: MapsCard
    let client: ConclaveClient

    var body: some View {
        Group {
            if let places = card.places, card.kind == "places" {
                box {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(places.enumerated()), id: \.element.id) { i, p in
                            if i > 0 { Rectangle().fill(Tone.rule).frame(height: 1) }
                            PlaceRow(place: p, open: Maps.openWords(card))
                        }
                        if let a = card.attribution { Attribution(text: a).padding(.horizontal, 14).padding(.vertical, 6) }
                    }
                }
            } else if let r = card.route {
                box { RouteBox(route: r, open: Maps.openWords(card), attribution: card.attribution) }
            } else if let img = card.image {
                MapPicture(image: img, client: client)
            }
        }
        .frame(maxWidth: 560, alignment: .leading)
        .accessibilityIdentifier("maps-card-\(card.kind)")
    }

    private func box(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .background(Tone.raise, in: RoundedRectangle(cornerRadius: Radius.r2))
            .overlay(RoundedRectangle(cornerRadius: Radius.r2).stroke(Tone.rule2, lineWidth: 1))
    }
}

private struct PlaceRow: View {
    let place: PlaceCard
    let open: String
    @Environment(\.openURL) private var openURL

    var body: some View {
        let facts = Maps.facts(place)
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(place.name).font(.sans(14, .medium)).foregroundStyle(Tone.fg).lineLimit(1)
                Spacer(minLength: 0)
                if let d = place.distanceMeters {
                    Text(Maps.distance(d)).font(.sans(12)).monospacedDigit().foregroundStyle(Tone.fg3)
                }
            }
            if !facts.isEmpty { factsLine(facts) }
            if let a = place.address { Text(a).font(.sans(12.5)).foregroundStyle(Tone.fg3) }
            HStack(spacing: 8) {
                Button(open) { go(place.mapsUrl) }.buttonStyle(CVButton(look: .outline, height: 28, size: 12.5))
                Button("Directions") { go(place.directionsUrl) }.buttonStyle(CVButton(look: .quiet, height: 28, size: 12.5))
            }
            .padding(.top, 8)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
    }

    /// "4.6 stars (1,203), open now, $$": open in green, closed dimmed.
    private func factsLine(_ facts: [Maps.Fact]) -> some View {
        var line = AttributedString()
        for (i, f) in facts.enumerated() {
            if i > 0 { line += AttributedString(", ") }
            let words: String = i > 0 ? f.text.prefix(1).lowercased() + String(f.text.dropFirst()) : f.text
            var part = AttributedString(words)
            part.foregroundColor = f.tone == "ok" ? Tone.ok : f.tone == "dim" ? Tone.fg3 : Tone.fg2
            line += part
        }
        return Text(line).font(.sans(12.5))
    }

    private func go(_ s: String) { if let u = URL(string: s) { openURL(u) } }
}

private struct RouteBox: View {
    let route: RouteCard
    let open: String
    let attribution: String?
    @Environment(\.openURL) private var openURL

    var body: some View {
        let extra = Maps.extra(route)
        VStack(alignment: .leading, spacing: 2) {
            Text(Maps.headline(route)).font(.sans(17, .semibold)).foregroundStyle(Tone.fg).lineLimit(1)
            Text(Maps.times(route)).font(.sans(13.5, route.leaveByText != nil ? .medium : .regular))
                .foregroundStyle(route.leaveByText != nil ? Tone.fg : Tone.fg2).padding(.top, 2)
            Text(Maps.where_(route)).font(.sans(12.5)).foregroundStyle(Tone.fg3)
            if !extra.isEmpty { Text(extra).font(.sans(12.5)).foregroundStyle(Tone.fg3) }
            Button(open) { if let u = URL(string: route.directionsUrl) { openURL(u) } }
                .buttonStyle(CVButton(look: .outline, height: 28, size: 12.5))
                .padding(.top, 8)
            if let attribution { Attribution(text: attribution).padding(.top, 6) }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The OpenStreetMap credit, a link to its copyright page.
private struct Attribution: View {
    let text: String
    var body: some View {
        Link(text, destination: URL(string: "https://www.openstreetmap.org/copyright")!)
            .font(.sans(11.5)).foregroundStyle(Tone.fg3)
    }
}

/// The map picture from the hub, with its alt text under it. A PNG draws as an image; an SVG
/// (OpenStreetMap tiles the hub drew) in a WebKit view with scripts off and no taps.
private struct MapPicture: View {
    let image: MapImageCard
    let client: ConclaveClient
    @State private var png: UIImage?
    @State private var svg: String?
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ZStack {
                Tone.sunk
                if let png {
                    Image(uiImage: png).resizable().scaledToFill()
                } else if let svg {
                    SVGView(svg: svg)
                } else if let error {
                    Text("Could not load the map. \(error)").font(.sans(13)).foregroundStyle(Tone.fg3)
                        .multilineTextAlignment(.center).padding(16)
                }
            }
            .aspectRatio(max(image.width, 1) / max(image.height, 1), contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: Radius.r2))
            .overlay(RoundedRectangle(cornerRadius: Radius.r2).stroke(Tone.rule2, lineWidth: 1))
            .accessibilityElement()
            .accessibilityLabel(image.alt)
            .accessibilityAddTraits(.isImage)
            Text(image.alt).font(.sans(12)).foregroundStyle(Tone.fg3).lineLimit(1)
        }
        .task(id: image.id) { await load() }
    }

    private func load() async {
        do {
            let (data, type) = try await client.mapImage(image.id)
            if type?.contains("svg") == true || data.prefix(5) == Data("<svg ".utf8) {
                svg = String(decoding: data, as: UTF8.self)
            } else if let ui = UIImage(data: data) {
                png = ui
            } else {
                error = "The hub sent something that is not a picture."
            }
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// An SVG drawn by WebKit: no scripts, no network (the tiles are inline), no taps.
private struct SVGView: UIViewRepresentable {
    let svg: String

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let web = WKWebView(frame: .zero, configuration: config)
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.isScrollEnabled = false
        web.isUserInteractionEnabled = false
        let page = "<html><head><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><style>html,body{margin:0}svg{display:block;width:100%;height:auto}</style></head><body>\(svg)</body></html>"
        web.loadHTMLString(page, baseURL: nil)
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}
}
