import Foundation
import SwiftUI
import AppKit
import VitalsContracts
import VitalsCore
import VitalsSnapshot

@MainActor
@Observable
final class VitalsModel {
    typealias Sample = VitalsCore.Sample

    private(set) var cpuSensors: [Sensor] = []
    private(set) var gpuTemp: Double?

    private(set) var gpu: GPUSnapshot?
    private(set) var ssdTemp: Double?
    private(set) var batteryTemp: Double?
    private(set) var fans: [Fan] = []
    private(set) var hasSMC = false

    @ObservationIgnored private var history: [Sample] = []

    private(set) var chartHistory: [Sample] = []
    private(set) var cpuUsage: Double = 0
    @ObservationIgnored private(set) var tickCPUUsage: Double?

    private(set) var cpuClusters: (performance: Double, efficiency: Double)?

    private(set) var cpuPerCore: [CoreUsage] = []
    private(set) var memory: MemorySnapshot?

    private(set) var memoryActivity: MemoryActivity?
    private(set) var thermalState = ProcessInfo.processInfo.thermalState
    private(set) var topProcesses: [TopProcess] = []

    private(set) var topMemoryProcesses: [TopProcess] = []
    @ObservationIgnored private var previousMemorySnapshot: MemorySnapshot?
    @ObservationIgnored private var previousMemorySnapshotAt: Date?
    private(set) var battery: BatterySnapshot?

    private(set) var diskHealth: DiskHealthSnapshot?

    private(set) var power: PowerSnapshot?

    private(set) var systemWatts: Double?

    private(set) var network: NetworkSnapshot?
    @ObservationIgnored private var hasNetworkBaseline = false

    private(set) var diskIO: DiskIOSnapshot?
    @ObservationIgnored private var hasDiskIOBaseline = false

    private(set) var hasLoaded = false

    private(set) var sensorsStalled = false

    let memoryTotal = ProcessInfo.processInfo.physicalMemory

    var sensorsUnavailable: Bool {
        hasLoaded && cpuSensors.isEmpty && gpuTemp == nil && !hasSMC && memory == nil
    }

    var averageCPUTemp: Double? {
        guard !cpuSensors.isEmpty else { return nil }
        return cpuSensors.map(\.celsius).reduce(0, +) / Double(cpuSensors.count)
    }

    var hottestCPUSensor: Sensor? {
        cpuSensors.max { $0.celsius < $1.celsius }
    }

    private let settings: AppSettings
    private let sampler = Sampler()
    private let notifications = NotificationManager.shared
    @ObservationIgnored private var timer: Timer?
    @ObservationIgnored private var isSampling = false

    @ObservationIgnored private var samplingTask: Task<Void, Never>?
    @ObservationIgnored private var samplingStartedAt: Date?

    @ObservationIgnored private var mainWindowVisible = false
    @ObservationIgnored private var mainWindowUnoccluded = true

    @ObservationIgnored private var visibleSection: NavSection = .overview

    @ObservationIgnored private var isAsleep = false
    @ObservationIgnored private var sleepObservers: [NSObjectProtocol] = []
    @ObservationIgnored private var menuBarPanelVisible = false
    @ObservationIgnored private var remoteTopics: Set<String> = []
    @ObservationIgnored private var processTableDemand = ProcessTableDemand.off
    @ObservationIgnored private var processTableAt = Date.distantPast
    @ObservationIgnored var onSampled: (([ProcessRow]) -> Void)?

    enum ProcessTableDemand { case off, guardOnly, live }

    private static let guardSweepInterval: TimeInterval = 10

    func setRemoteNeeds(topics: Set<String>, processTable: ProcessTableDemand) {
        let cadenceChanged = topics.isEmpty != remoteTopics.isEmpty
        remoteTopics = topics
        processTableDemand = processTable
        if cadenceChanged { restartTimerIfAwake() }
    }

    private func processTableDue(at now: Date) -> Bool {
        let demand = processTableDemand == .off && alerts.needsProcessTable ? .guardOnly : processTableDemand
        switch demand {
        case .off: return false
        case .live: return true
        case .guardOnly: return now.timeIntervalSince(processTableAt) >= Self.guardSweepInterval
        }
    }

    private var samplingInterval: Double {
        let base = settings.effectiveRefreshInterval
        guard !remoteTopics.isEmpty, !settings.isOnBattery, !ProcessInfo.processInfo.isLowPowerModeEnabled else { return base }
        return min(base, 1)
    }

