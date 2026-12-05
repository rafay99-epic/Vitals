import Foundation
import VitalsMachine

package enum Probe {
    package static func run() {
        print("== Vitals probe ==")
        print(HardwareInfo.chipName, "·", HardwareInfo.osVersion)

        let readings = HIDSensors(keepUnused: true).read([.cpu, .gpu, .storage, .battery, .other])
        print("\n\(readings.count) temperature sensors:")
        for reading in readings.sorted(by: { $0.name < $1.name }) {
            print(String(format: "  %@ %6.2f °C", padded(reading.name, 36), reading.celsius))
        }

        if let smc = SMC() {
            let fans = smc.fans()
            print("\n\(fans.count) fans:")
            for fan in fans {
                let mode = fan.isManual.map { $0 ? "manual" : "auto" } ?? "unknown"
                let rawMode = smc.read("F\(fan.id)Md").map { String($0) } ?? "n/a"
                print("  Fan \(fan.id): \(Int(fan.rpm)) rpm, \(mode) [F\(fan.id)Md=\(rawMode)] (target \(Int(fan.targetRPM)), range \(Int(fan.minRPM))–\(Int(fan.maxRPM)))")
            }
        } else {
            print("\nSMC: connection failed")
        }

        if let memory = MemoryStats.read() {
            print(String(format: "\nMemory: %.1f / %.0f GB used (app %.1f, wired %.1f, compressed %.1f, cached %.1f)",
                         gigabytes(memory.used), gigabytes(memory.total),
                         gigabytes(memory.app), gigabytes(memory.wired),
                         gigabytes(memory.compressed), gigabytes(memory.cached)))
            print(String(format: "Swap: %.2f / %.1f GB · pressure %@",
                         gigabytes(memory.swapUsed), gigabytes(memory.swapTotal), memory.pressure.label))
        }

        if let battery = Battery.read() {
            print(String(
                format: "\nBattery: %.0f%%, health %@, %@ cycles, %@",
                battery.percent,
                battery.healthPercent.map { String(format: "%.0f%%", $0) } ?? "n/a",
                battery.cycleCount.map(String.init) ?? "n/a",
                battery.isCharging ? "charging" : (battery.externalPower ? "on AC" : "on battery")
            ))
        } else {
            print("\nBattery: not found")
        }

        let processSampler = ProcessSampler()
        _ = processSampler.sample(top: 5)
        Thread.sleep(forTimeInterval: 1.0)
        print("\nTop processes:")
        for process in processSampler.sample(top: 5).byCPU {
            print(String(format: "  %@ %5.1f%%", padded(process.name, 30), process.cpuPercent))
        }
    }

    private static func padded(_ text: String, _ width: Int) -> String {
        text.padding(toLength: max(width, text.count), withPad: " ", startingAt: 0)
    }

    private static func gigabytes(_ bytes: UInt64) -> Double { Double(bytes) / 1_073_741_824 }
}
