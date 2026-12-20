import Foundation
import VitalsContracts
import VitalsMachine

@MainActor
package final class DiskUsageCenter {
    nonisolated package static let interval: TimeInterval = 24 * 3600
    nonisolated package static let idleCPUPercent = 20.0
    nonisolated package static let busyCPUPercent = 50.0
    nonisolated package static let busyRetry: TimeInterval = 15 * 60

    package private(set) var report: WireDiskReport
    private let file: URL?
    private let layout: DiskLayout
    private var task: Task<Void, Never>?
    private var scheduled = false
    private var pass = 0
    private var lastStart: Date?
    private var cooldownFrom: Date?
    private var notBefore: Date?
    private var settled: WireDiskReport

    package init(file: URL?, layout: DiskLayout = .current) {
        self.file = file
        self.layout = layout
        var saved = file.flatMap(Self.load) ?? Self.empty
        saved.sizing = nil
        report = saved
        settled = saved
    }

    nonisolated package static var empty: WireDiskReport {
        WireDiskReport(categories: DiskSizing.order.map { WireDiskCategory(id: $0) })
    }

    package var isSizing: Bool { task != nil }

    nonisolated package static func isIdle(cpuPercent: Double?, thermal: ProcessInfo.ThermalState, lowPower: Bool, onBattery: Bool) -> Bool {
        guard let cpuPercent else { return false }
        return cpuPercent < idleCPUPercent && (thermal == .nominal || thermal == .fair) && !lowPower && !onBattery
    }

    nonisolated package static func isBusy(cpuPercent: Double?, thermal: ProcessInfo.ThermalState, lowPower: Bool, onBattery: Bool) -> Bool {
        (cpuPercent ?? 0) >= busyCPUPercent || thermal == .serious || thermal == .critical || lowPower || onBattery
    }

    nonisolated package static func isDue(sizedAt: Int64?, lastStart: Date?, now: Date) -> Bool {
        if let lastStart, now.timeIntervalSince(lastStart) < interval { return false }
        guard let sizedAt else { return true }
        return now.timeIntervalSince(Date(timeIntervalSince1970: Double(sizedAt) / 1000)) >= interval
    }

    package func sampled(cpuPercent: Double?, thermal: ProcessInfo.ThermalState, lowPower: Bool, onBattery: Bool, now: Date = Date()) {
        if task != nil {
            guard scheduled, Self.isBusy(cpuPercent: cpuPercent, thermal: thermal, lowPower: lowPower, onBattery: onBattery) else { return }
            cancel()
            cooldownFrom = nil
            notBefore = now.addingTimeInterval(Self.busyRetry)
            return
        }
        if let notBefore, now < notBefore { return }
        guard Self.isDue(sizedAt: report.sizedAt, lastStart: lastStart, now: now),
              Self.isIdle(cpuPercent: cpuPercent, thermal: thermal, lowPower: lowPower, onBattery: onBattery) else { return }
        sizeNow(now: now, scheduled: true)
    }

    package static let requestCooldown: TimeInterval = 5 * 60

    package func requested(now: Date = Date()) {
        if task != nil {
            scheduled = false
            return
        }
        if let cooldownFrom, now.timeIntervalSince(cooldownFrom) < Self.requestCooldown { return }
        sizeNow(now: now)
    }

    package func sizeNow(now: Date = Date(), scheduled: Bool = false) {
        guard task == nil else { return }
        pass += 1
        let current = pass
        let layout = layout
        self.scheduled = scheduled
        lastStart = now
        cooldownFrom = now
        settled = report
        report.sizing = WireDiskSizing(startedAt: Self.ms(now), done: 0, total: DiskSizing.order.count)
        task = Task.detached(priority: .background) { [weak self] in
            let sizing = DiskSizing.Pass(layout: layout)
            let system = DiskSizing.system(volume: StartupVolume.read())
            var sized = [system]
            await self?.land(system, pass: current)
            for id in DiskSizing.walked {
                if Task.isCancelled { return }
                let category = sizing.size(id)
                if Task.isCancelled { return }
                sized.append(category)
                await self?.land(category, pass: current)
            }
            let volume = StartupVolume.read()
            await self?.finish(DiskSizing.other(volume: volume, categories: sized), volume: volume, pass: current)
        }
    }

    package func cancel() {
        guard let task else { return }
        task.cancel()
        self.task = nil
        report = settled
        lastStart = nil
    }

    private func land(_ category: WireDiskCategory, pass: Int) {
        guard pass == self.pass, task != nil else { return }
        if let index = report.categories.firstIndex(where: { $0.id == category.id }) {
            report.categories[index] = category
        } else {
            report.categories.append(category)
        }
        report.sizing?.done += 1
    }

    private func finish(_ other: WireDiskCategory, volume: StartupVolume?, pass: Int) {
        guard pass == self.pass, task != nil else { return }
        land(other, pass: pass)
        task = nil
        report.sizing = nil
        report.sizedAt = Self.ms(Date())
        report.freeBytes = volume?.freeBytes
        report.totalBytes = volume?.totalBytes
        save()
    }

    private func save() {
        guard let file, let data = try? JSONEncoder().encode(report) else { return }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: file, options: .atomic)
    }

    nonisolated private static func load(_ file: URL) -> WireDiskReport? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        return try? JSONDecoder().decode(WireDiskReport.self, from: data)
    }

    nonisolated private static func ms(_ date: Date) -> Int64 { Int64(date.timeIntervalSince1970 * 1000) }
}
