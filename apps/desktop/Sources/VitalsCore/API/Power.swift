import Foundation
import VitalsMachine

package typealias SleepBlocker = VitalsMachine.SleepBlocker
package typealias PowerThrottle = VitalsMachine.PowerThrottle

package enum Power {
    package static func isOnBattery() -> Bool { PowerState.isOnBattery() }

    package static func sleepBlockers(every interval: Duration = .seconds(5)) -> AsyncStream<[SleepBlocker]> {
        AsyncStream { continuation in
            let task = Task.detached(priority: .utility) {
                while !Task.isCancelled {
                    continuation.yield(PowerAssertions.blockers())
                    try? await Task.sleep(for: interval)
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}
