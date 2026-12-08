import Foundation

package struct WireMac: Codable, Equatable, Sendable {
    package let name: String
    package let model: String
    package let chip: String
    package let os: String
    package let coreCount: Int
    package let memoryBytes: Double
    package let hasBattery: Bool
    package let hasFans: Bool
    package let vitalsVersion: String
    package let channel: String

    package init(name: String, model: String, chip: String, os: String, coreCount: Int, memoryBytes: Double, hasBattery: Bool, hasFans: Bool, vitalsVersion: String, channel: String) {
        self.name = name
        self.model = model
        self.chip = chip
        self.os = os
        self.coreCount = coreCount
        self.memoryBytes = memoryBytes
        self.hasBattery = hasBattery
        self.hasFans = hasFans
        self.vitalsVersion = vitalsVersion
        self.channel = channel
    }
}

package struct WireKeepAwake: Codable, Equatable, Sendable {
    package let active: Bool
    package let display: Bool
    @Nullable package var until: Int64?
    @Nullable package var whileProcess: ProcessRef?

    package static let off = WireKeepAwake(active: false, display: false, until: nil, whileProcess: nil)

    package init(active: Bool, display: Bool, until: Int64? = nil, whileProcess: ProcessRef? = nil) {
        self.active = active
        self.display = display
        self.until = until
        self.whileProcess = whileProcess
    }
}

package struct WireAudio: Codable, Equatable, Sendable {
    @Nullable package var volume: Double?
    @Nullable package var muted: Bool?

    package init(volume: Double? = nil, muted: Bool? = nil) {
        self.volume = volume
        self.muted = muted
    }
}

package struct WireCore: Codable, Equatable, Sendable {
    package let id: Int
    package let percent: Double
    package let isPerformance: Bool

    package init(id: Int, percent: Double, isPerformance: Bool) {
        self.id = id
        self.percent = percent
        self.isPerformance = isPerformance
    }
}

package struct WireCPU: Codable, Equatable, Sendable {
    @Nullable package var overall: Double?
    @Nullable package var performance: Double?
    @Nullable package var efficiency: Double?
    package let perCore: [WireCore]

    package init(overall: Double? = nil, performance: Double? = nil, efficiency: Double? = nil, perCore: [WireCore]) {
        self.overall = overall
        self.performance = performance
        self.efficiency = efficiency
        self.perCore = perCore
    }
}

package struct WireGPU: Codable, Equatable, Sendable {
    @Nullable package var utilization: Double?
    @Nullable package var memoryUsedBytes: Double?
    @Nullable package var coreCount: Int?
    package var rendererUtilization: Double?
    package var tilerUtilization: Double?
    package var memoryTotalBytes: Double?

    package init(utilization: Double? = nil, memoryUsedBytes: Double? = nil, coreCount: Int? = nil, rendererUtilization: Double? = nil, tilerUtilization: Double? = nil, memoryTotalBytes: Double? = nil) {
        self.utilization = utilization
        self.memoryUsedBytes = memoryUsedBytes
        self.coreCount = coreCount
        self.rendererUtilization = rendererUtilization
        self.tilerUtilization = tilerUtilization
        self.memoryTotalBytes = memoryTotalBytes
    }
}

package struct WireSensor: Codable, Equatable, Sendable {
    package let id: String
    package let label: String
    package let kind: String
    package let celsius: Double

    package init(id: String, label: String, kind: String, celsius: Double) {
        self.id = id
        self.label = label
        self.kind = kind
        self.celsius = celsius
    }
}

package struct WireThermal: Codable, Equatable, Sendable {
    package let state: String
    @Nullable package var cpuC: Double?
    @Nullable package var gpuC: Double?
    @Nullable package var storageC: Double?
    @Nullable package var batteryC: Double?
    package let sensors: [WireSensor]

    package init(state: String, cpuC: Double? = nil, gpuC: Double? = nil, storageC: Double? = nil, batteryC: Double? = nil, sensors: [WireSensor]) {
        self.state = state
        self.cpuC = cpuC
        self.gpuC = gpuC
        self.storageC = storageC
        self.batteryC = batteryC
        self.sensors = sensors
    }
}

