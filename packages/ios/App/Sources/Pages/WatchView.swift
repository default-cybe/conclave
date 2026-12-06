import ConclaveKit
import SwiftUI

/// A watch's items (web features/watches WatchPage): one line on how many are listed and what the last
/// run changed, the filter chips (All, New, Price changes, Still there, Gone), then each item with its
/// photo (through the hub), price (the old one struck when it moved), state word, title, place and
/// fields, when it was first seen, and a link to the listing.
struct WatchView: View {
    let client: ConclaveClient
    let routineId: String
    let name: String
    @State private var d: WatchDetail?
    @State private var error: String?
    @State private var filter = "all"
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let error { ErrorBox(message: "Could not load the watch. " + error) { Task { await load() } } }
                    if let d {
                        Text(WatchWords.line(d.count, d.last, now: now)).font(.sans(13)).foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                        Segmented(options: WatchWords.filters, selection: $filter).fixedSize()
                        let shown = d.items.filter { WatchWords.matches($0, filter) }
                        if shown.isEmpty { EmptyLine(text: "Nothing here.") }
                        LazyVStack(spacing: 0) {
                            ForEach(shown) { i in
                                item(i, currency: d.spec.currency, now: now)
                                Rectangle().fill(Tone.rule).frame(height: 1)
                            }
                        }
                        .panel(Tone.raise, radius: Radius.r3, border: Tone.rule)
                    } else if error == nil {
                        LoadingLine(text: "Reading the items")
                    }
                }
                .padding(20).frame(maxWidth: 820).frame(maxWidth: .infinity)
            }
            .background(Tone.bg.ignoresSafeArea())
            .navigationTitle(name).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .refreshable { await load() }
            .task { await load() }
        }
    }

    private func item(_ i: WatchItem, currency: String?, now: Int64) -> some View {
        let price: String? = WatchWords.price(i.price, text: i.priceText, currency: currency)
        let was: String? = WatchWords.was(i).flatMap { WatchWords.price($0, text: nil, currency: currency) }
        let fields: String = i.fields.sorted { $0.key < $1.key }.map { "\($0.key) \($0.value)" }.joined(separator: ", ")
        return HStack(alignment: .top, spacing: 12) {
            WatchPhoto(client: client, routineId: routineId, item: i)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    if let price { Text(price).font(.sans(15, .semibold)).foregroundStyle(i.present ? Tone.fg : Tone.fg3) }
                    if let was { Text(was).font(.sans(13)).foregroundStyle(Tone.fg3).strikethrough() }
                    if let w = WatchWords.markWord(i) { Text(w).font(.sans(12, .medium)).foregroundStyle(w == "Price down" || w == "New" ? Tone.ok : Tone.fg3) }
                }
                Text(i.title).font(.sans(14)).foregroundStyle(Tone.fg).lineLimit(2)
                if let l = i.location, !l.isEmpty { Text(l).font(.sans(12.5)).foregroundStyle(Tone.fg3) }
                if !fields.isEmpty { Text(fields).font(.sans(12.5)).foregroundStyle(Tone.fg3).lineLimit(2) }
                Text("First seen \(AppWords.ago(i.firstSeen, now: now))").font(.sans(12)).foregroundStyle(Tone.fg4)
                if let u = i.url, let url = URL(string: u) { Link("Open the listing", destination: url).font(.sans(12.5, .medium)).foregroundStyle(Tone.signal) }
            }
            Spacer(minLength: 0)
        }
        .padding(12)
    }

    private func load() async {
        do {
            d = try await client.watch(routineId)
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = (error as? ConclaveAPIError)?.message ?? error.localizedDescription
        }
    }
}

/// An item's photo, read through the hub once; a grey square while it loads or when there is none.
private struct WatchPhoto: View {
    let client: ConclaveClient
    let routineId: String
    let item: WatchItem
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            Tone.sunk
            if let image { Image(uiImage: image).resizable().scaledToFill() } else { Image(systemName: "photo").foregroundStyle(Tone.fg4) }
        }
        .frame(width: 72, height: 72).clipShape(RoundedRectangle(cornerRadius: Radius.r2))
        .task(id: item.id) {
            guard item.image != nil, image == nil, let data = try? await client.watchImage(routineId, itemId: item.id) else { return }
            image = UIImage(data: data)
        }
        .accessibilityHidden(true)
    }
}
