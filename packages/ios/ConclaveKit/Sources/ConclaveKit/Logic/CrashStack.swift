import Foundation

/// The crashed thread's top frames from a MetricKit call stack tree (MXCallStackTree
/// jsonRepresentation), as "Conclave+0x1a2b UIKitCore+0x33" so a crash report in the hub's log
/// names where it happened. Offsets are into each binary's text segment, for atos with the dSYM.
public enum CrashStack {
    public static func frames(_ json: Data, limit: Int = 8) -> String {
        guard let root = try? JSONSerialization.jsonObject(with: json) as? [String: Any],
              let stacks = root["callStacks"] as? [[String: Any]] else { return "" }
        let stack = stacks.first { $0["threadAttributed"] as? Bool == true } ?? stacks.first
        var out: [String] = []
        // each frame's callers hang under subFrames; the first one is the next frame down
        var next = (stack?["callStackRootFrames"] as? [[String: Any]])?.first
        while let f = next, out.count < limit {
            let name = (f["binaryName"] as? String) ?? "?"
            let off = (f["offsetIntoBinaryTextSegment"] as? NSNumber)?.uint64Value ?? 0
            out.append(name + "+0x" + String(off, radix: 16))
            next = (f["subFrames"] as? [[String: Any]])?.first
        }
        return out.joined(separator: " ")
    }
}
