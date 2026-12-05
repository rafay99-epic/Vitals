import Foundation
import IOKit
import IOKit.ps

package struct BatterySnapshot: Equatable {
    package let percent: Double
    package let isCharging: Bool
    package let externalPower: Bool
    package let fullyCharged: Bool
    /// System Settings' "Maximum Capacity" when available, else full-charge/design.
    package let healthPercent: Double?
    package let cycleCount: Int?
    /// Signed power flow in watts: positive while charging, negative on battery.
    package let watts: Double?
    package let timeRemainingMinutes: Int?
    /// Charge the battery was built to hold, in mAh.
    package let designCapacity: Int?
    /// Charge it can hold today (full-charge capacity), in mAh.
    package let maxCapacity: Int?
    /// Charge left right now, in mAh.
    package let remainingCapacity: Int?
    /// Cycles the battery is rated for.
    package let designCycleCount: Int?
    /// Pack temperature in °C.
    package let temperature: Double?
    /// Pack voltage in volts.
    package let voltage: Double?
    /// Signed current in amps: positive charging, negative discharging.
    package let amperage: Double?
    /// "Normal" or "Service Recommended".
    package let condition: String
    /// Nil on battery.
    package let adapter: AdapterInfo?

    /// Apple derives "Service Recommended" from the permanent-fault flag, not a
    /// capacity threshold.
    package static func condition(permanentFailureStatus: Int?) -> String {
        (permanentFailureStatus ?? 0) == 0 ? "Normal" : "Service Recommended"
    }

    package init(percent: Double, isCharging: Bool, externalPower: Bool, fullyCharged: Bool, healthPercent: Double? = nil, cycleCount: Int? = nil, watts: Double? = nil, timeRemainingMinutes: Int? = nil, designCapacity: Int? = nil, maxCapacity: Int? = nil, remainingCapacity: Int? = nil, designCycleCount: Int? = nil, temperature: Double? = nil, voltage: Double? = nil, amperage: Double? = nil, condition: String, adapter: AdapterInfo? = nil) {
        self.percent = percent
        self.isCharging = isCharging
        self.externalPower = externalPower
        self.fullyCharged = fullyCharged
        self.healthPercent = healthPercent
        self.cycleCount = cycleCount
        self.watts = watts
        self.timeRemainingMinutes = timeRemainingMinutes
        self.designCapacity = designCapacity
        self.maxCapacity = maxCapacity
        self.remainingCapacity = remainingCapacity
        self.designCycleCount = designCycleCount
        self.temperature = temperature
        self.voltage = voltage
        self.amperage = amperage
        self.condition = condition
        self.adapter = adapter
    }
}

/// The attached power adapter, from `AppleSmartBattery`'s `AdapterDetails`.
package struct AdapterInfo: Equatable {
    /// Rated wattage (`AdapterDetails["Watts"]`).
    package let watts: Int?
    /// Negotiated voltage in volts.
    package let voltage: Double?
    /// Negotiated current in amps.
    package let amperage: Double?
    /// Live delivered power (negotiated V × A).
    package let deliveredWatts: Double?
    package let name: String?
    package let isWireless: Bool

    /// Nil when no adapter is attached. Chargers report different subsets of
    /// keys, so every field is optional.
    package static func parse(from details: [String: Any]?) -> AdapterInfo? {
        guard let details, !details.isEmpty else { return nil }
        let watts = details["Watts"] as? Int
        let milliVolts = details["Voltage"] as? Int
        let milliAmps = details["Current"] as? Int
        // On battery macOS still leaves a stub dict like {"FamilyCode": 0}.
        // Require a real power figure before treating a charger as attached.
        guard watts != nil || milliVolts != nil || milliAmps != nil else { return nil }
        var delivered: Double?
        if let milliVolts, let milliAmps {
            delivered = Double(milliVolts) * Double(milliAmps) / 1_000_000
        }
        let rawName = (details["Name"] as? String) ?? (details["Description"] as? String)
        return AdapterInfo(
            watts: watts,
            voltage: milliVolts.map { Double($0) / 1000 },
            amperage: milliAmps.map { Double($0) / 1000 },
            deliveredWatts: delivered,
            name: (rawName?.isEmpty == false) ? rawName : nil,
            isWireless: details["IsWireless"] as? Bool ?? false
        )
    }

    package init(watts: Int? = nil, voltage: Double? = nil, amperage: Double? = nil, deliveredWatts: Double? = nil, name: String? = nil, isWireless: Bool) {
        self.watts = watts
        self.voltage = voltage
        self.amperage = amperage
        self.deliveredWatts = deliveredWatts
        self.name = name
        self.isWireless = isWireless
    }
}