    func setMainWindowVisible(_ visible: Bool) {
        mainWindowVisible = visible
        publishChartsIfVisible()
    }

    func setMainWindowUnoccluded(_ unoccluded: Bool) {
        mainWindowUnoccluded = unoccluded
        publishChartsIfVisible()
    }

    func setMenuBarPanelVisible(_ visible: Bool) {
        menuBarPanelVisible = visible
        publishChartsIfVisible()
    }

    private var windowOnScreen: Bool { mainWindowVisible && mainWindowUnoccluded }

    func setVisibleSection(_ section: NavSection) { visibleSection = section }

    internal var isSamplingTimerActive: Bool { timer != nil }

    private func currentNeeds(at now: Date) -> Sampler.Needs {
        let section = windowOnScreen ? visibleSection : nil
        func showing(_ sections: NavSection...) -> Bool { section.map(sections.contains) ?? false }
        return Sampler.Needs(
            topProcesses: showing(.overview, .memory),
            gpu: showing(.overview, .gpu, .history)
                || menuBarPanelVisible
                || (settings.showMenuBar && settings.menuBarMetrics.contains(.gpuUsage))
                || remoteTopics.contains("gpu")
                || widgetSnapshots.wantsGPU,
            power: showing(.overview, .cpu, .gpu, .battery, .history) || remoteTopics.contains("power"),
            networkDetails: showing(.overview, .network) || remoteTopics.contains("network"),
            processTable: processTableDue(at: now),
            battery: windowOnScreen || menuBarPanelVisible || remoteTopics.contains("battery"),
            peripheralTemps: windowOnScreen || menuBarPanelVisible || remoteTopics.contains("thermal")
        )
    }
    private static let maxChartPoints = 300

    private static let sampleTimeout: TimeInterval = 5

    private static let logInterval: TimeInterval = 10
    @ObservationIgnored private var lastLoggedAt: Date = .distantPast

    @ObservationIgnored let alerts: AlertCenter

    @ObservationIgnored private let widgetSnapshots = WidgetSnapshotWriter()

    private static let widgetSparklinePoints = 40

