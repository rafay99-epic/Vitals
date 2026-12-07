import Foundation

package actor SensorSampler {
    package struct Snapshot {
        package let sensors: [Sensor]
        package let fans: [SMC.Fan]
        package let hasSMC: Bool
        package let cpuUsage: CPUUsage?
        package let memory: MemorySnapshot?
        package let topProcesses: [ProcessSampler.Process]
        package let topMemoryProcesses: [ProcessSampler.Process]
        package let battery: BatterySnapshot?
        package let gpu: GPUSnapshot?
        package let power: PowerSnapshot?

        package let systemWatts: Double?
        package let diskHealth: DiskHealthSnapshot?
        package let network: NetworkSnapshot?
        package let diskIO: DiskIOSnapshot?
        package let processTable: [ProcessSampler.Row]

        package init(sensors: [Sensor], fans: [SMC.Fan], hasSMC: Bool, cpuUsage: CPUUsage? = nil, memory: MemorySnapshot? = nil, topProcesses: [ProcessSampler.Process], topMemoryProcesses: [ProcessSampler.Process], battery: BatterySnapshot? = nil, gpu: GPUSnapshot? = nil, power: PowerSnapshot? = nil, systemWatts: Double? = nil, diskHealth: DiskHealthSnapshot? = nil, network: NetworkSnapshot? = nil, diskIO: DiskIOSnapshot? = nil, processTable: [ProcessSampler.Row]) {
            self.sensors = sensors
            self.fans = fans
            self.hasSMC = hasSMC
            self.cpuUsage = cpuUsage
            self.memory = memory
            self.topProcesses = topProcesses
            self.topMemoryProcesses = topMemoryProcesses
            self.battery = battery
            self.gpu = gpu
            self.power = power
            self.systemWatts = systemWatts
            self.diskHealth = diskHealth
            self.network = network
            self.diskIO = diskIO
            self.processTable = processTable
        }
    }

    private let hid = HIDSensors()
    private let smc = SMC()
    private let cpuSampler = CPUUsageSampler()
    private let processSampler = ProcessSampler()
    private let gpu = GPUSampler()
    private let power = SoCPowerSampler()

    private let network = NetworkStats()
    private let disk = DiskStats()

    private var batteryHealth: Double?
    private var batteryHealthCheckedAt = Date.distantPast
    private static let batteryHealthInterval: TimeInterval = 12 * 3600

    private var battery: BatterySnapshot?
    private var batteryReadAt = Date.distantPast
    private static let idleBatteryInterval: TimeInterval = 10

    private var diskHealth: DiskHealthSnapshot?
    private var diskHealthCheckedAt = Date.distantPast
    private static let diskHealthInterval: TimeInterval = 300

    package struct Needs {
        package var topProcesses = false
        package var gpu = false
        package var power = false

        package var networkDetails = false
        package var processTable = false

        package var battery = false

        package var peripheralTemps = false

        package init(topProcesses: Bool = false, gpu: Bool = false, power: Bool = false, networkDetails: Bool = false, processTable: Bool = false, battery: Bool = false, peripheralTemps: Bool = false) {
            self.topProcesses = topProcesses
            self.gpu = gpu
            self.power = power
            self.networkDetails = networkDetails
            self.processTable = processTable
            self.battery = battery
            self.peripheralTemps = peripheralTemps
        }
    }

    private var previousNeeds = Needs()

    package func sample(_ needs: Needs) -> Snapshot {
        defer { previousNeeds = needs }

        return autoreleasepool {
            let battery = readBattery(live: needs.battery)
            refreshDiskHealthIfStale()
            let sweep = needs.topProcesses || needs.processTable
            var processes = sweep ? processSampler.sample(top: 5, includeTable: needs.processTable) : .empty
            if !(previousNeeds.topProcesses || previousNeeds.processTable) {
                processes = ProcessSampler.Sampled(byCPU: [], byMemory: [], table: processes.table)
            }
            var powerReading = needs.power ? power.sample() : nil
            if !previousNeeds.power { powerReading = nil }
            return Snapshot(
                sensors: Sensor.classify(hid.read(needs.peripheralTemps ? [.cpu, .gpu, .storage, .battery] : [.cpu, .gpu]))
                    .sorted { $0.label.localizedStandardCompare($1.label) == .orderedAscending },
                fans: smc?.fans() ?? [],
                hasSMC: smc != nil,
                cpuUsage: cpuSampler.sample(),
                memory: MemoryStats.read(),
                topProcesses: processes.byCPU,
                topMemoryProcesses: processes.byMemory,
                battery: battery,
                gpu: needs.gpu ? gpu.sample() : nil,
                power: powerReading,
                systemWatts: needs.power ? smc?.read("PSTR").flatMap { $0 > 0 ? $0 : nil } : nil,
                diskHealth: diskHealth,

                network: network.sample(includeDetails: needs.networkDetails),
                diskIO: disk.sample(),
                processTable: processes.table
            )
        }
    }

    private func readBattery(live: Bool) -> BatterySnapshot? {
        let now = Date()
        guard live || now.timeIntervalSince(batteryReadAt) >= Self.idleBatteryInterval else { return battery }
        batteryReadAt = now
        let packTemperature = smc?.read("TB0T").flatMap { (1..<100).contains($0) ? $0 : nil }
        battery = Battery.read(officialHealth: batteryHealth, fallbackTemperature: packTemperature)
        if battery != nil { refreshBatteryHealthIfStale() }
        return battery
    }

    private func refreshDiskHealthIfStale() {
        guard Date().timeIntervalSince(diskHealthCheckedAt) >= Self.diskHealthInterval else { return }
        diskHealthCheckedAt = Date()
        Task.detached { [weak self] in
            let value = DiskHealth.read()
            await self?.storeDiskHealth(value)
        }
    }

    private func storeDiskHealth(_ value: DiskHealthSnapshot?) {
        if let value { diskHealth = value }
    }

    private func refreshBatteryHealthIfStale() {
        guard Date().timeIntervalSince(batteryHealthCheckedAt) >= Self.batteryHealthInterval else { return }
        batteryHealthCheckedAt = Date()
        Task.detached { [weak self] in
            let value = BatteryHealth.maximumCapacityPercent()
            await self?.storeBatteryHealth(value)
        }
    }

    private func storeBatteryHealth(_ value: Double?) {
        if let value { batteryHealth = value }
    }

    package init() {}
}