package struct WireFan: Codable, Equatable, Sendable {
    package let id: Int
    package let rpm: Double
    package let minRpm: Double
    package let maxRpm: Double

    package init(id: Int, rpm: Double, minRpm: Double, maxRpm: Double) {
        self.id = id
        self.rpm = rpm
        self.minRpm = minRpm
        self.maxRpm = maxRpm
    }
}

package struct WireMemory: Codable, Equatable, Sendable {
    package let totalBytes: Double
    package let usedBytes: Double
    package let appBytes: Double
    package let wiredBytes: Double
    package let compressedBytes: Double
    package let cachedBytes: Double
    package let freeBytes: Double
    package let swapUsedBytes: Double
    package let swapTotalBytes: Double
    package let pressure: String

    package init(totalBytes: Double, usedBytes: Double, appBytes: Double, wiredBytes: Double, compressedBytes: Double, cachedBytes: Double, freeBytes: Double, swapUsedBytes: Double, swapTotalBytes: Double, pressure: String) {
        self.totalBytes = totalBytes
        self.usedBytes = usedBytes
        self.appBytes = appBytes
        self.wiredBytes = wiredBytes
        self.compressedBytes = compressedBytes
        self.cachedBytes = cachedBytes
        self.freeBytes = freeBytes
        self.swapUsedBytes = swapUsedBytes
        self.swapTotalBytes = swapTotalBytes
        self.pressure = pressure
    }
}

package struct WireBattery: Codable, Equatable, Sendable {
    package let percent: Double
    package let charging: Bool
    package let externalPower: Bool
    @Nullable package var watts: Double?
    @Nullable package var timeRemainingMinutes: Int?
    @Nullable package var cycleCount: Int?
    @Nullable package var healthPercent: Double?
    @Nullable package var temperatureC: Double?
    package let condition: String
    package var fullyCharged: Bool?
    package var designCapacityMah: Int?
    package var maxCapacityMah: Int?
    package var remainingCapacityMah: Int?
    package var designCycleCount: Int?
    package var voltage: Double?
    package var amperage: Double?
    package var adapter: WireAdapter?

    package init(percent: Double, charging: Bool, externalPower: Bool, watts: Double? = nil, timeRemainingMinutes: Int? = nil, cycleCount: Int? = nil, healthPercent: Double? = nil, temperatureC: Double? = nil, condition: String, fullyCharged: Bool? = nil, designCapacityMah: Int? = nil, maxCapacityMah: Int? = nil, remainingCapacityMah: Int? = nil, designCycleCount: Int? = nil, voltage: Double? = nil, amperage: Double? = nil, adapter: WireAdapter? = nil) {
        self.percent = percent
        self.charging = charging
        self.externalPower = externalPower
        self.watts = watts
        self.timeRemainingMinutes = timeRemainingMinutes
        self.cycleCount = cycleCount
        self.healthPercent = healthPercent
        self.temperatureC = temperatureC
        self.condition = condition
        self.fullyCharged = fullyCharged
        self.designCapacityMah = designCapacityMah
        self.maxCapacityMah = maxCapacityMah
        self.remainingCapacityMah = remainingCapacityMah
        self.designCycleCount = designCycleCount
        self.voltage = voltage
        self.amperage = amperage
        self.adapter = adapter
    }
}

package struct WireAdapter: Codable, Equatable, Sendable {
    package var watts: Double?
    package var name: String?
    package let wireless: Bool
    package var deliveredWatts: Double?
    package var voltage: Double?
    package var amperage: Double?

    package init(watts: Double? = nil, name: String? = nil, wireless: Bool, deliveredWatts: Double? = nil, voltage: Double? = nil, amperage: Double? = nil) {
        self.watts = watts
        self.name = name
        self.wireless = wireless
        self.deliveredWatts = deliveredWatts
        self.voltage = voltage
        self.amperage = amperage
    }
}

package struct WirePower: Codable, Equatable, Sendable {
    package let cpuWatts: Double
    package let gpuWatts: Double
    package let aneWatts: Double

    package init(cpuWatts: Double, gpuWatts: Double, aneWatts: Double) {
        self.cpuWatts = cpuWatts
        self.gpuWatts = gpuWatts
        self.aneWatts = aneWatts
    }
}

