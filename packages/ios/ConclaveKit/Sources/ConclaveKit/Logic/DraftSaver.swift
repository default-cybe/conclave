import Foundation

/// Saves a panel's draft as it changes (the mode setup panel): each new value goes once, after the
/// write before it is done, so the last one sent is the one that stays. It compares with what it sent
/// last, not with the session, which still shows the old value while a PATCH is on its way: turning a
/// switch on and off again quickly must still send the off.
@MainActor
public final class DraftSaver<Value: Equatable & Sendable> {
    public private(set) var sent: Value
    private var last: Task<Void, Never>?

    public init(_ sent: Value) { self.sent = sent }

    /// Nil when `value` is what was sent last.
    @discardableResult
    public func save(_ value: Value, _ write: @escaping @Sendable @MainActor (Value) async -> Void) -> Task<Void, Never>? {
        guard value != sent else { return nil }
        sent = value
        let before = last
        let t = Task { @MainActor in
            await before?.value
            await write(value)
        }
        last = t
        return t
    }
}
