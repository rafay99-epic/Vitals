import Foundation

package struct WidgetSnapshot: Codable, Sendable, Equatable {
    package static let staleAfter: TimeInterval = 30 * 60
    package static let fileName = "widget.json"

    package var takenAt: Date

    package var channel: String
    package var temperatureUnit: TemperatureUnit
    package var cpu: CPU

    package var memory: Memory?

    package var gpu: GPU?

    package var fans: Fans?

    package var battery: Battery?

    package var network: Network?

    package var disk: Disk?

    package var storage: Storage?

    package init(takenAt: Date, channel: String, temperatureUnit: TemperatureUnit, cpu: CPU,
                 memory: Memory? = nil, gpu: GPU? = nil, fans: Fans? = nil, battery: Battery? = nil,
                 network: Network? = nil, disk: Disk? = nil, storage: Storage? = nil) {
        self.takenAt = takenAt
        self.channel = channel
        self.temperatureUnit = temperatureUnit
        self.cpu = cpu
        self.memory = memory
        self.gpu = gpu
        self.fans = fans
        self.battery = battery
        self.network = network
        self.disk = disk
        self.storage = storage
    }

    package func isStale(at now: Date) -> Bool {
        now.timeIntervalSince(takenAt) > Self.staleAfter
    }

    package var staleAt: Date { takenAt.addingTimeInterval(Self.staleAfter) }

    package enum TemperatureUnit: String, Codable, Sendable {
        case celsius, fahrenheit

        package func format(_ celsius: Double) -> String {
            let value = self == .celsius ? celsius : celsius * 9 / 5 + 32
            return String(format: "%.0f°", value)
        }
    }

    package enum Thermal: String, Codable, Sendable {
        case nominal, fair, serious, critical

        package var label: String { rawValue.capitalized }
    }

    package enum Pressure: String, Codable, Sendable {
        case normal, warning, critical
    }

    package struct CPU: Codable, Sendable, Equatable {
        package var temperature: Double?

        package var usage: Double?
        package var coreCount: Int
        package var thermal: Thermal

        package var temperatureHistory: [Double]
        package var usageHistory: [Double]

        package init(temperature: Double?, usage: Double?, coreCount: Int, thermal: Thermal,
                     temperatureHistory: [Double] = [], usageHistory: [Double] = []) {
            self.temperature = temperature
            self.usage = usage
            self.coreCount = coreCount
            self.thermal = thermal
            self.temperatureHistory = temperatureHistory
            self.usageHistory = usageHistory
        }
    }

    package struct Memory: Codable, Sendable, Equatable {
        package var used: UInt64
        package var total: UInt64
        package var pressure: Pressure
        package var usedHistory: [Double]

        package init(used: UInt64, total: UInt64, pressure: Pressure, usedHistory: [Double] = []) {
            self.used = used
            self.total = total
            self.pressure = pressure
            self.usedHistory = usedHistory
        }

        package var usedFraction: Double { total > 0 ? Double(used) / Double(total) : 0 }
    }

    package struct GPU: Codable, Sendable, Equatable {
        package var utilization: Double?
        package var memoryUsed: UInt64?
        package var utilizationHistory: [Double]

        package init(utilization: Double?, memoryUsed: UInt64?, utilizationHistory: [Double] = []) {
            self.utilization = utilization
            self.memoryUsed = memoryUsed
            self.utilizationHistory = utilizationHistory
        }
    }

    package struct Fans: Codable, Sendable, Equatable {
        package struct Fan: Codable, Sendable, Equatable {
            package var rpm: Double
            package var maxRPM: Double

            package init(rpm: Double, maxRPM: Double) {
                self.rpm = rpm
                self.maxRPM = maxRPM
            }
        }

        package var fans: [Fan]

        package init(fans: [Fan]) { self.fans = fans }
    }

    package struct Battery: Codable, Sendable, Equatable {
        package var percent: Double
        package var isCharging: Bool
        package var externalPower: Bool
        package var fullyCharged: Bool
        package var minutesRemaining: Int?

        package init(percent: Double, isCharging: Bool, externalPower: Bool, fullyCharged: Bool, minutesRemaining: Int?) {
            self.percent = percent
            self.isCharging = isCharging
            self.externalPower = externalPower
            self.fullyCharged = fullyCharged
            self.minutesRemaining = minutesRemaining
        }
    }

    package struct Network: Codable, Sendable, Equatable {
        package var downPerSec: Double
        package var upPerSec: Double
        package var downHistory: [Double]

        package var interface: String?

        package init(downPerSec: Double, upPerSec: Double, downHistory: [Double] = [], interface: String? = nil) {
            self.downPerSec = downPerSec
            self.upPerSec = upPerSec
            self.downHistory = downHistory
            self.interface = interface
        }
    }

    package struct Disk: Codable, Sendable, Equatable {
        package var readPerSec: Double
        package var writePerSec: Double
        package var readHistory: [Double]

        package init(readPerSec: Double, writePerSec: Double, readHistory: [Double] = []) {
            self.readPerSec = readPerSec
            self.writePerSec = writePerSec
            self.readHistory = readHistory
        }
    }

    package struct Storage: Codable, Sendable, Equatable {
        package var free: Int64
        package var total: Int64

        package init(free: Int64, total: Int64) {
            self.free = free
            self.total = total
        }

        package var used: Int64 { max(0, total - free) }
        package var usedFraction: Double { total > 0 ? Double(used) / Double(total) : 0 }
    }
}

extension WidgetSnapshot {
    package static func appGroupID(in bundle: Bundle = .main) -> String? {
        (bundle.infoDictionary?["VitalsAppGroup"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    }

    package static func fileURL(appGroup: String) -> URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)?
            .appendingPathComponent(fileName)
    }

    package func encoded() throws -> Data {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .secondsSince1970
        return try encoder.encode(self)
    }

    package static func decode(_ data: Data) throws -> WidgetSnapshot {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .secondsSince1970
        return try decoder.decode(WidgetSnapshot.self, from: data)
    }

    package static func read(from url: URL) -> WidgetSnapshot? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? decode(data)
    }
}

package enum WidgetState: Equatable, Sendable {
    case waiting
    case stale(since: Date)
    case live(WidgetSnapshot)

    package init(snapshot: WidgetSnapshot?, at now: Date) {
        guard let snapshot else { self = .waiting; return }
        self = snapshot.isStale(at: now) ? .stale(since: snapshot.takenAt) : .live(snapshot)
    }
}

package enum WidgetKindID: String, CaseIterable, Sendable {
    case cpu, cpuUsage, gpu, memory, battery, fan, network, disk, storage, combined

    package var needsGPU: Bool { self == .gpu || self == .combined }
}