    init(settings: AppSettings) {
        self.settings = settings
        alerts = AlertCenter(settings: settings.guardSettings, overheat: Self.overheat(settings))
        observeChanges(of: { Self.overheat(settings) }) { [weak self] next in self?.alerts.overheat = next }
        observeChanges(of: { settings.guardSettings }) { [weak self] next in self?.alerts.settings = next }
        observeChanges(of: { settings.effectiveRefreshInterval }) { [weak self] _ in self?.restartTimerIfAwake() }
        observeChanges(of: { settings.historyMinutes }) { [weak self] _ in self?.trimHistory() }

        if settings.notifyOverheat || settings.notifyThermal { notifications.requestAuthorizationIfNeeded() }
        observeChanges(of: { settings.notifyOverheat || settings.notifyThermal }) { [weak self] enabled in
            if enabled { self?.notifications.requestAuthorizationIfNeeded() }
        }

        alerts.onChange { [weak self] change in self?.notify(change) }

        let workspace = NSWorkspace.shared.notificationCenter
        sleepObservers = [
            workspace.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.handleSleep() }
            },
            workspace.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.handleWake() }
            },
        ]
    }

    deinit {
        timer?.invalidate()
        timer = nil
        samplingTask?.cancel()
        samplingTask = nil
        sleepObservers.forEach { NSWorkspace.shared.notificationCenter.removeObserver($0) }
    }

    private var safeRefreshInterval: Double { max(0.5, settings.refreshInterval) }

    private var maxHistory: Int {
        max(2, Int(Double(settings.historyMinutes) * 60.0 / safeRefreshInterval))
    }

    func start() {
        guard timer == nil, !isAsleep else { return }
        tick()
        let interval = samplingInterval
        let timer = Timer(timeInterval: interval, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.tick() }
        }
        timer.tolerance = interval / 4
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    private func restartTimer() {
        timer?.invalidate()
        timer = nil
        start()
    }

    private func restartTimerIfAwake() {
        guard !isAsleep, timer != nil else { return }
        restartTimer()
    }

    private func handleSleep() {
        guard !isAsleep else { return }
        isAsleep = true
        timer?.invalidate()
        timer = nil
        Log.notice(.sampler, "system sleeping — sampling paused")
    }

    private func handleWake() {
        guard isAsleep else { return }
        isAsleep = false
        Log.notice(.sampler, "system woke — sampling resumed")
        start()
    }

    private func trimHistory() {
        if history.count > maxHistory {
            history.removeFirst(history.count - maxHistory)
        }
        publishChartsIfVisible()
    }

    private func publishChartsIfVisible() {
        guard windowOnScreen || menuBarPanelVisible else { return }
        chartHistory = history.bucketed(to: Self.maxChartPoints, span: Double(settings.historyMinutes) * 60)
    }

    private func tick() {
        guard !isAsleep else { return }
        if isSampling {
            if let started = samplingStartedAt, !sensorsStalled,
               Date().timeIntervalSince(started) >= Self.sampleTimeout {
                samplingTask?.cancel()
                Log.notice(.sampler, "a sensor sample exceeded \(Self.sampleTimeout)s and was cancelled; readings paused")
                sensorsStalled = true
            }
            return
        }
        isSampling = true
        samplingStartedAt = Date()

        settings.updatePowerState()

        let now = Date()
        let needs = currentNeeds(at: now)
        if needs.processTable { processTableAt = now }
        samplingTask = Task { [weak self] in
            guard let self else { return }
            defer {
                self.isSampling = false
                self.samplingTask = nil
            }
            let snapshot = await self.sampler.sample(needs)
            guard !Task.isCancelled else { return }
            self.apply(snapshot, sampled: needs)
            self.assignIfChanged(&self.sensorsStalled, to: false)
            self.alerts.ingest(table: snapshot.processTable)
            self.onSampled?(snapshot.processTable)
        }
    }

    private func apply(_ snapshot: Sampler.Snapshot, sampled: Sampler.Needs) {
        let classified = snapshot.sensors
        assignIfChanged(&cpuSensors, to: classified.filter { $0.kind == .cpu })
        assignIfChanged(&gpuTemp, to: Self.average(of: classified, kind: .gpu))
        if sampled.peripheralTemps {
            assignIfChanged(&ssdTemp, to: Self.average(of: classified, kind: .storage))
            assignIfChanged(&batteryTemp, to: Self.average(of: classified, kind: .battery))
        }
        assignIfChanged(&fans, to: snapshot.fans)
        assignIfChanged(&hasSMC, to: snapshot.hasSMC)
        assignIfChanged(&thermalState, to: ProcessInfo.processInfo.thermalState)
        tickCPUUsage = snapshot.cpuUsage?.overall
        if let usage = snapshot.cpuUsage {
            cpuUsage = usage.overall
            if let performance = usage.performance, let efficiency = usage.efficiency {
                cpuClusters = (performance: performance, efficiency: efficiency)
            } else {
                cpuClusters = nil
            }
            assignIfChanged(&cpuPerCore, to: usage.perCore)
        }
        assignIfChanged(&memory, to: snapshot.memory)
        updateMemoryActivity(snapshot.memory)
        assignIfChanged(&topProcesses, to: snapshot.topProcesses)
        assignIfChanged(&topMemoryProcesses, to: snapshot.topMemoryProcesses)
        assignIfChanged(&battery, to: snapshot.battery)
        assignIfChanged(&diskHealth, to: snapshot.diskHealth)
        updateNetwork(snapshot.network)
        updateDiskIO(snapshot.diskIO)

        if sampled.gpu { assignIfChanged(&gpu, to: snapshot.gpu) }
        if sampled.power {
            assignIfChanged(&power, to: snapshot.power)
            assignIfChanged(&systemWatts, to: snapshot.systemWatts)
        }
        assignIfChanged(&hasLoaded, to: true)

        alerts.evaluate(AlertCenter.Reading(
            pressureLevel: snapshot.memory?.pressure.level,
            swapUsed: snapshot.memory?.swapUsed,
            memoryTotal: snapshot.memory?.total,
            cpuPercent: snapshot.cpuUsage?.overall,
            thermalLevel: thermalState.level,
            averageCPUTemp: averageCPUTemp
        ))

        let freshGPU = sampled.gpu ? snapshot.gpu : nil
        if let average = averageCPUTemp, let hottest = hottestCPUSensor {
            history.append(Sample(
                id: Date(),
                time: Date(),
                averageCPU: average,
                hottestCPU: hottest.celsius,
                gpu: gpuTemp,
                gpuUsage: freshGPU?.utilization,
                usage: cpuUsage,
                memoryUsed: Double(memory?.used ?? 0),
                swapUsed: Double(memory?.swapUsed ?? 0),
                batteryPercent: battery?.percent,
                totalWatts: snapshot.power?.total,
                batteryWatts: battery?.watts,
                netInPerSec: network?.totalInPerSec,
                netOutPerSec: network?.totalOutPerSec,
                diskReadPerSec: diskIO?.readPerSec,
                diskWritePerSec: diskIO?.writePerSec
            ))
            trimHistory()

            let now = Date()
            if settings.loggingEnabled, now.timeIntervalSince(lastLoggedAt) >= Self.logInterval {
                lastLoggedAt = now
                HistoryDatabase.shared.append(HistoryDatabase.Entry(
                    averageTemp: average,
                    hottestTemp: hottest.celsius,
                    gpuTemp: gpuTemp,
                    fanRPM: fans.first?.rpm,
                    cpuUsage: cpuUsage,
                    memoryUsedGB: gigabytes(memory?.used ?? 0),
                    thermalState: thermalState.label,
                    batteryPercent: battery?.percent,
                    gpuUsage: freshGPU?.utilization,
                    gpuMemoryGB: freshGPU?.memoryUsed.map { gigabytes($0) },
                    netInBps: network?.totalInPerSec,
                    netOutBps: network?.totalOutPerSec,
                    diskReadBps: diskIO?.readPerSec,
                    diskWriteBps: diskIO?.writePerSec,
                    socWatts: snapshot.power?.total,
                    batteryWatts: battery?.watts
                ), at: now)
            }
        }

        if widgetSnapshots.isDue() {
            widgetSnapshots.write(widgetSnapshot(gpu: sampled.gpu ? snapshot.gpu : nil))
        }
    }

    private func widgetSnapshot(gpu: GPUSnapshot?) -> WidgetSnapshot {
        let recent = history.suffix(Self.widgetSparklinePoints)
        let thermal: WidgetSnapshot.Thermal = switch thermalState {
        case .nominal: .nominal
        case .fair: .fair
        case .serious: .serious
        default: .critical
        }
        return WidgetSnapshot(
            takenAt: Date(),
            channel: Channel.current.rawValue,
            temperatureUnit: settings.unit == .celsius ? .celsius : .fahrenheit,
            cpu: .init(temperature: averageCPUTemp, usage: cpuUsage, coreCount: HardwareInfo.coreCount, thermal: thermal,
                       temperatureHistory: recent.map(\.averageCPU), usageHistory: recent.map(\.usage)),
            memory: memory.map { memory in
                let pressure: WidgetSnapshot.Pressure = switch memory.pressure {
                case .normal: .normal
                case .warning: .warning
                case .critical: .critical
                }
                return .init(used: memory.used, total: memory.total, pressure: pressure, usedHistory: recent.map(\.memoryUsed))
            },
            gpu: gpu.map { .init(utilization: $0.utilization, memoryUsed: $0.memoryUsed, utilizationHistory: recent.compactMap(\.gpuUsage)) },
            fans: hasSMC ? .init(fans: fans.map { .init(rpm: $0.rpm, maxRPM: $0.maxRPM) }) : nil,
            battery: battery.map {
                .init(percent: $0.percent, isCharging: $0.isCharging, externalPower: $0.externalPower,
                      fullyCharged: $0.fullyCharged, minutesRemaining: $0.timeRemainingMinutes)
            },
            network: network.map { network in
                let primary = network.primaryInterfaceName.flatMap { name in network.links.first { $0.name == name } }
                return .init(downPerSec: network.totalInPerSec, upPerSec: network.totalOutPerSec,
                             downHistory: recent.compactMap(\.netInPerSec),
                             interface: (primary ?? network.links.first(where: \.isActive))?.displayName)
            },
            disk: diskIO.map { .init(readPerSec: $0.readPerSec, writePerSec: $0.writePerSec, readHistory: recent.compactMap(\.diskReadPerSec)) },
            storage: diskIO?.space.map { .init(free: $0.freeBytes, total: $0.totalBytes) }
        )
    }

    private func updateMemoryActivity(_ memory: MemorySnapshot?) {
        guard let memory else {
            memoryActivity = nil
            previousMemorySnapshot = nil
            previousMemorySnapshotAt = nil
            return
        }
        let now = Date()
        defer { previousMemorySnapshot = memory; previousMemorySnapshotAt = now }
        guard let previous = previousMemorySnapshot,
              let previousAt = previousMemorySnapshotAt else { return }
        let elapsed = now.timeIntervalSince(previousAt)
        guard elapsed > 0 else { return }
        func rate(_ current: UInt64, _ before: UInt64) -> Double {
            guard current >= before else { return 0 }
            return Double(current - before) / elapsed
        }
        memoryActivity = MemoryActivity(
            pageInsPerSec: rate(memory.pageIns, previous.pageIns),
            pageOutsPerSec: rate(memory.pageOuts, previous.pageOuts),
            swapInsPerSec: rate(memory.swapIns, previous.swapIns),
            swapOutsPerSec: rate(memory.swapOuts, previous.swapOuts),
            compressionsPerSec: rate(memory.compressions, previous.compressions),
            decompressionsPerSec: rate(memory.decompressions, previous.decompressions)
        )
    }

    private func updateNetwork(_ snapshot: NetworkSnapshot?) {
        guard let snapshot else { return }
        if hasNetworkBaseline {
            assignIfChanged(&network, to: snapshot)
        } else {
            hasNetworkBaseline = true
        }
    }

    private func updateDiskIO(_ snapshot: DiskIOSnapshot?) {
        guard let snapshot else { return }
        if hasDiskIOBaseline {
            assignIfChanged(&diskIO, to: snapshot)
        } else {
            hasDiskIOBaseline = true
        }
    }

    private static func overheat(_ settings: AppSettings) -> RuleEngine.Overheat {
        RuleEngine.Overheat(enabled: settings.notifyOverheat, celsius: settings.warnThreshold, label: settings.formatWithUnit(settings.warnThreshold))
    }

    private func notify(_ change: RuleEngine.Change) {
        switch change {
        case let .raised(alert):
            notifications.send(
                title: Self.notificationTitle(alert),
                body: notificationBody(alert),
                id: Self.notificationID(alert),
                categoryId: alert.plan.actions.isEmpty ? nil : NotificationManager.Category.remotePressure
            )
        case let .cleared(alert):
            notifications.remove(id: Self.notificationID(alert))
        }
    }

    static func notificationID(_ alert: WireAlert) -> String { NotificationManager.alertNotificationId(alert.id) }

    private static func notificationTitle(_ alert: WireAlert) -> String {
        switch RuleEngine.Rule(rawValue: alert.rule) {
        case .overheat: return "Your Mac is running hot"
        case .thermal: return "Thermal pressure is high"
        default: return alert.severity == "critical" ? "Mac under heavy pressure" : "Mac under pressure"
        }
    }

    private func notificationBody(_ alert: WireAlert) -> String {
        switch RuleEngine.Rule(rawValue: alert.rule) {
        case .overheat:
            let now = averageCPUTemp.map { " Currently \(settings.formatWithUnit($0))." } ?? ""
            return "Average CPU temperature has stayed above \(settings.format(settings.warnThreshold, decimals: 0)) for over 2 minutes.\(now)"
        case .thermal:
            return "macOS is throttling performance to cool down. Consider quitting heavy apps; the Overview lists the top processes."
        default:
            return alert.plan.actions.isEmpty ? "\(alert.summary)." : "\(alert.summary). \(alert.plan.summary)."
        }
    }

    private static func average(of sensors: [Sensor], kind: Sensor.Kind) -> Double? {
        let values = sensors.filter { $0.kind == kind }.map(\.celsius)
        guard !values.isEmpty else { return nil }
        return values.reduce(0, +) / Double(values.count)
    }

    private func assignIfChanged<T: Equatable>(_ target: inout T, to newValue: T) {
        guard target != newValue else { return }
        target = newValue
    }
}

extension ProcessInfo.ThermalState {
    var label: String {
        switch self {
        case .nominal: return "Nominal"
        case .fair: return "Fair"
        case .serious: return "Serious"
        case .critical: return "Critical"
        @unknown default: return "Unknown"
        }
    }

    var tint: Color {
        switch self {
        case .nominal: return .green
        case .fair: return .yellow
        case .serious: return .orange
        case .critical: return .red
        @unknown default: return .gray
        }
    }
}
