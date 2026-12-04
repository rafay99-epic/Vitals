import Foundation

/// The readings the WidgetKit widgets show, written by the app as `widget.json`
/// in its App Group container and read by the sandboxed extension. A nil field
/// is "no reading", never 0: the widget shows "—" or says what's missing.
package struct WidgetSnapshot: Codable, Sendable, Equatable {
    /// Older than this, the widget says Vitals isn't running instead of
    /// showing old numbers.
    package static let staleAfter: TimeInterval = 30 * 60
    package static let fileName = "widget.json"

    package var takenAt: Date
    /// `VitalsChannel` of the writing app: stable, nightly or dev.
    package var channel: String
    package var temperatureUnit: TemperatureUnit
    package var cpu: CPU
    /// nil when memory stats couldn't be read.
    package var memory: Memory?
    /// nil when there's no readable GPU, or it wasn't sampled this tick.
    package var gpu: GPU?
    /// nil when the SMC isn't readable (no fan sensor). Empty `fans` = fanless.
    package var fans: Fans?
    /// nil on a Mac with no battery.
    package var battery: Battery?
    /// nil until the second sample: a rate needs two readings.
    package var network: Network?
    /// nil until the second sample, like `network`.
    package var disk: Disk?
    /// Boot volume capacity. nil when it couldn't be read.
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

    /// When this snapshot stops being shown.
    package var staleAt: Date { takenAt.addingTimeInterval(Self.staleAfter) }

    package enum TemperatureUnit: String, Codable, Sendable {
        case celsius, fahrenheit

        /// "45°" in this unit, from a °C reading.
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
        /// Average CPU die temperature in °C.
        package var temperature: Double?
        /// Overall utilization, 0...100.
        package var usage: Double?
        package var coreCount: Int
        package var thermal: Thermal
        /// Recent readings, oldest first, for the sparklines.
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
        /// Busy percentage, 0...100.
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
        /// Bytes per second, summed over interfaces.
        package var downPerSec: Double
        package var upPerSec: Double
        package var downHistory: [Double]
        /// The active link's friendly name ("Wi-Fi"), when known.
        package var interface: String?

        package init(downPerSec: Double, upPerSec: Double, downHistory: [Double] = [], interface: String? = nil) {
            self.downPerSec = downPerSec
            self.upPerSec = upPerSec
            self.downHistory = downHistory
            self.interface = interface
        }
    }

    package struct Disk: Codable, Sendable, Equatable {
        /// Bytes per second, summed over drives.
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

// MARK: - Storage on disk

extension WidgetSnapshot {
    /// The App Group id both the app and the extension carry in Info.plist
    /// (`VitalsAppGroup`, stamped per channel by build.sh). nil under
    /// `swift run` / `swift test`, which turns the writer off.
    package static func appGroupID(in bundle: Bundle = .main) -> String? {
        (bundle.infoDictionary?["VitalsAppGroup"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    }

    /// `widget.json` inside the group container, or nil without one.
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

    /// The last written snapshot, or nil when there's none (or it's unreadable).
    package static func read(from url: URL) -> WidgetSnapshot? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? decode(data)
    }
}

/// What a widget shows for a snapshot at a moment: readings, the stale notice,
/// or the waiting state before Vitals has written anything.
package enum WidgetState: Equatable, Sendable {
    case waiting
    case stale(since: Date)
    case live(WidgetSnapshot)

    package init(snapshot: WidgetSnapshot?, at now: Date) {
        guard let snapshot else { self = .waiting; return }
        self = snapshot.isStale(at: now) ? .stale(since: snapshot.takenAt) : .live(snapshot)
    }
}

/// Every widget the extension offers. The raw value is the WidgetKit `kind`,
/// so the app can tell which ones are placed (and whether any need the GPU).
package enum WidgetKindID: String, CaseIterable, Sendable {
    case cpu, cpuUsage, gpu, memory, battery, fan, network, disk, storage, combined

    /// Widgets that show GPU readings, which the app samples only on demand.
    package var needsGPU: Bool { self == .gpu || self == .combined }
}
