import Foundation
import IOKit
import Metal

package struct GPUSnapshot: Equatable {
    package let name: String?

    package let utilization: Double?

    package let rendererUtilization: Double?

    package let tilerUtilization: Double?
    package let coreCount: Int?

    package let memoryUsed: UInt64?

    package let memoryAllocated: UInt64?

    package let memoryTotal: UInt64?

    package init(name: String?, utilization: Double?,
         rendererUtilization: Double? = nil, tilerUtilization: Double? = nil,
         coreCount: Int? = nil,
         memoryUsed: UInt64?, memoryAllocated: UInt64? = nil, memoryTotal: UInt64?) {
        self.name = name
        self.utilization = utilization
        self.rendererUtilization = rendererUtilization
        self.tilerUtilization = tilerUtilization
        self.coreCount = coreCount
        self.memoryUsed = memoryUsed
        self.memoryAllocated = memoryAllocated
        self.memoryTotal = memoryTotal
    }
}

package final class GPUSampler {
    private lazy var device: (name: String?, memoryTotal: UInt64?) = {
        guard let device = MTLCreateSystemDefaultDevice() else { return (nil, nil) }
        return (device.name, device.recommendedMaxWorkingSetSize)
    }()
    private lazy var coreCount: Int? = Self.gpuCoreCount()

    private lazy var accelerator: io_service_t = Self.findAccelerator()

    deinit {
        if accelerator != 0 { IOObjectRelease(accelerator) }
    }

    package func sample() -> GPUSnapshot? {
        let name = device.name

        let perf = accelerator == 0 ? nil : IORegistryEntryCreateCFProperty(
            accelerator, "PerformanceStatistics" as CFString, kCFAllocatorDefault, 0
        )?.takeRetainedValue() as? [String: Any]
        let utilization = perf?["Device Utilization %"] as? Int
        let renderer = perf?["Renderer Utilization %"] as? Int
        let tiler = perf?["Tiler Utilization %"] as? Int
        let memoryUsed = perf?["In use system memory"] as? Int ?? perf?["Alloc system memory"] as? Int
        let memoryAllocated = perf?["Alloc system memory"] as? Int

        if utilization == nil && memoryUsed == nil && name == nil { return nil }

        func percent(_ value: Int?) -> Double? { value.map { min(max(Double($0), 0), 100) } }

        return GPUSnapshot(
            name: name,
            utilization: percent(utilization),
            rendererUtilization: percent(renderer),
            tilerUtilization: percent(tiler),
            coreCount: coreCount,
            memoryUsed: memoryUsed.map(UInt64.init),
            memoryAllocated: memoryAllocated.map(UInt64.init),
            memoryTotal: device.memoryTotal
        )
    }

    private static func findAccelerator() -> io_service_t {
        var iterator: io_iterator_t = 0
        guard IOServiceGetMatchingServices(kIOMainPortDefault,
                                           IOServiceMatching("IOAccelerator"),
                                           &iterator) == KERN_SUCCESS else { return 0 }
        defer { IOObjectRelease(iterator) }

        var service = IOIteratorNext(iterator)
        while service != 0 {
            if let stats = IORegistryEntryCreateCFProperty(service, "PerformanceStatistics" as CFString,
                                                           kCFAllocatorDefault, 0) {
                stats.release()
                return service
            }
            IOObjectRelease(service)
            service = IOIteratorNext(iterator)
        }
        return 0
    }

    private static func gpuCoreCount() -> Int? {
        var iterator: io_iterator_t = 0
        guard IOServiceGetMatchingServices(kIOMainPortDefault,
                                           IOServiceMatching("IOAccelerator"),
                                           &iterator) == KERN_SUCCESS else { return nil }
        defer { IOObjectRelease(iterator) }

        let options = IOOptionBits(kIORegistryIterateRecursively | kIORegistryIterateParents)
        while case let service = IOIteratorNext(iterator), service != 0 {
            defer { IOObjectRelease(service) }
            if let value = IORegistryEntrySearchCFProperty(
                service, kIOServicePlane, "gpu-core-count" as CFString,
                kCFAllocatorDefault, options) as? Int, value > 0 {
                return value
            }
        }
        return nil
    }

    package init() {}
}
