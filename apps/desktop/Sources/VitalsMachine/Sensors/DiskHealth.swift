import Foundation
import IOKit
import PrivateSensors

package struct DiskHealthSnapshot: Equatable {
    package let model: String?
    package let capacityBytes: Int64?

    package let percentUsed: Int

    package let bytesWritten: Int64
    package let bytesRead: Int64
    package let powerOnHours: Int
    package let powerCycles: Int
    package let unsafeShutdowns: Int
    package let availableSpare: Int
    package let availableSpareThreshold: Int
    package let mediaErrors: Int

    package let temperature: Double?

    package let criticalWarning: Int

    package let trimSupported: Bool?

    package var trimText: String {
        guard let trimSupported else { return "Unknown" }
        return trimSupported ? "Supported" : "Not supported"
    }

    package static func bytes(dataUnits: UInt64) -> Int64 {
        let (product, overflow) = dataUnits.multipliedReportingOverflow(by: 512_000)
        if overflow || product > UInt64(Int64.max) { return Int64.max }
        return Int64(product)
    }

    package static func condition(criticalWarning: Int) -> String {
        criticalWarning == 0 ? "Healthy" : "Service recommended"
    }

    package enum WearLevel { case normal, elevated, critical }

    package var wearLevel: WearLevel {
        if criticalWarning != 0 || percentUsed >= 100 { return .critical }
        if percentUsed >= 80 || availableSpare < availableSpareThreshold { return .elevated }
        return .normal
    }

    package var poweredOnText: String {
        guard powerOnHours >= 24 else { return "\(powerOnHours) h" }
        let days = powerOnHours / 24
        return days == 1 ? "1 day" : "\(days) days"
    }

    package init(model: String? = nil, capacityBytes: Int64? = nil, percentUsed: Int, bytesWritten: Int64, bytesRead: Int64, powerOnHours: Int, powerCycles: Int, unsafeShutdowns: Int, availableSpare: Int, availableSpareThreshold: Int, mediaErrors: Int, temperature: Double? = nil, criticalWarning: Int, trimSupported: Bool? = nil) {
        self.model = model
        self.capacityBytes = capacityBytes
        self.percentUsed = percentUsed
        self.bytesWritten = bytesWritten
        self.bytesRead = bytesRead
        self.powerOnHours = powerOnHours
        self.powerCycles = powerCycles
        self.unsafeShutdowns = unsafeShutdowns
        self.availableSpare = availableSpare
        self.availableSpareThreshold = availableSpareThreshold
        self.mediaErrors = mediaErrors
        self.temperature = temperature
        self.criticalWarning = criticalWarning
        self.trimSupported = trimSupported
    }
}

package enum DiskHealth {
    package static func read() -> DiskHealthSnapshot? {
        var raw = VitalsDiskSMART()
        guard vitals_nvme_smart_read(&raw) == 1, raw.valid == 1 else { return nil }

        let (model, capacity) = identity()

        let temperature = raw.temperature_k > 0 ? Double(raw.temperature_k) - 273.15 : nil
        let trim: Bool? = raw.trim_known == 1 ? (raw.trim_supported == 1) : nil

        func clampInt(_ value: UInt64) -> Int { Int(min(value, UInt64(Int.max))) }

        return DiskHealthSnapshot(
            model: model,
            capacityBytes: capacity,
            percentUsed: Int(raw.percentage_used),
            bytesWritten: DiskHealthSnapshot.bytes(dataUnits: raw.data_units_written),
            bytesRead: DiskHealthSnapshot.bytes(dataUnits: raw.data_units_read),
            powerOnHours: clampInt(raw.power_on_hours),
            powerCycles: clampInt(raw.power_cycles),
            unsafeShutdowns: clampInt(raw.unsafe_shutdowns),
            availableSpare: Int(raw.available_spare),
            availableSpareThreshold: Int(raw.available_spare_threshold),
            mediaErrors: clampInt(raw.media_errors),
            temperature: temperature,
            criticalWarning: Int(raw.critical_warning),
            trimSupported: trim
        )
    }

    private static func identity() -> (model: String?, capacityBytes: Int64?) {
        var iterator: io_iterator_t = 0
        guard IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching("IONVMeController"), &iterator) == KERN_SUCCESS else {
            return (nil, nil)
        }
        defer { IOObjectRelease(iterator) }

        let controller = IOIteratorNext(iterator)
        guard controller != 0 else { return (nil, nil) }
        defer { IOObjectRelease(controller) }
        let extra = IOIteratorNext(iterator)
        guard extra == 0 else { IOObjectRelease(extra); return (nil, nil) }

        var propsRef: Unmanaged<CFMutableDictionary>?
        guard IORegistryEntryCreateCFProperties(controller, &propsRef, kCFAllocatorDefault, 0) == KERN_SUCCESS,
              let props = propsRef?.takeRetainedValue() as? [String: Any]
        else { return (nil, nil) }

        let model = (props["Model Number"] as? String)?.trimmingCharacters(in: .whitespaces)
        let characteristics = props["Controller Characteristics"] as? [String: Any]
        let capacity = (characteristics?["capacity"] as? Int).map(Int64.init)
        return (model?.isEmpty == false ? model : nil, capacity)
    }
}
