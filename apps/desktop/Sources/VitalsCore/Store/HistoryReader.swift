import Foundation
import VitalsMachine

/// One row of logged history. Mirrors `HistoryDatabase.Entry`. Optionals are
/// readings that weren't available when the row was written (a missing
/// subsystem, or a column added after the row was logged).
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
    package let netInBps: Double?    // network download, bytes/s
    package let netOutBps: Double?   // network upload, bytes/s
    package let diskReadBps: Double?  // disk read, bytes/s
    package let diskWriteBps: Double? // disk write, bytes/s
    package let socWatts: Double?     // system-on-chip package watts
    package let batteryWatts: Double? // battery load watts (signed)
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

/// Time windows the History tab can zoom to.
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

    /// Window length, or nil for "everything logged".
    package var seconds: TimeInterval? {
        switch self {
        case .hour: return 3600
        case .day:  return 86_400
        case .week: return 604_800
        case .all:  return nil
        }
    }
}

/// Reads logged history back for the History section. Blocking (a SQLite range
/// query), so always call it off the main thread.
package enum HistoryReader {
    /// Samples within `range`, oldest→newest. The database thins coarsely; this
    /// applies the exact down-sample to `maxPoints` (keeping first + last).
    package static func load(range: HistoryRange, now: Date, maxPoints: Int = 600) -> [HistorySample] {
        let raw = HistoryDatabase.shared.samples(range: range, now: now, maxPoints: maxPoints)
        return raw.thinned(to: maxPoints)
    }

    /// Shared with `HistoryExport`.
    package static let isoFormatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()
}

/// Writes the logged history into the data home's `exports/` folder. Blocking,
/// so call it off the main thread.
package enum HistoryExport {
    /// The CSV header. New columns only ever append at the end, so older
    /// exports keep the same positions.
    package static let csvHeader = "timestamp,avg_cpu_temp_c,hottest_cpu_temp_c,gpu_temp_c,fan_rpm,cpu_usage_pct,memory_used_gb,thermal_state,battery_pct,gpu_usage_pct,gpu_mem_used_gb,net_in_bps,net_out_bps,disk_read_bps,disk_write_bps,soc_watts,battery_watts\n"

    /// Writes every row as CSV, streamed so a year of history never sits in
    /// memory. Nil if nothing is logged yet.
    package static func csv() -> URL? {
        guard let destination = prepareDestination(extension: "csv") else { return nil }
        let fm = FileManager.default
        guard fm.createFile(atPath: destination.path, contents: csvHeader.data(using: .utf8)),
              let handle = try? FileHandle(forWritingTo: destination) else {
            Log.notice(.history, "history CSV export failed to open the destination")
            return nil
        }
        defer { try? handle.close() }
        _ = try? handle.seekToEnd()

        var wroteAny = false
        HistoryDatabase.shared.forEachSample { sample in
            if let data = csvLine(sample).data(using: .utf8) {
                try? handle.write(contentsOf: data)
                wroteAny = true
            }
        }
        guard wroteAny else {
            try? fm.removeItem(at: destination)   // no empty file
            return nil
        }
        return destination
    }

    /// One CSV row.
    private static func csvLine(_ s: HistorySample) -> String {
        let fields: [String] = [
            HistoryReader.isoFormatter.string(from: s.time),
            String(format: "%.1f", s.avgTemp),
            String(format: "%.1f", s.hottestTemp),
            s.gpuTemp.map { String(format: "%.1f", $0) } ?? "",
            s.fanRPM.map { String(format: "%.0f", $0) } ?? "",
            String(format: "%.1f", s.cpuUsage),
            String(format: "%.2f", s.memoryGB),
            s.thermalState,
            s.batteryPercent.map { String(format: "%.0f", $0) } ?? "",
            s.gpuUsage.map { String(format: "%.1f", $0) } ?? "",
            s.gpuMemoryGB.map { String(format: "%.2f", $0) } ?? "",
            s.netInBps.map { String(format: "%.0f", $0) } ?? "",
            s.netOutBps.map { String(format: "%.0f", $0) } ?? "",
            s.diskReadBps.map { String(format: "%.0f", $0) } ?? "",
            s.diskWriteBps.map { String(format: "%.0f", $0) } ?? "",
            s.socWatts.map { String(format: "%.2f", $0) } ?? "",
            s.batteryWatts.map { String(format: "%.2f", $0) } ?? "",
        ]
        return fields.joined(separator: ",") + "\n"
    }

    /// Writes the whole log as a JSON array (loaded in memory); nil if empty.
    package static func json() -> URL? {
        let samples = HistoryReader.load(range: .all, now: Date(), maxPoints: .max)
        guard !samples.isEmpty else { return nil }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        encoder.dateEncodingStrategy = .iso8601
        guard let destination = prepareDestination(extension: "json") else { return nil }
        do {
            try encoder.encode(samples).write(to: destination)
            return destination
        } catch {
            Log.notice(.history, "history JSON export failed", error: error)
            return nil
        }
    }

    private static func prepareDestination(basename: String = "vitals-history", extension ext: String) -> URL? {
        try? FileManager.default.createDirectory(at: DataHome.exportsDirectory, withIntermediateDirectories: true)
        let stamp = stampFormatter.string(from: Date())
        return DataHome.exportsDirectory.appendingPathComponent("\(basename)-\(stamp).\(ext)")
    }

    private static let stampFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd-HHmmss"
        return formatter
    }()
}

extension Array {
    /// Evenly thins to at most `maxCount` elements, keeping the first and last.
    /// Mark count drives Swift Charts' rebuild cost. Steps by more than one index,
    /// so no element (or id) repeats.
    package func thinned(to maxCount: Int) -> [Element] {
        guard count > maxCount, maxCount > 1 else { return self }
        let stride = Double(count - 1) / Double(maxCount - 1)
        return (0..<maxCount).map { self[Int((Double($0) * stride).rounded())] }
    }
}

extension Array where Element == Sample {
    /// Keeps the last sample in each fixed-width time bucket, buckets aligned to the
    /// clock. A point drawn once keeps its place while the window slides, so only the
    /// newest bucket changes per tick instead of every mark shifting.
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