package struct WireNetwork: Codable, Equatable, Sendable {
    package let inBytesPerSec: Double
    package let outBytesPerSec: Double
    @Nullable package var wifiRssi: Int?
    @Nullable package var primaryInterface: String?
    package var totalInBytes: Double?
    package var totalOutBytes: Double?
    package var links: [WireLink]?
    package var wifi: WireWifi?

    package init(inBytesPerSec: Double, outBytesPerSec: Double, wifiRssi: Int? = nil, primaryInterface: String? = nil, totalInBytes: Double? = nil, totalOutBytes: Double? = nil, links: [WireLink]? = nil, wifi: WireWifi? = nil) {
        self.inBytesPerSec = inBytesPerSec
        self.outBytesPerSec = outBytesPerSec
        self.wifiRssi = wifiRssi
        self.primaryInterface = primaryInterface
        self.totalInBytes = totalInBytes
        self.totalOutBytes = totalOutBytes
        self.links = links
        self.wifi = wifi
    }
}

package struct WireLink: Codable, Equatable, Sendable {
    package let name: String
    package let label: String
    package let kind: String
    package let inBytesPerSec: Double
    package let outBytesPerSec: Double
    package let active: Bool

    package init(name: String, label: String, kind: String, inBytesPerSec: Double, outBytesPerSec: Double, active: Bool) {
        self.name = name
        self.label = label
        self.kind = kind
        self.inBytesPerSec = inBytesPerSec
        self.outBytesPerSec = outBytesPerSec
        self.active = active
    }
}

package struct WireWifi: Codable, Equatable, Sendable {
    package var ssid: String?
    package var rssi: Int?
    package var noise: Int?
    package var txRateMbps: Double?
    package var channel: Int?
    package var band: String?

    package init(ssid: String? = nil, rssi: Int? = nil, noise: Int? = nil, txRateMbps: Double? = nil, channel: Int? = nil, band: String? = nil) {
        self.ssid = ssid
        self.rssi = rssi
        self.noise = noise
        self.txRateMbps = txRateMbps
        self.channel = channel
        self.band = band
    }
}

package struct WireDisk: Codable, Equatable, Sendable {
    package let readBytesPerSec: Double
    package let writeBytesPerSec: Double
    package var freeBytes: Double?
    package var totalBytes: Double?
    package var volume: String?
    package var health: WireDriveHealth?

    package init(readBytesPerSec: Double, writeBytesPerSec: Double, freeBytes: Double? = nil, totalBytes: Double? = nil, volume: String? = nil, health: WireDriveHealth? = nil) {
        self.readBytesPerSec = readBytesPerSec
        self.writeBytesPerSec = writeBytesPerSec
        self.freeBytes = freeBytes
        self.totalBytes = totalBytes
        self.volume = volume
        self.health = health
    }
}

package struct WireDriveHealth: Codable, Equatable, Sendable {
    package var model: String?
    package let wearPercent: Int
    package let readBytes: Double
    package let writtenBytes: Double
    package let powerOnHours: Int
    package let unsafeShutdowns: Int
    package let sparePercent: Int
    package var celsius: Double?
    package let warning: Bool

    package init(model: String? = nil, wearPercent: Int, readBytes: Double, writtenBytes: Double, powerOnHours: Int, unsafeShutdowns: Int, sparePercent: Int, celsius: Double? = nil, warning: Bool) {
        self.model = model
        self.wearPercent = wearPercent
        self.readBytes = readBytes
        self.writtenBytes = writtenBytes
        self.powerOnHours = powerOnHours
        self.unsafeShutdowns = unsafeShutdowns
        self.sparePercent = sparePercent
        self.celsius = celsius
        self.warning = warning
    }
}

package struct WireSample: Codable, Equatable, Sendable {
    package let seq: Int
    package let at: Int64
    package var cpu: WireCPU?
    package var gpu: WireGPU?
    package var thermal: WireThermal?
    package var fans: [WireFan]?
    package var memory: WireMemory?
    package var battery: Nullable<WireBattery>?
    package var power: Nullable<WirePower>?
    package var systemWatts: Double?
    package var network: WireNetwork?
    package var disk: WireDisk?

    package init(seq: Int, at: Int64, cpu: WireCPU? = nil, gpu: WireGPU? = nil, thermal: WireThermal? = nil, fans: [WireFan]? = nil, memory: WireMemory? = nil, battery: Nullable<WireBattery>? = nil, power: Nullable<WirePower>? = nil, systemWatts: Double? = nil, network: WireNetwork? = nil, disk: WireDisk? = nil) {
        self.seq = seq
        self.at = at
        self.cpu = cpu
        self.gpu = gpu
        self.thermal = thermal
        self.fans = fans
        self.memory = memory
        self.battery = battery
        self.power = power
        self.systemWatts = systemWatts
        self.network = network
        self.disk = disk
    }
}

