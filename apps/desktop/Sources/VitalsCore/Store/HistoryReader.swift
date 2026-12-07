import Foundation
import VitalsMachine

package struct HistorySample: Identifiable, Codable {
    package let time: Date
    package let avgTemp: Double
    package let hottestTemp: Double
    package let gpuTemp: Double?
    package let fanRPM: Double?
    package let cpuUsage: Double
    package let memoryGB: Double
    package let thermalState: String
    package let batteryPercent: Double?
    package let gpuUsage: Double?
    package let gpuMemoryGB: Double?
    package let netInBps: Double?
    package let netOutBps: Double?
    package let diskReadBps: Double?
    package let diskWriteBps: Double?
    package let socWatts: Double?
    package let batteryWatts: Double?
    package var id: Date { time }

    package init(time: Date, avgTemp: Double, hottestTemp: Double, gpuTemp: Double? = nil, fanRPM: Double? = nil, cpuUsage: Double, memoryGB: Double, thermalState: String, batteryPercent: Double? = nil, gpuUsage: Double? = nil, gpuMemoryGB: Double? = nil, netInBps: Double? = nil, netOutBps: Double? = nil, diskReadBps: Double? = nil, diskWriteBps: Double? = nil, socWatts: Double? = nil, batteryWatts: Double? = nil) {
        self.time = time
        self.avgTemp = avgTemp
        self.hottestTemp = hottestTemp
        self.gpuTemp = gpuTemp
        self.fanRPM = fanRPM
        self.cpuUsage = cpuUsage
        self.memoryGB = memoryGB
        self.thermalState = thermalState
        self.batteryPercent = batteryPercent
        self.gpuUsage = gpuUsage
        self.gpuMemoryGB = gpuMemoryGB
        self.netInBps = netInBps
        self.netOutBps = netOutBps
        self.diskReadBps = diskReadBps
        self.diskWriteBps = diskWriteBps
        self.socWatts = socWatts
        self.batteryWatts = batteryWatts
    }
}

package enum HistoryRange: String, CaseIterable, Identifiable {
    case hour, day, week, all
    package var id: String { rawValue }

    package var label: String {
        switch self {
        case .hour: return "Hour"
        case .day:  return "Day"
        case .week: return "Week"
        case .all:  return "All"
        }
    }

    package var seconds: TimeInterval? {
        switch self {
        case .hour: return 3600
        case .day:  return 86_400
        case .week: return 604_800
        case .all:  return nil
        }
    }
}

package enum HistoryReader {
    package static func load(range: HistoryRange, now: Date, maxPoints: Int = 600) -> [HistorySample] {
        let raw = HistoryDatabase.shared.samples(range: range, now: now, maxPoints: maxPoints)
        return raw.thinned(to: maxPoints)
    }
}

extension Array {
    package func thinned(to maxCount: Int) -> [Element] {
        guard count > maxCount, maxCount > 1 else { return self }
        let stride = Double(count - 1) / Double(maxCount - 1)
        return (0..<maxCount).map { self[Int((Double($0) * stride).rounded())] }
    }
}

extension Array where Element == Sample {
    package func bucketed(to maxCount: Int, span: TimeInterval) -> [Element] {
        guard count > maxCount, maxCount > 1, span > 0 else { return self }
        let width = span / Double(maxCount)
        var kept: [Element] = []
        kept.reserveCapacity(maxCount + 1)
        var lastBucket: Int?
        for sample in self {
            let bucket = Int((sample.time.timeIntervalSince1970 / width).rounded(.down))
            if bucket == lastBucket, !kept.isEmpty {
                kept[kept.count - 1] = sample
            } else {
                kept.append(sample)
                lastBucket = bucket
            }
        }
        return kept
    }
}
