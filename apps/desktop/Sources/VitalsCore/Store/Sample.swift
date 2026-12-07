import Foundation

package struct Sample: Identifiable, Sendable {
    package let id: Date
    package let time: Date
    package let averageCPU: Double
    package let hottestCPU: Double
    package let gpu: Double?
    package let gpuUsage: Double?
    package let usage: Double
    package let memoryUsed: Double
    package let swapUsed: Double
    package let batteryPercent: Double?
    package let totalWatts: Double?
    package let batteryWatts: Double?
    package let netInPerSec: Double?
    package let netOutPerSec: Double?
    package let diskReadPerSec: Double?
    package let diskWritePerSec: Double?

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
    package func hasReading(_ series: KeyPath<Sample, Double?>) -> Bool {
        contains { $0[keyPath: series] != nil }
    }
}