package struct WireProcessRow: Codable, Equatable, Sendable {
    package let pid: Int32
    package let startTimeMs: Int64
    package let name: String
    package let group: String
    package let cpuPercent: Double
    package let memoryBytes: Double
    package let throttled: Bool
    package let paused: Bool

    package init(pid: Int32, startTimeMs: Int64, name: String, group: String, cpuPercent: Double, memoryBytes: Double, throttled: Bool, paused: Bool) {
        self.pid = pid
        self.startTimeMs = startTimeMs
        self.name = name
        self.group = group
        self.cpuPercent = cpuPercent
        self.memoryBytes = memoryBytes
        self.throttled = throttled
        self.paused = paused
    }
}

package struct WireGroupTotals: Codable, Equatable, Sendable {
    package let group: String
    package let count: Int
    package let cpuPercent: Double
    package let memoryBytes: Double

    package init(group: String, count: Int, cpuPercent: Double, memoryBytes: Double) {
        self.group = group
        self.count = count
        self.cpuPercent = cpuPercent
        self.memoryBytes = memoryBytes
    }
}

package struct WireProcesses: Codable, Equatable, Sendable {
    package let at: Int64
    package let rows: [WireProcessRow]
    package let groups: [WireGroupTotals]

    package init(at: Int64, rows: [WireProcessRow], groups: [WireGroupTotals]) {
        self.at = at
        self.rows = rows
        self.groups = groups
    }
}

package struct WireCalmPlanGroup: Codable, Equatable, Sendable {
    package let group: String
    package let action: String
    package let count: Int

    package init(group: String, action: String, count: Int) {
        self.group = group
        self.action = action
        self.count = count
    }
}

package struct WireCalmPlan: Codable, Equatable, Sendable {
    package let actions: [ProcessAction]
    package let summary: String
    package let groups: [WireCalmPlanGroup]?

    package init(actions: [ProcessAction], summary: String, groups: [WireCalmPlanGroup]? = nil) {
        self.actions = actions
        self.summary = summary
        self.groups = groups
    }
}

package struct WireCalmedProcess: Codable, Equatable, Sendable {
    package let process: ProcessRef
    package let name: String
    package let group: String
    package let action: String
    package let memoryBytes: Double

    package init(process: ProcessRef, name: String, group: String, action: String, memoryBytes: Double) {
        self.process = process
        self.name = name
        self.group = group
        self.action = action
        self.memoryBytes = memoryBytes
    }
}

package struct WireCalmedGroup: Codable, Equatable, Sendable {
    package let group: String
    package let action: String
    package let count: Int
    package let refused: Int
    package let memoryBytes: Double
    package let cpuPercent: Double

    package init(group: String, action: String, count: Int, refused: Int, memoryBytes: Double, cpuPercent: Double) {
        self.group = group
        self.action = action
        self.count = count
        self.refused = refused
        self.memoryBytes = memoryBytes
        self.cpuPercent = cpuPercent
    }
}

package struct WireNewSinceCalm: Codable, Equatable, Sendable {
    package let group: String
    package let count: Int
    package let memoryBytes: Double

    package init(group: String, count: Int, memoryBytes: Double) {
        self.group = group
        self.count = count
        self.memoryBytes = memoryBytes
    }
}

package struct WireCalmState: Codable, Equatable, Sendable {
    package let at: Int64
    package let groups: [WireCalmedGroup]
    package let processes: [WireCalmedProcess]
    package let refused: [WireCalmedProcess]
    package let fresh: [WireNewSinceCalm]

    package init(at: Int64, groups: [WireCalmedGroup], processes: [WireCalmedProcess], refused: [WireCalmedProcess], fresh: [WireNewSinceCalm]) {
        self.at = at
        self.groups = groups
        self.processes = processes
        self.refused = refused
        self.fresh = fresh
    }
}

