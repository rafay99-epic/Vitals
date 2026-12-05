import Foundation
import VitalsCore

@MainActor
@Observable
final class SleepBlockersModel {
    private(set) var blockers: [SleepBlocker]?

    func watch() async {
        for await next in Power.sleepBlockers() { blockers = next }
    }
}
