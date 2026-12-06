#if DEBUG
import Foundation
import os
import UIKit

/// The live browser for `-mockHub`: s10 used the browser and its tab is open on the hub, so the
/// "Browser open on wholefoodsmarket.com" line shows over its composer. Watch gets a drawn page.
extension MockHub {
    private static let held = OSAllocatedUnfairLock(initialState: false)

    static func browserReply(_ method: String, _ url: URL, _ body: Data?) -> (Int, String)? {
        let p = url.path.split(separator: "/").map(String.init)
        if p == ["api", "sessions", "s10", "messages"], method == "GET" { return (200, browserMessages) }
        guard p.count >= 4, p[0] == "api", p[1] == "browser", p[2] == "sessions" else { return nil }
        let state = { #"{"open":true,"held":\#(held.withLock { $0 }),"url":"https://www.wholefoodsmarket.com/sales-flyer","profile":"default"}"# }
        switch (method, p.count > 4 ? p[4] : "") {
        case ("GET", ""): return (200, state())
        case ("POST", "control"):
            let take = (body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["take"] as? Bool) ?? false
            held.withLock { $0 = take }
            return (200, state())
        case ("GET", "frame"):
            let after = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "after" }?.value
            if (Int(after ?? "0") ?? 0) >= 1 { return (204, "") }
            return (200, #"{"seq":1,"url":"https://www.wholefoodsmarket.com/sales-flyer","width":1280,"height":800,"data":"\#(page)"}"#)
        case ("DELETE", "frame"):
            held.withLock { $0 = false }
            return (200, #"{"ok":true}"#)
        default: return (200, #"{"ok":true}"#)
        }
    }

    /// s10's transcript: two browser calls and the answer.
    static let browserMessages = """
        [
         {"id":"g1","sessionId":"s10","seq":1,"role":"user","content":[{"type":"text","text":"Check this week's Whole Foods deals against my grocery list."}]},
         {"id":"g2","sessionId":"s10","seq":2,"role":"assistant","content":[
           {"type":"tool_use","id":"bw1","name":"browser_navigate","input":{"url":"https://www.wholefoodsmarket.com/sales-flyer"}},
           {"type":"tool_use","id":"bw2","name":"browser_snapshot","input":{}}]},
         {"id":"g3","sessionId":"s10","seq":3,"role":"user","content":[
           {"type":"tool_result","toolUseId":"bw1","content":"Opened the weekly sales flyer"},
           {"type":"tool_result","toolUseId":"bw2","content":"Avocados 4 for $5, salmon $9.99/lb, oat milk 2 for $6"}]},
         {"id":"g4","sessionId":"s10","seq":4,"role":"assistant","content":[{"type":"text","text":"Three items on your list are on sale: avocados (4 for $5), salmon ($9.99/lb) and oat milk (2 for $6)."}]}
        ]
        """

    /// A sales page as the hub's screencast would send it: a JPEG at 1280 by 800, base64.
    private static let page: String = {
        let size = CGSize(width: 1280, height: 800)
        let f = UIGraphicsImageRendererFormat()
        f.scale = 1
        let img = UIGraphicsImageRenderer(size: size, format: f).image { ctx in
            UIColor.white.setFill(); ctx.fill(CGRect(origin: .zero, size: size))
            UIColor(red: 0, green: 0.42, blue: 0.27, alpha: 1).setFill(); ctx.fill(CGRect(x: 0, y: 0, width: 1280, height: 90))
            func text(_ s: String, _ x: CGFloat, _ y: CGFloat, _ pt: CGFloat, _ c: UIColor, bold: Bool = false) {
                (s as NSString).draw(at: CGPoint(x: x, y: y), withAttributes: [.font: UIFont.systemFont(ofSize: pt, weight: bold ? .bold : .regular), .foregroundColor: c])
            }
            text("WHOLE FOODS MARKET", 48, 26, 32, .white, bold: true)
            text("Weekly sales flyer", 48, 130, 44, .black, bold: true)
            text("Prices good Wednesday to Tuesday at your store: Pittsburgh, East Liberty", 48, 190, 22, .darkGray)
            let deals = [("Hass avocados", "4 for $5"), ("Atlantic salmon fillet", "$9.99/lb"), ("Oat milk, 64 oz", "2 for $6"), ("Organic strawberries", "$3.99")]
            for (i, d) in deals.enumerated() {
                let x = CGFloat(48 + i * 300)
                UIColor(white: 0.94, alpha: 1).setFill(); ctx.fill(CGRect(x: x, y: 260, width: 276, height: 220))
                text(d.0, x + 20, 500, 22, .black, bold: true)
                text(d.1, x + 20, 536, 30, UIColor(red: 0.8, green: 0.1, blue: 0.1, alpha: 1), bold: true)
            }
            UIColor(red: 0, green: 0.42, blue: 0.27, alpha: 1).setFill(); ctx.fill(CGRect(x: 48, y: 640, width: 240, height: 60))
            text("Add all to list", 78, 655, 24, .white, bold: true)
        }
        return img.jpegData(compressionQuality: 0.75)?.base64EncodedString() ?? ""
    }()
}
#endif