package struct WireAlert: Codable, Equatable, Sendable, Identifiable {
    package let id: String
    package let rule: String
    package let severity: String
    package let summary: String
    package let raisedAt: Int64
    @Nullable package var clearedAt: Int64?
    package let groups: [WireGroupTotals]
    package let plan: WireCalmPlan

    package init(id: String, rule: String, severity: String, summary: String, raisedAt: Int64, clearedAt: Int64? = nil, groups: [WireGroupTotals], plan: WireCalmPlan) {
        self.id = id
        self.rule = rule
        self.severity = severity
        self.summary = summary
        self.raisedAt = raisedAt
        self.clearedAt = clearedAt
        self.groups = groups
        self.plan = plan
    }
}

package struct WireGuardState: Codable, Equatable, Sendable {
    package let settings: GuardSettings
    package let pressure: String
    package let thermal: String
    package let swapUsedBytes: Double
    package let groups: [WireGroupTotals]
    package let active: [WireAlert]
    package let calmApplied: Bool
    package let calm: WireCalmState?

    package init(settings: GuardSettings, pressure: String, thermal: String, swapUsedBytes: Double, groups: [WireGroupTotals], active: [WireAlert], calmApplied: Bool, calm: WireCalmState? = nil) {
        self.settings = settings
        self.pressure = pressure
        self.thermal = thermal
        self.swapUsedBytes = swapUsedBytes
        self.groups = groups
        self.active = active
        self.calmApplied = calmApplied
        self.calm = calm
    }
}

package struct WireReceipt: Codable, Equatable, Sendable {
    package enum Status: String, Codable, Sendable { case pending, running, done, failed, cancelled, rejected }
    package let id: String
    package let kind: String
    package let deviceId: String
    package let status: Status
    package let createdAt: Int64
    @Nullable package var deadlineAt: Int64?
    @Nullable package var finishedAt: Int64?
    @Nullable package var error: String?

    package init(id: String, kind: String, deviceId: String, status: Status, createdAt: Int64, deadlineAt: Int64? = nil, finishedAt: Int64? = nil, error: String? = nil) {
        self.id = id
        self.kind = kind
        self.deviceId = deviceId
        self.status = status
        self.createdAt = createdAt
        self.deadlineAt = deadlineAt
        self.finishedAt = finishedAt
        self.error = error
    }
}

package struct WireRunningApp: Codable, Equatable, Sendable {
    package let pid: Int32
    @Nullable package var bundleId: String?
    package let name: String
    package let active: Bool
    package let hidden: Bool

    package init(pid: Int32, bundleId: String? = nil, name: String, active: Bool, hidden: Bool) {
        self.pid = pid
        self.bundleId = bundleId
        self.name = name
        self.active = active
        self.hidden = hidden
    }
}

package struct WireEmulator: Codable, Equatable, Sendable {
    package let kind: String
    package let id: String
    package let name: String
    @Nullable package var pid: Int32?

    package init(kind: String, id: String, name: String, pid: Int32? = nil) {
        self.kind = kind
        self.id = id
        self.name = name
        self.pid = pid
    }
}

package struct WireApps: Codable, Equatable, Sendable {
    package let running: [WireRunningApp]
    package let emulators: [WireEmulator]

    package init(running: [WireRunningApp], emulators: [WireEmulator]) {
        self.running = running
        self.emulators = emulators
    }
}

package struct WireBucket: Codable, Equatable, Sendable {
    package let t: Int64
    package let min: Double
    package let avg: Double
    package let max: Double

    package init(t: Int64, min: Double, avg: Double, max: Double) {
        self.t = t
        self.min = min
        self.avg = avg
        self.max = max
    }
}

package struct WireSeries: Codable, Equatable, Sendable {
    package let name: String
    package let buckets: [WireBucket]

    package init(name: String, buckets: [WireBucket]) {
        self.name = name
        self.buckets = buckets
    }
}

package enum WireEvent: Equatable, Sendable {
    case willSleep(at: Int64)
    case didWake(at: Int64)
    case willPowerOff(at: Int64)
    case thermalChanged(at: Int64, state: String)
    case keepAwakeChanged(at: Int64, state: WireKeepAwake)
    case alertRaised(at: Int64, alert: WireAlert)
    case alertCleared(at: Int64, alert: WireAlert)
}

extension WireEvent: Encodable {
    private enum Keys: String, CodingKey { case _tag, at, state, alert }

