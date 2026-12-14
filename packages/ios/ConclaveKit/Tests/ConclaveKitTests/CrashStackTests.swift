import Foundation
import Testing
@testable import ConclaveKit

// CrashStack: the crashed thread's top frames from a MetricKit call stack tree, short enough for a log field.
struct CrashStackTests {
    private let tree = #"""
    {"callStackPerThread":true,"callStacks":[
      {"threadAttributed":false,"callStackRootFrames":[{"binaryName":"libsystem_kernel.dylib","offsetIntoBinaryTextSegment":10}]},
      {"threadAttributed":true,"callStackRootFrames":[{"binaryName":"libswiftCore.dylib","offsetIntoBinaryTextSegment":4660,
        "subFrames":[{"binaryName":"Conclave","offsetIntoBinaryTextSegment":255,
          "subFrames":[{"binaryName":"Speech","offsetIntoBinaryTextSegment":16}]}]}]}
    ]}
    """#

    @Test func walksTheAttributedThreadTopDown() {
        #expect(CrashStack.frames(Data(tree.utf8)) == "libswiftCore.dylib+0x1234 Conclave+0xff Speech+0x10")
    }

    @Test func stopsAtTheLimit() {
        #expect(CrashStack.frames(Data(tree.utf8), limit: 2) == "libswiftCore.dylib+0x1234 Conclave+0xff")
    }

    @Test func eightFramesFitTheLogField() {
        var frame = #"{"binaryName":"Conclave","offsetIntoBinaryTextSegment":4294967295}"#
        for _ in 0..<12 { frame = #"{"binaryName":"Conclave","offsetIntoBinaryTextSegment":4294967295,"subFrames":["# + frame + "]}" }
        let deep = #"{"callStacks":[{"threadAttributed":true,"callStackRootFrames":["# + frame + "]}]}"
        let s = CrashStack.frames(Data(deep.utf8))
        #expect(s.split(separator: " ").count == 8)
        // ClientLogs cuts string fields at 200
        #expect(s.count <= 200)
    }

    @Test func badJsonGivesNothing() {
        #expect(CrashStack.frames(Data("not json".utf8)) == "")
        #expect(CrashStack.frames(Data("{}".utf8)) == "")
    }
}
