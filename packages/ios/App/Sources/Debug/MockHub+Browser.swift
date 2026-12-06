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
        if p.count >= 4, p[0] == "api", p[1] == "sessions", p[3] == "preview" { return previewReply(method, p.count > 4 ? p[4] : "") }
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
            if p[3] == "s2" { return (200, #"{"seq":1,"url":"http://localhost:5173/login","width":1440,"height":900,"data":"\#(loginPage)"}"#) }
            return (200, #"{"seq":1,"url":"https://www.wholefoodsmarket.com/sales-flyer","width":1280,"height":800,"data":"\#(page)"}"#)
        case ("DELETE", "frame"):
            held.withLock { $0 = false }
            return (200, #"{"ok":true}"#)
        default: return (200, #"{"ok":true}"#)
        }
    }

    /// s2's Preview: the web app on its dev server, two console lines, and a pick of the passkey button.
    static func previewReply(_ method: String, _ what: String) -> (Int, String) {
        let state = #"{"running":true,"name":"web","url":"http://localhost:5173/login","targets":[{"name":"web","url":"http://localhost:5173"}],"logs":2,"server":"running"}"#
        switch (method, what) {
        case ("GET", ""), ("POST", "start"): return (200, state)
        case ("POST", "stop"): return (200, #"{"running":false,"targets":[],"logs":0}"#)
        case ("GET", "logs"):
            return (200, #"{"entries":[{"seq":1,"at":0,"kind":"console","level":"warning","text":"[vite] connected."},{"seq":2,"at":0,"kind":"response","text":"POST /api/auth/passkey 500","url":"http://localhost:5173/api/auth/passkey","status":500}]}"#)
        case ("POST", "pick"):
            return (200, #"{"pick":{"selector":"form > button.passkey","source":"src/auth/Login.tsx:58","components":["PasskeyButton","LoginForm"],"url":"http://localhost:5173/login","rect":{"x":560,"y":390,"width":320,"height":56}},"image":"\#(passkeyCrop)","text":"<untrusted_web_content>button: Sign in with passkey</untrusted_web_content>"}"#)
        default: return (200, #"{"ok":true}"#)
        }
    }

    private static func drawn(_ size: CGSize, _ draw: (UIGraphicsImageRendererContext) -> Void) -> String {
        let f = UIGraphicsImageRendererFormat()
        f.scale = 1
        return UIGraphicsImageRenderer(size: size, format: f).image(actions: draw).jpegData(compressionQuality: 0.8)?.base64EncodedString() ?? ""
    }

    private static func passkeyButton(_ ctx: UIGraphicsImageRendererContext, _ r: CGRect) {
        UIColor(white: 0.1, alpha: 1).setFill(); UIBezierPath(roundedRect: r, cornerRadius: 8).fill()
        ("Sign in with passkey" as NSString).draw(at: CGPoint(x: r.minX + 70, y: r.minY + 16), withAttributes: [.font: UIFont.systemFont(ofSize: 20, weight: .semibold), .foregroundColor: UIColor.white])
    }

    /// The app's login page at 1440 by 900.
    private static let loginPage: String = drawn(CGSize(width: 1440, height: 900)) { ctx in
        UIColor(white: 0.97, alpha: 1).setFill(); ctx.fill(CGRect(x: 0, y: 0, width: 1440, height: 900))
        UIColor.white.setFill(); UIBezierPath(roundedRect: CGRect(x: 520, y: 180, width: 400, height: 420), cornerRadius: 14).fill()
        let title: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 30, weight: .bold), .foregroundColor: UIColor.black]
        ("Sign in to Acme" as NSString).draw(at: CGPoint(x: 560, y: 220), withAttributes: title)
        for (i, label) in ["Email", "Password"].enumerated() {
            let y = CGFloat(290 + i * 50)
            UIColor(white: 0.93, alpha: 1).setFill(); UIBezierPath(roundedRect: CGRect(x: 560, y: y, width: 320, height: 40), cornerRadius: 6).fill()
            (label as NSString).draw(at: CGPoint(x: 574, y: y + 10), withAttributes: [.font: UIFont.systemFont(ofSize: 17), .foregroundColor: UIColor.gray])
        }
        passkeyButton(ctx, CGRect(x: 560, y: 390, width: 320, height: 56))
        ("Forgot password?" as NSString).draw(at: CGPoint(x: 650, y: 480), withAttributes: [.font: UIFont.systemFont(ofSize: 16), .foregroundColor: UIColor.systemBlue])
    }

    private static let passkeyCrop: String = drawn(CGSize(width: 320, height: 56)) { ctx in passkeyButton(ctx, CGRect(x: 0, y: 0, width: 320, height: 56)) }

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