    package func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        switch self {
        case let .willSleep(at):
            try c.encode("WillSleep", forKey: ._tag)
            try c.encode(at, forKey: .at)
        case let .didWake(at):
            try c.encode("DidWake", forKey: ._tag)
            try c.encode(at, forKey: .at)
        case let .willPowerOff(at):
            try c.encode("WillPowerOff", forKey: ._tag)
            try c.encode(at, forKey: .at)
        case let .thermalChanged(at, state):
            try c.encode("ThermalChanged", forKey: ._tag)
            try c.encode(at, forKey: .at)
            try c.encode(state, forKey: .state)
        case let .keepAwakeChanged(at, state):
            try c.encode("KeepAwakeChanged", forKey: ._tag)
            try c.encode(at, forKey: .at)
            try c.encode(state, forKey: .state)
        case let .alertRaised(at, alert):
            try c.encode("AlertRaised", forKey: ._tag)
            try c.encode(at, forKey: .at)
            try c.encode(alert, forKey: .alert)
        case let .alertCleared(at, alert):
            try c.encode("AlertCleared", forKey: ._tag)
            try c.encode(at, forKey: .at)
            try c.encode(alert, forKey: .alert)
        }
    }
}

package enum ClipKind: String, Codable, Sendable { case text, link, image, file, folder }

package struct MacClip: Codable, Equatable, Sendable {
    package let id: String
    package let kind: ClipKind
    package let at: Int64
    @Nullable package var source: String?
    @Nullable package var text: String?
    package var truncated: Bool
    @Nullable package var name: String?
    @Nullable package var mime: String?
    package var bytes: Int
    @Nullable package var files: Int?
    @Nullable package var thumb: String?

    @Nullable package var stored: String?

    @Nullable package var origin: String?
    package var pushed: Bool?

    package init(
        id: String, kind: ClipKind, at: Int64, source: String?, text: String? = nil, truncated: Bool = false,
        name: String? = nil, mime: String? = nil, bytes: Int = 0, files: Int? = nil, thumb: String? = nil,
        stored: String? = nil, origin: String? = nil, pushed: Bool? = nil
    ) {
        self.id = id
        self.kind = kind
        self.at = at
        self.source = source
        self.text = text
        self.truncated = truncated
        self.name = name
        self.mime = mime
        self.bytes = bytes
        self.files = files
        self.thumb = thumb
        self.stored = stored
        self.origin = origin
        self.pushed = pushed
    }
}

package struct ClipPolicy: Codable, Equatable, Sendable {
    package let enabled: Bool
    package let keepDays: Int

    package init(enabled: Bool, keepDays: Int) {
        self.enabled = enabled
        self.keepDays = keepDays
    }
}

package enum QueryResult: Equatable, Sendable {
    case history([WireSeries])
    case apps(WireApps)
    case clipboard(String?)
    case setGuard(GuardSettings)
    case clipMaterialize(stored: String, bytes: Int, files: Int?)
    case clipPut(placed: Int)
    case fsThumbs([WireThumb])
    case fsOpen
    case diskUsage(WireDiskReport)
    case diskSize(WireDiskReport)
}

package struct WireThumb: Codable, Equatable, Sendable {
    package let path: String
    @Nullable package var jpeg: String?

    package init(path: String, jpeg: String? = nil) {
        self.path = path
        self.jpeg = jpeg
    }
}

extension QueryResult: Encodable {
    private enum Keys: String, CodingKey { case _tag, result, series, text, settings, stored, bytes, files, placed, thumbs, report }

    package func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        switch self {
        case let .history(series):
            try c.encode("History", forKey: ._tag)
            var result = c.nestedContainer(keyedBy: Keys.self, forKey: .result)
            try result.encode(series, forKey: .series)
        case let .apps(apps):
            try c.encode("Apps", forKey: ._tag)
            try c.encode(apps, forKey: .result)
        case let .clipboard(text):
            try c.encode("Clipboard", forKey: ._tag)
            try c.encode(Nullable(wrappedValue: text), forKey: .text)
        case let .setGuard(settings):
            try c.encode("SetGuard", forKey: ._tag)
            try c.encode(settings, forKey: .settings)
        case let .clipMaterialize(stored, bytes, files):
            try c.encode("ClipMaterialize", forKey: ._tag)
            try c.encode(stored, forKey: .stored)
            try c.encode(bytes, forKey: .bytes)
            try c.encode(Nullable(wrappedValue: files), forKey: .files)
        case let .clipPut(placed):
            try c.encode("ClipPut", forKey: ._tag)
            try c.encode(placed, forKey: .placed)
        case let .fsThumbs(thumbs):
            try c.encode("FsThumbs", forKey: ._tag)
            try c.encode(thumbs, forKey: .thumbs)
        case .fsOpen:
            try c.encode("FsOpen", forKey: ._tag)
        case let .diskUsage(report):
            try c.encode("DiskUsage", forKey: ._tag)
            try c.encode(report, forKey: .report)
        case let .diskSize(report):
            try c.encode("DiskSize", forKey: ._tag)
            try c.encode(report, forKey: .report)
        }
    }
}

