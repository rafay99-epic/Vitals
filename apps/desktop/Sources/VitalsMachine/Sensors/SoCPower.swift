import Foundation
import PrivateSensors

package struct PowerSnapshot: Equatable {
    package let cpuWatts: Double
    package let gpuWatts: Double
    package let aneWatts: Double

    package var total: Double { cpuWatts + gpuWatts + aneWatts }

    package init(cpuWatts: Double, gpuWatts: Double, aneWatts: Double) {
        self.cpuWatts = cpuWatts
        self.gpuWatts = gpuWatts
        self.aneWatts = aneWatts
    }
}

package final class SoCPowerSampler {
    private let handle: UnsafeMutableRawPointer?

    package init() {
        handle = vitals_socpower_create()
    }

    deinit {
        vitals_socpower_destroy(handle)
    }

    package func sample() -> PowerSnapshot? {
        guard let handle else { return nil }
        var out = VitalsSoCPower()
        guard vitals_socpower_sample(handle, &out) != 0 else { return nil }
        let snapshot = PowerSnapshot(cpuWatts: out.cpu_watts, gpuWatts: out.gpu_watts, aneWatts: out.ane_watts)

        guard snapshot.total > 0 else {
            Log.noticeOnce(.sensors, key: "socpower-stalled", "IOReport energy counters aren't advancing; power readings unavailable")
            return nil
        }
        return snapshot
    }
}
