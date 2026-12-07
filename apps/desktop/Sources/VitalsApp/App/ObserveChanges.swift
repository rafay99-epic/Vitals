import Observation

@MainActor
func observeChanges<T: Equatable>(of value: @escaping @MainActor () -> T,
                                  _ action: @escaping @MainActor (T) -> Void) {
    ChangeObserver(value: value, action: action).track()
}

@MainActor
private final class ChangeObserver<T: Equatable> {
    private let value: @MainActor () -> T
    private let action: @MainActor (T) -> Void
    private var last: T

    init(value: @escaping @MainActor () -> T, action: @escaping @MainActor (T) -> Void) {
        self.value = value
        self.action = action
        last = value()
    }

    func track() {
        withObservationTracking { _ = value() } onChange: {
            Task { @MainActor in self.fire() }
        }
    }

    private func fire() {
        let new = value()
        track()
        guard new != last else { return }
        last = new
        action(new)
    }
}