package enum AdminOp: Equatable, Sendable {
    case createPairing
    case listDevices
    case revokeDevice(String)
    case setScopes(deviceId: String, scopes: [String])
    case resolvePairPrompt(id: String, allow: Bool)
    case fsDevices
    case fsRoots(device: String)
    case fsList(device: String, path: String, offset: Int)
    case fsThumbs(device: String, paths: [String])

    case fsPull(device: String, paths: [String], to: String? = nil)
    case fsRecent(device: String, kind: RecentKind, offset: Int)

    case fsPreview(device: String, path: String)
    case clipsFrom(device: String)
    case clearPhoneLogs
}

package enum RecentKind: String, Codable, CaseIterable, Sendable { case photos, screenshots, downloads, documents }

extension AdminOp: Encodable {
    private enum Keys: String, CodingKey { case _tag, deviceId, scopes, id, allow, device, path, paths, offset, kind, to }

    package func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        switch self {
        case .createPairing: try c.encode("CreatePairing", forKey: ._tag)
        case .listDevices: try c.encode("ListDevices", forKey: ._tag)
        case let .revokeDevice(id):
            try c.encode("RevokeDevice", forKey: ._tag)
            try c.encode(id, forKey: .deviceId)
        case let .setScopes(id, scopes):
            try c.encode("SetScopes", forKey: ._tag)
            try c.encode(id, forKey: .deviceId)
            try c.encode(scopes, forKey: .scopes)
        case let .resolvePairPrompt(id, allow):
            try c.encode("ResolvePairPrompt", forKey: ._tag)
            try c.encode(id, forKey: .id)
            try c.encode(allow, forKey: .allow)
        case .fsDevices:
            try c.encode("FsDevices", forKey: ._tag)
        case let .fsRoots(device):
            try c.encode("FsRoots", forKey: ._tag)
            try c.encode(device, forKey: .device)
        case let .fsList(device, path, offset):
            try c.encode("FsList", forKey: ._tag)
            try c.encode(device, forKey: .device)
            try c.encode(path, forKey: .path)
            try c.encode(offset, forKey: .offset)
        case let .fsThumbs(device, paths):
            try c.encode("FsThumbs", forKey: ._tag)
            try c.encode(device, forKey: .device)
            try c.encode(paths, forKey: .paths)
        case let .fsPull(device, paths, to):
            try c.encode("FsPull", forKey: ._tag)
            try c.encode(device, forKey: .device)
            try c.encode(paths, forKey: .paths)
            try c.encodeIfPresent(to, forKey: .to)
        case let .fsRecent(device, kind, offset):
            try c.encode("FsRecent", forKey: ._tag)
            try c.encode(device, forKey: .device)
            try c.encode(kind, forKey: .kind)
            try c.encode(offset, forKey: .offset)
        case let .fsPreview(device, path):
            try c.encode("FsPreview", forKey: ._tag)
            try c.encode(device, forKey: .device)
            try c.encode(path, forKey: .path)
        case let .clipsFrom(device):
            try c.encode("ClipsFrom", forKey: ._tag)
            try c.encode(device, forKey: .device)
        case .clearPhoneLogs:
            try c.encode("ClearPhoneLogs", forKey: ._tag)
        }
    }
}

package enum JSONValue: Codable, Equatable, Sendable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case null

    package init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() {
            self = .null
        } else if let value = try? c.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? c.decode(Double.self) {
            self = .number(value)
        } else {
            self = .string(try c.decode(String.self))
        }
    }

    package func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case let .string(value): try c.encode(value)
        case let .number(value): try c.encode(value)
        case let .bool(value): try c.encode(value)
        case .null: try c.encodeNil()
        }
    }
}

