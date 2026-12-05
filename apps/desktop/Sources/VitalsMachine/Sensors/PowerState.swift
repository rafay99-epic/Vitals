import Foundation
import IOKit.ps

package enum PowerState {
    package static func isOnBattery() -> Bool {
        guard let snapshot = IOPSCopyPowerSourcesInfo()?.takeRetainedValue() else { return false }
        guard let raw = IOPSGetProvidingPowerSourceType(snapshot) else { return false }
        return raw.takeUnretainedValue() as String == (kIOPSBatteryPowerValue as String)
    }
}

package enum PowerThrottle {
    package static let minimumInterval: Double = 0.5
    package static let lowPowerFloor: Double = 10

    package static let batteryCeiling: Double = 5

    package static func interval(base: Double, isOnBattery: Bool, isLowPowerMode: Bool, reduceOnBattery: Bool) -> Double {
        if isLowPowerMode { return max(base, lowPowerFloor) }
        if isOnBattery && reduceOnBattery { return min(max(base * 2, minimumInterval), batteryCeiling) }
        return max(base, minimumInterval)
    }
}
