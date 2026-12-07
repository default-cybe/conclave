import ConclaveKit
import SwiftUI
import UIKit

/// A watch call in a chat (web WatchLine and WatchCards.tsx): one quiet line, "Found 12 items", and
/// under it the items as tiles (photo, price, title, place) with "Watch this daily" while the offer
/// stands, or the card of a watch made here with Open the watch.
struct WatchLine: View {
    let use: ToolUseBlock
    let result: ToolResultBlock?
    let transcript: Transcript
    let busy: Bool
    let client: ConclaveClient
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let compact = Metrics(sizeClass).compact
        let card = WatchCards.card(result)
        VStack(alignment: .leading, spacing: 6) {
            if let result, result.isError {
                Text(WatchCards.failed(use.name)).font(.sans(compact ? 13.5 : 12.5)).foregroundStyle(Tone.fault)
                Text(result.text).font(.sans(13)).foregroundStyle(Tone.fg2).lineLimit(4)
            } else {
                Text(WatchCards.line(use.name, use.input, card)).font(.sans(compact ? 13.5 : 12.5)).foregroundStyle(Tone.fg3)
                if let card, card.kind == "created" {
                    WatchCreatedCard(card: card, client: client)
                } else if let card {
                    WatchItemsCard(card: card, offer: card.offer && !WatchCards.made(transcript.toolResults), busy: busy,
                                   sessionId: transcript.sessionId, client: client)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain) // else the id below replaces the buttons' own ids
        .accessibilityIdentifier("watch-line")
    }
}

private struct WatchItemsCard: View {
    let card: WatchCard
    let offer: Bool
    let busy: Bool
    let sessionId: String
    let client: ConclaveClient
    @State private var all = false
    @State private var sent = false
    @Environment(ChatModel.self) private var chat
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.openURL) private var openURL

    var body: some View {
        let compact = Metrics(sizeClass).compact
        let shown = all ? card.items : Array(card.items.prefix(WatchCards.first))
        let cols = Array(repeating: GridItem(.flexible(), spacing: 12, alignment: .top), count: compact ? 2 : 3)
        VStack(alignment: .leading, spacing: 12) {
            LazyVGrid(columns: cols, alignment: .leading, spacing: 14) {
                ForEach(shown) { tile($0) }
            }
            HStack(spacing: 8) {
                if offer {
                    Button("Watch this daily") { Task { await watchDaily() } }
                        .buttonStyle(CVButton(look: .solid, height: 28, size: 12.5))
                        .disabled(busy || sent)
                        .fixedSize() // the phone cut it to "Watch this…"; Open the search wraps instead
                        .accessibilityIdentifier("watch-daily")
                }
                if card.items.count > WatchCards.first {
                    Button(all ? "Show fewer" : "Show all \(card.items.count)") { all.toggle() }
                        .buttonStyle(CVButton(look: .quiet, height: 28, size: 12.5))
                }
                Spacer(minLength: 0)
                if let s = card.source, let u = URL(string: s) {
                    Button { openURL(u) } label: { Label("Open the search", systemImage: "arrow.up.right") }
                        .font(.sans(compact ? 13 : 12)).foregroundStyle(Tone.fg3).buttonStyle(.plain)
                }
            }
        }
        .padding(12)
        .frame(maxWidth: 640, alignment: .leading)
        .background(Tone.raise, in: RoundedRectangle(cornerRadius: Radius.r2))
        .overlay(RoundedRectangle(cornerRadius: Radius.r2).stroke(Tone.rule2, lineWidth: 1))
        .accessibilityElement(children: .contain) // else this id replaces Watch this daily's own (run 47656476355)
        .accessibilityIdentifier("watch-card-items")
    }