package enum Battery {
    /// Looked up once and kept for the process lifetime (0 on a desktop).
    private static let service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("AppleSmartBattery"))

    /// True on any Mac with a battery, without waiting for the first sample.
    package static var isPresent: Bool { service != 0 }

    /// `officialHealth` is macOS's "Maximum Capacity" (see `BatteryHealth`),
    /// preferred so the app matches System Settings. The raw full-charge/design
    /// ratio is the fallback until it's read. `fallbackTemperature` covers macOS
    /// versions whose registry no longer carries the pack temperature.
    package static func read(officialHealth: Double? = nil, fallbackTemperature: Double? = nil) -> BatterySnapshot? {
        guard service != 0 else { return nil }

        var propsRef: Unmanaged<CFMutableDictionary>?
        guard IORegistryEntryCreateCFProperties(service, &propsRef, kCFAllocatorDefault, 0) == KERN_SUCCESS,
              let props = propsRef?.takeRetainedValue() as? [String: Any]
        else { return nil }

        // macOS 27 moved the capacity registers into `BatteryData`.
        let batteryData = props["BatteryData"] as? [String: Any]
        func int(_ key: String) -> Int? { props[key] as? Int ?? batteryData?[key] as? Int }
        func bool(_ key: String) -> Bool { props[key] as? Bool ?? false }

        // CurrentCapacity is a percentage on Apple Silicon, raw mAh on Intel.
        // Missing entirely means no battery, not 0%.
        guard var percent = int("CurrentCapacity").map(Double.init) else { return nil }
        if percent > 100, let raw = int("AppleRawCurrentCapacity"), let max = int("AppleRawMaxCapacity"), max > 0 {
            percent = Double(raw) / Double(max) * 100
        }

        let design = int("DesignCapacity")
        let maxCapacity = int("NominalChargeCapacity") ?? int("AppleRawMaxCapacity")

        var health = officialHealth
        if health == nil, let design, design > 0, let maxCapacity {
            health = Double(maxCapacity) / Double(design) * 100
        }

        let voltage = int("Voltage")
        let amperage = int("Amperage")
        var watts: Double?
        if let voltage, let amperage {
            watts = Double(voltage) * Double(amperage) / 1_000_000
        }

        // Hundredths of a degree Celsius.
        let temperature = int("Temperature").map { Double($0) / 100 } ?? fallbackTemperature

        // Same estimate the menu bar shows. Negative sentinels: -1 "still
        // calculating", -2 "unlimited / on AC". Both mean no estimate.
        let estimate = IOPSGetTimeRemainingEstimate()
        let timeRemaining = estimate > 0 ? Int(estimate / 60) : nil

        return BatterySnapshot(
            percent: min(max(percent, 0), 100),
            isCharging: bool("IsCharging"),
            externalPower: bool("ExternalConnected"),
            fullyCharged: bool("FullyCharged"),
            healthPercent: health,
            cycleCount: int("CycleCount"),
            watts: watts,
            timeRemainingMinutes: timeRemaining,
            designCapacity: design,
            maxCapacity: maxCapacity,
            remainingCapacity: int("RemainingCapacity") ?? int("AppleRawCurrentCapacity"),
            designCycleCount: int("DesignCycleCount9C"),
            temperature: temperature,
            voltage: voltage.map { Double($0) / 1000 },
            amperage: amperage.map { Double($0) / 1000 },
            condition: BatterySnapshot.condition(permanentFailureStatus: int("PermanentFailureStatus")),
            adapter: AdapterInfo.parse(from: props["AdapterDetails"] as? [String: Any])
        )
    }
}

/// System Settings' "Maximum Capacity". It's smoothed by a private framework and
/// matches no IORegistry register (the raw ratio reads a point or two lower), so
/// it comes from `system_profiler`. That spawns a process (~0.15 s): read it off
/// the main thread and cache it (the sampler does).
package enum BatteryHealth {
    /// Nil if there's no battery or the tool failed. Blocking.
    package static func maximumCapacityPercent() -> Double? {
        guard let data = runSystemProfiler() else { return nil }
        return parse(data)
    }

    /// Parses `sppower_battery_health_maximum_capacity` ("95%"). The JSON keys
    /// aren't localized.
    package static func parse(_ data: Data) -> Double? {
        guard let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let items = root["SPPowerDataType"] as? [[String: Any]] else { return nil }
        for item in items {
            if let info = item["sppower_battery_health_info"] as? [String: Any],
               let raw = info["sppower_battery_health_maximum_capacity"] as? String {
                let digits = raw.filter(\.isNumber)
                if let value = Double(digits), value > 0, value <= 100 { return value }
            }
        }
        return nil
    }

    private static func runSystemProfiler() -> Data? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/sbin/system_profiler")
        process.arguments = ["-json", "SPPowerDataType"]
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
            // SPPowerDataType output is small, so reading to EOF then waiting
            // can't deadlock on a full pipe.
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            return data.isEmpty ? nil : data
        } catch {
            Log.notice(.sensors, "battery: data process failed to launch", error: error)
            return nil
        }
    }
}
