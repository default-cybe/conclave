import Foundation
import Testing
@testable import ConclaveKit

// Port of web features/maps/words.ts and core maps/words.ts cases.
struct MapsCardTests {
    @Test func cardFromMetaAndItsWords() throws {
        let place: JSONValue = ["id": "p", "name": "Fabrica", "lat": 1, "lng": 2, "rating": 4.6, "ratings": 1203, "openNow": true, "price": 2,
                                "mapsUrl": "m", "directionsUrl": "d", "distanceMeters": 350]
        let places = ToolResultBlock(toolUseId: "a", meta: ["maps": ["kind": "places", "links": "google", "places": [place]]])
        let c = try #require(Maps.card(places))
        #expect(Maps.openWords(c) == "Open in Google Maps")
        #expect(Maps.facts(c.places![0]).map(\.text) == ["4.6 stars (1,203)", "Open now", "$$"])
        #expect(Maps.line("PlaceSearch", ["query": "coffee"], c) == "Found 1 place for coffee")
        // an empty list, an error and an unknown kind draw nothing
        #expect(Maps.card(ToolResultBlock(meta: ["maps": ["kind": "places", "places": []]])) == nil)
        #expect(Maps.card(ToolResultBlock(isError: true, meta: places.meta)) == nil)
        #expect(Maps.line("PlaceSearch", ["type": "coffee_shop"], nil) == "No places found for coffee shop")

        let route: JSONValue = ["id": "r", "from": ["label": "Home", "lat": 0, "lng": 0], "to": ["label": "Café Linde", "lat": 0, "lng": 0],
                                "mode": "transit", "durationSec": 1440, "distanceMeters": 5100, "departText": "17:36", "arriveText": "18:00",
                                "leaveByText": "17:36", "summary": "via A100", "trafficSec": 300, "directionsUrl": "d"]
        let r = try #require(Maps.card(ToolResultBlock(meta: ["maps": ["kind": "route", "route": route]]))?.route)
        #expect(Maps.headline(r) == "24 min by transit")
        #expect(Maps.times(r) == "Leave by 17:36, arrive 18:00")
        #expect(Maps.where_(r) == "Home to Café Linde, 5.1 km")
        #expect(Maps.extra(r) == "Via A100. Traffic adds 5 min.")
    }

    @Test func durationAndDistance() {
        #expect(Maps.duration(20) == "1 min")
        #expect(Maps.duration(3600) == "1 h")
        #expect(Maps.duration(3900) == "1 h 5 min")
        #expect(Maps.distance(849) == "850 m")
        #expect(Maps.distance(5000) == "5 km")
        #expect(Maps.distance(120_400) == "120 km")
    }
}
