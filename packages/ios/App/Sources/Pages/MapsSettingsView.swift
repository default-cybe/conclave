import ConclaveKit
import SwiftUI

/// Settings > Maps (web settings/maps.tsx): the provider and its Test, the Google key (kept on the hub,
/// never shown again), OpenStreetMap's contact email and servers, home, travel mode, which app links
/// open, and the daily cap with today's count. A member sees their own key, home, mode, links and cap;
/// the provider and the OpenStreetMap servers are the owner's.
struct MapsSettingsView: View {
    let hub: HubModel
    @State private var s: MapsSettings?
    @State private var error: String?
    @State private var key = ""
    @State private var busy: String?
    @State private var test: MapsTestResult?
    @State private var line: String?

    private var member: Bool { hub.me?.isMember == true }

    var body: some View {
        Page(title: "Maps", sub: "Places, directions and maps in chats and the day plan") {
            if let error { ErrorBox(message: error) { Task { await load() } } }
            if let line { Text(line).font(.sans(12.5)).foregroundStyle(Tone.fg2) }
            if let s { content(s) } else if error == nil { LoadingLine(text: "Reading the maps settings") }
        }
        .task { await load() }
    }

    @ViewBuilder private func content(_ s: MapsSettings) -> some View {
        CardSection(title: "Provider", note: member ? "Places, directions and maps in your chats come from Google Maps, on your own key. The hub owner's key is never used for you." : "Google Maps has ratings, opening hours, public transport and traffic, and needs a key with billing. OpenStreetMap needs no key and has none of those.") {
            if !member {
                CardRow(label: "Provider", detail: s.chosen == nil ? "Now \(s.provider == "google" ? "Google Maps, because a key is set" : "OpenStreetMap, because no Google key is set")." : "Chosen here.", below: true) {
                    Segmented(options: [("google", "Google Maps"), ("osm", "OpenStreetMap")], selection: Binding(get: { s.provider }, set: { v in Task { await patch("provider", ["provider": .string(v)]) } }))
                }
            }
            CardRow(label: "Test", detail: "One small call to each service the provider uses. It counts toward the daily cap.") {
                Button(busy == "test" ? "Testing" : "Test") { Task { await runTest() } }.buttonStyle(CVButton(look: .outline, height: 32)).disabled(busy != nil)
            }
            if let test {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(test.steps, id: \.api) { st in
                        let message: String = st.ok ? st.message.replacingOccurrences(of: "Works. ", with: "") : st.message
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(st.ok ? "Works" : "Failed").foregroundStyle(st.ok ? Tone.ok : Tone.fault)
                            Text("\(st.name). \(message)").foregroundStyle(Tone.fg2).fixedSize(horizontal: false, vertical: true)
                        }
                        .font(.sans(13))
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .accessibilityElement(children: .combine).accessibilityLabel("Test results")
            }
        }
        CardSection(title: member ? "Your Google Maps key" : "Google Maps key", note: "The key stays on the hub. Apps get only results and pictures, never the key, and tools never see it.") {
            VStack(alignment: .leading, spacing: 8) {
                Text("Key").font(.sans(14)).foregroundStyle(Tone.fg)
                Text(MapsWords.keyLine(s, member: member)).font(.sans(12)).foregroundStyle(Tone.fg3)
                HStack(spacing: 8) {
                    SecureField(s.google.keySet ? "Paste a new key" : "AIza...", text: $key)
                        .font(.mono(13)).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .padding(.horizontal, 10).frame(height: 34).panel(Tone.sunk, radius: Radius.r2, border: Tone.rule2)
                        .accessibilityLabel("Google Maps API key")
                    Button(busy == "key" ? "Saving" : "Save") { Task { if await call("key", { try await hub.client.setMapsKey(key.trimmingCharacters(in: .whitespaces)) }) { key = "" } } }
                        .buttonStyle(CVButton(look: .solid, height: 34)).disabled(key.trimmingCharacters(in: .whitespaces).isEmpty || busy != nil)
                    if s.google.keySet, s.google.keyFrom != "env" {
                        Button(busy == "rmkey" ? "Removing" : "Remove") { Task { _ = await call("rmkey", { try await hub.client.setMapsKey(nil) }) } }
                            .buttonStyle(CVButton(look: .quietFault, height: 34)).disabled(busy != nil)
                    }
                }
                Text("Set up a key: in the Google Cloud console pick a project, turn on billing with a budget alert, enable Places API (New), Routes, Geocoding, Maps Static and Time Zone, then create an API key restricted to those five and paste it here.")
                    .font(.sans(12)).foregroundStyle(Tone.fg3).fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
        }
        if !member {
            CardSection(title: "OpenStreetMap", note: s.osm.publicServers ? "The public servers are run by volunteers for light use. The OSRM demo routes cars only, so walking and cycling times come from the distance." : "Your own servers.") {
                TextRow(label: "Contact email", help: "The public servers ask every app for a way to reach whoever runs it. Your own servers do not need it.", placeholder: "you@example.org", mono: false, saved: s.osm.email ?? "") { v in
                    await patch("email", ["osm": .object(["email": v.isEmpty ? .null : .string(v)])])
                }
                TextRow(label: "Nominatim URL", help: "Searches.", placeholder: "https://nominatim.openstreetmap.org", mono: true, saved: s.osm.nominatimUrl) { v in await patch("servers", ["osm": .object(["nominatimUrl": v.isEmpty ? .null : .string(v)])]) }
                TextRow(label: "OSRM URL", help: "Routes.", placeholder: "https://router.project-osrm.org", mono: true, saved: s.osm.osrmUrl) { v in await patch("servers", ["osm": .object(["osrmUrl": v.isEmpty ? .null : .string(v)])]) }
                TextRow(label: "Tile URL", help: "Maps drawn on the hub; tiles are kept a week.", placeholder: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", mono: true, saved: s.osm.tileUrl) { v in await patch("servers", ["osm": .object(["tileUrl": v.isEmpty ? .null : .string(v)])]) }
            }
        }
        CardSection(title: "Travel") {
            TextRow(label: "Home", help: homeHelp(s),
                    placeholder: "Street 1, City", mono: false, saved: s.home?.address ?? "") { v in await patch("home", ["home": v.isEmpty ? .null : .string(v)]) }
            CardRow(label: "Travel mode", detail: "What directions and leave-by times use unless you say otherwise.") {
                Segmented(options: [("walk", "Walk"), ("transit", "Transit"), ("drive", "Drive"), ("bicycle", "Bicycle")], selection: Binding(get: { s.mode }, set: { v in Task { await patch("mode", ["mode": .string(v)]) } }))
            }
            CardRow(label: "Links open in", detail: "The app the Open and Directions buttons on cards open.") {
                Segmented(options: [("google", "Google Maps"), ("apple", "Apple Maps")], selection: Binding(get: { s.links }, set: { v in Task { await patch("links", ["links": .string(v)]) } }))
            }
        }
        CardSection(title: "Limit") {
            NumberRow(label: "Daily cap", unit: "calls", help: member ? "Calls on your key per day. Cached answers do not count. 0 turns maps off." : "Calls to the provider per day across the hub. Cached answers do not count. 0 turns maps off.", saved: Double(s.dailyCap)) { v in
                guard v >= 0, v <= 999_999 else { return }
                await patch("cap", ["dailyCap": .number(v.rounded())])
            }
            CardRow("Today", MapsWords.today(s))
        }
    }

    /// "Found: 40.4416, -79.9425, America/New_York. Directions start here."
    private func homeHelp(_ s: MapsSettings) -> String {
        guard let h = s.home else { return "An address, or \"lat,lng\". Directions start here, and leave-by times count from here." }
        let at: String = String(format: "%.4f, %.4f", h.lat, h.lng)
        let zone: String = h.zone.map { ", " + $0 } ?? ""
        return "Found: \(at)\(zone). Directions start here, and leave-by times count from here."
    }

    private func load() async {
        do {
            s = try await hub.client.mapsSettings()
            error = nil
        } catch {
            if error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            self.error = "Could not load the maps settings. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }

    private func patch(_ what: String, _ p: JSONObject) async { _ = await call(what) { try await hub.client.setMapsSettings(p) } }

    @discardableResult
    private func call(_ what: String, _ op: () async throws -> MapsSettings) async -> Bool {
        busy = what
        defer { busy = nil }
        do {
            s = try await op()
            line = nil
            return true
        } catch {
            line = "Could not save. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
            return false
        }
    }

    private func runTest() async {
        busy = "test"
        defer { busy = nil }
        test = nil
        do {
            test = try await hub.client.testMaps()
            s = try await hub.client.mapsSettings()
        } catch {
            line = "The test did not run. " + ((error as? ConclaveAPIError)?.message ?? error.localizedDescription)
        }
    }
}
