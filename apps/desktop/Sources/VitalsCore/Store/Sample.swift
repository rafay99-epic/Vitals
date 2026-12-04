import Foundation

/// One logged reading: what History charts and the history database store.
/// Optional fields are nil when the Mac had no reading, never 0.
package struct Sample: Identifiable, Sendable {
    package let id: Date
    package let time: Date
    package let averageCPU: Double
    package let hottestCPU: Double
    package let gpu: Double?
    package let gpuUsage: Double?        // GPU busy %, nil when no GPU reading
    package let usage: Double
    package let memoryUsed: Double       // bytes
    package let swapUsed: Double         // bytes
    package let batteryPercent: Double?  // charge %, nil when no battery
    package let totalWatts: Double?      // SoC package power, nil until the 2nd sample
    package let batteryWatts: Double?    // signed: + charging, − draining; nil off battery
    package let netInPerSec: Double?     // bytes/s, nil until the 2nd sample
    package let netOutPerSec: Double?    // bytes/s, nil until the 2nd sample
    package let diskReadPerSec: Double?  // bytes/s, nil until the 2nd sample
    package let diskWritePerSec: Double? // bytes/s, nil until the 2nd sample

    package init(
        id: Date, time: Date, averageCPU: Double, hottestCPU: Double, gpu: Double?, gpuUsage: Double?,
        usage: Double, memoryUsed: Double, swapUsed: Double, batteryPercent: Double?, totalWatts: Double?,
        batteryWatts: Double?, netInPerSec: Double?, netOutPerSec: Double?, diskReadPerSec: Double?,
        diskWritePerSec: Double?
    ) {
        self.id = id
        self.time = time
        self.averageCPU = averageCPU
        self.hottestCPU = hottestCPU
        self.gpu = gpu
        self.gpuUsage = gpuUsage
        self.usage = usage
        self.memoryUsed = memoryUsed
        self.swapUsed = swapUsed
        self.batteryPercent = batteryPercent
        self.totalWatts = totalWatts
        self.batteryWatts = batteryWatts
        self.netInPerSec = netInPerSec
        self.netOutPerSec = netOutPerSec
        self.diskReadPerSec = diskReadPerSec
        self.diskWritePerSec = diskWritePerSec
    }
}

extension Array where Element == Sample {
    /// Whether any sample carries a reading for `series`. Charts and metric
    /// tabs hide a series this Mac never reported.
    package func hasReading(_ series: KeyPath<Sample, Double?>) -> Bool {
        contains { $0[keyPath: series] != nil }
    }
}