    private func tile(_ i: WatchCardItem) -> some View {
        let compact = Metrics(sizeClass).compact
        let price = WatchCards.price(i.price, text: i.priceText, currency: card.currency)
        let facts = WatchCards.facts(i)
        return Button { if let s = i.url, let u = URL(string: s) { openURL(u) } } label: {
            VStack(alignment: .leading, spacing: 2) {
                ItemPhoto(item: i, routineId: card.routineId, sessionId: sessionId, client: client)
                Text(price).font(.sans(14, .medium)).foregroundStyle(Tone.fg).padding(.top, 4)
                Text(i.title).font(.sans(compact ? 13.5 : 12.5)).foregroundStyle(Tone.fg2).lineLimit(2).multilineTextAlignment(.leading)
                if !facts.isEmpty { Text(facts).font(.sans(compact ? 13 : 12)).foregroundStyle(Tone.fg3).lineLimit(1) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(i.title), \(price)")
    }

    /// Answers the assistant's offer, queued when a turn runs (web sendTo).
    private func watchDaily() async {
        sent = true
        do {
            _ = try await client.send(sessionId, SendInput(text: WatchCards.daily))
        } catch {
            sent = false
            chat.sendError = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

/// An item's photo at 4:3 through the hub: the watch's copy, or the one this chat reported. Dimmed when sold or gone.
private struct ItemPhoto: View {
    let item: WatchCardItem
    let routineId: String?
    let sessionId: String
    let client: ConclaveClient
    @State private var image: UIImage?

    var body: some View {
        Color.clear
            .aspectRatio(4 / 3, contentMode: .fit)
            .overlay {
                ZStack {
                    Tone.sunk
                    if let image {
                        Image(uiImage: image).resizable().scaledToFill()
                    } else {
                        Image(systemName: "photo").foregroundStyle(Tone.fg4)
                    }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: Radius.r1))
            .opacity(item.status == "sold" || item.status == "gone" ? 0.5 : 1)
            .task(id: item.id) { await load() }
            .accessibilityHidden(true)
    }

    private func load() async {
        guard item.photo, image == nil else { return }
        let data: Data?
        if let routineId {
            data = try? await client.watchImage(routineId, itemId: item.id)
        } else {
            data = try? await client.chatItemImage(sessionId, itemId: item.id)
        }
        if let data { image = UIImage(data: data) }
    }
}

/// A watch made from this chat: its name, when it runs, and its page.
private struct WatchCreatedCard: View {
    let card: WatchCard
    let client: ConclaveClient
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(card.name ?? "Watch").font(.sans(14, .medium)).foregroundStyle(Tone.fg)
            Text(WatchCards.created(card)).font(.sans(13.5)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
            Button("Open the watch") { open = true }
                .buttonStyle(CVButton(look: .outline, height: 28, size: 12.5))
                .padding(.top, 6)
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .frame(maxWidth: 560, alignment: .leading)
        .background(Tone.raise, in: RoundedRectangle(cornerRadius: Radius.r2))
        .overlay(RoundedRectangle(cornerRadius: Radius.r2).stroke(Tone.rule2, lineWidth: 1))
        .sheet(isPresented: $open) {
            if let id = card.routineId { WatchView(client: client, routineId: id, name: card.name ?? "Watch") }
        }
        .accessibilityIdentifier("watch-card-created")
    }
}

/// The pictures of a stretch of work as thumbnails outside the fold (web ToolImages, Android ThumbRow).
/// A tap opens the media viewer.
struct ToolThumbRow: View {
    let thumbs: [ToolPictures.Thumb]
    let client: ConclaveClient
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let compact = Metrics(sizeClass).compact
        let size = compact ? CGSize(width: 164, height: 104) : CGSize(width: 152, height: 96)
        if !thumbs.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 8) {
                    ForEach(Array(thumbs.enumerated()), id: \.offset) { _, t in
                        VStack(alignment: .leading, spacing: 4) {
                            PictureView(media: t.media, client: client, box: size)
                            if let c = t.caption {
                                Text(c).font(.sans(compact ? 13 : 12)).foregroundStyle(Tone.fg3).lineLimit(1).frame(width: size.width, alignment: .leading)
                            }
                        }
                    }
                }
            }
            .scrollClipDisabled()
            .accessibilityIdentifier("tool-thumbs")
        }
    }
}