package enum FromApp: Equatable, Sendable {
    case hello(mac: WireMac, keepAwake: WireKeepAwake)
    case sample(WireSample)
    case processes(WireProcesses)
    case guardState(WireGuardState)
    case audio(WireAudio)
    case receipt(WireReceipt)
    case event(WireEvent)
    case result(id: String, ok: QueryResult?, error: String?)
    case admin(id: String, op: AdminOp)
    case log(level: String, kind: String, data: [String: JSONValue])
    case clip(MacClip)
    case clipPolicy(ClipPolicy)
    case clipClear
    case dropSend(to: [String], files: [MacDropFile])
    case dropDecision(id: String, accept: Bool)
    case dropCancel(id: String)
    case dropPause(id: String, paused: Bool)
    case dropPolicy(DropPolicy)
    case fsPolicy(access: String)
    case terminalEnd(id: String?, deviceId: String?)
}

extension FromApp: Encodable {
    private enum Keys: String, CodingKey { case t, v, mac, keepAwake, data, receipt, event, id, ok, error, op, level, kind, clip, policy, to, files, accept, paused, access, deviceId }

    package func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        switch self {
        case let .hello(mac, keepAwake):
            try c.encode("hello", forKey: .t)
            try c.encode(1, forKey: .v)
            try c.encode(mac, forKey: .mac)
            try c.encode(keepAwake, forKey: .keepAwake)
        case let .sample(sample):
            try c.encode("sample", forKey: .t)
            try c.encode(sample, forKey: .data)
        case let .processes(snapshot):
            try c.encode("processes", forKey: .t)
            try c.encode(snapshot, forKey: .data)
        case let .guardState(state):
            try c.encode("guard", forKey: .t)
            try c.encode(state, forKey: .data)
        case let .audio(state):
            try c.encode("audio", forKey: .t)
            try c.encode(state, forKey: .data)
        case let .receipt(receipt):
            try c.encode("receipt", forKey: .t)
            try c.encode(receipt, forKey: .receipt)
        case let .event(event):
            try c.encode("event", forKey: .t)
            try c.encode(event, forKey: .event)
        case let .result(id, ok, error):
            try c.encode("result", forKey: .t)
            try c.encode(id, forKey: .id)
            if let ok { try c.encode(ok, forKey: .ok) } else { try c.encodeNil(forKey: .ok) }
            try c.encode(Nullable(wrappedValue: error), forKey: .error)
        case let .admin(id, op):
            try c.encode("admin", forKey: .t)
            try c.encode(id, forKey: .id)
            try c.encode(op, forKey: .op)
        case let .log(level, kind, data):
            try c.encode("log", forKey: .t)
            try c.encode(level, forKey: .level)
            try c.encode(kind, forKey: .kind)
            try c.encode(data, forKey: .data)
        case let .clip(clip):
            try c.encode("clip", forKey: .t)
            try c.encode(clip, forKey: .clip)
        case let .clipPolicy(policy):
            try c.encode("clipPolicy", forKey: .t)
            try c.encode(policy, forKey: .policy)
        case .clipClear:
            try c.encode("clipClear", forKey: .t)
        case let .dropSend(to, files):
            try c.encode("dropSend", forKey: .t)
            try c.encode(to, forKey: .to)
            try c.encode(files, forKey: .files)
        case let .dropDecision(id, accept):
            try c.encode("dropDecision", forKey: .t)
            try c.encode(id, forKey: .id)
            try c.encode(accept, forKey: .accept)
        case let .dropCancel(id):
            try c.encode("dropCancel", forKey: .t)
            try c.encode(id, forKey: .id)
        case let .dropPause(id, paused):
            try c.encode("dropPause", forKey: .t)
            try c.encode(id, forKey: .id)
            try c.encode(paused, forKey: .paused)
        case let .dropPolicy(policy):
            try c.encode("dropPolicy", forKey: .t)
            try c.encode(policy, forKey: .policy)
        case let .fsPolicy(access):
            try c.encode("fsPolicy", forKey: .t)
            try c.encode(access, forKey: .access)
        case let .terminalEnd(id, deviceId):
            try c.encode("terminalEnd", forKey: .t)
            try c.encode(Nullable(wrappedValue: id), forKey: .id)
            try c.encode(Nullable(wrappedValue: deviceId), forKey: .deviceId)
        }
    }
}
