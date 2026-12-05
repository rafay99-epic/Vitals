import Testing
import Foundation
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

struct DiskHealthTests {
    @Test func dataUnitsConvertToBytes() {
        #expect(DiskHealthSnapshot.bytes(dataUnits: 0) == 0)
        #expect(DiskHealthSnapshot.bytes(dataUnits: 1) == 512_000)

        #expect(DiskHealthSnapshot.bytes(dataUnits: 86_291_465) == 44_181_230_080_000)
    }

    @Test func bytesClampInsteadOfOverflowing() {
        let huge = DiskHealthSnapshot.bytes(dataUnits: UInt64.max)
        #expect(huge == Int64.max)
        #expect(huge > 0)
    }

    @Test func conditionReadsTheCriticalWarningBitfield() {
        #expect(DiskHealthSnapshot.condition(criticalWarning: 0) == "Healthy")

        #expect(DiskHealthSnapshot.condition(criticalWarning: 1) == "Service recommended")
        #expect(DiskHealthSnapshot.condition(criticalWarning: 0x10) == "Service recommended")
    }

    @Test func wearLevelFoldsInWarningAndSpareNotJustWear() {
        #expect(make(percentUsed: 1, criticalWarning: 0, spare: 100, threshold: 10).wearLevel == .normal)

        #expect(make(percentUsed: 85).wearLevel == .elevated)
        #expect(make(percentUsed: 100).wearLevel == .critical)

        #expect(make(percentUsed: 2, criticalWarning: 1).wearLevel == .critical)

        #expect(make(percentUsed: 2, spare: 5, threshold: 10).wearLevel == .elevated)
    }

    @Test func poweredOnTextRollsOverToDaysAfterADay() {
        #expect(make(powerOnHours: 10).poweredOnText == "10 h")
        #expect(make(powerOnHours: 23).poweredOnText == "23 h")
        #expect(make(powerOnHours: 24).poweredOnText == "1 day")
        #expect(make(powerOnHours: 47).poweredOnText == "1 day")
        #expect(make(powerOnHours: 48).poweredOnText == "2 days")
        #expect(make(powerOnHours: 1012).poweredOnText == "42 days")
    }

    @Test func trimTextIsHonestAboutTheUnknownCase() {
        #expect(make(trim: true).trimText == "Supported")
        #expect(make(trim: false).trimText == "Not supported")
        #expect(make(trim: nil).trimText == "Unknown")
    }

    private func make(percentUsed: Int = 0, criticalWarning: Int = 0,
                      spare: Int = 100, threshold: Int = 10, powerOnHours: Int = 0,
                      trim: Bool? = nil) -> DiskHealthSnapshot {
        DiskHealthSnapshot(
            model: nil, capacityBytes: nil, percentUsed: percentUsed,
            bytesWritten: 0, bytesRead: 0, powerOnHours: powerOnHours, powerCycles: 0,
            unsafeShutdowns: 0, availableSpare: spare, availableSpareThreshold: threshold,
            mediaErrors: 0, temperature: nil, criticalWarning: criticalWarning,
            trimSupported: trim
        )
    }

    @Test func liveReadStaysInSaneRanges() {
        guard let disk = DiskHealth.read() else { return }
        #expect(disk.percentUsed >= 0)
        #expect(disk.bytesWritten >= 0)
        #expect(disk.bytesRead >= 0)
        #expect(disk.powerOnHours >= 0)
        #expect(disk.availableSpare >= 0 && disk.availableSpare <= 100)
        if let temp = disk.temperature {
            #expect(temp > -40 && temp < 120)
        }
    }
}
