import Testing
import Foundation
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

struct SystemHealthTests {
    @Test func thermalStateMapsToBands() {
        #expect(SystemHealth.thermalLevel(.nominal) == .good)
        #expect(SystemHealth.thermalLevel(.fair) == .elevated)
        #expect(SystemHealth.thermalLevel(.serious) == .high)
        #expect(SystemHealth.thermalLevel(.critical) == .critical)
    }

    @Test func memoryPressureMapsToBands() {
        #expect(SystemHealth.pressureLevel(.normal) == .good)
        #expect(SystemHealth.pressureLevel(.warning) == .elevated)
        #expect(SystemHealth.pressureLevel(.critical) == .critical)
    }

    @Test func temperatureBandsAreMonotonic() {
        #expect(SystemHealth.temperatureLevel(celsius: 55) == .good)
        #expect(SystemHealth.temperatureLevel(celsius: 80) == .elevated)
        #expect(SystemHealth.temperatureLevel(celsius: 90) == .high)
        #expect(SystemHealth.temperatureLevel(celsius: 99) == .critical)
    }

    @Test func fanNeverReadsWorseThanElevated() {
        #expect(SystemHealth.fanLevel(rpm: 6000, maxRPM: 6000) == .elevated)
        #expect(SystemHealth.fanLevel(rpm: 1200, maxRPM: 6000) == .good)

        #expect(SystemHealth.fanLevel(rpm: 0, maxRPM: 0) == .good)
    }

    @Test func throttlingTracksSeriousAndAbove() {
        #expect(!SystemHealth.isThrottling(.nominal))
        #expect(!SystemHealth.isThrottling(.fair))
        #expect(SystemHealth.isThrottling(.serious))
        #expect(SystemHealth.isThrottling(.critical))
    }

    @Test func worstSignalWins() {
        let levels: [SystemHealth.Level] = [.good, .critical, .elevated]
        #expect(levels.max() == .critical)
    }

    @Test func headlineCallsOutThrottling() {
        #expect(SystemHealth.headline(level: .good, throttling: false) == "Running smoothly")
        #expect(SystemHealth.headline(level: .high, throttling: true) == "Throttling to cool down")
        #expect(SystemHealth.headline(level: .critical, throttling: true) == "Throttling under heavy load")
    }
}

struct BatteryConditionTests {
    @Test func normalWhenNoPermanentFault() {
        #expect(BatterySnapshot.condition(permanentFailureStatus: 0) == "Normal")
        #expect(BatterySnapshot.condition(permanentFailureStatus: nil) == "Normal")
    }

    @Test func serviceRecommendedWhenFaultFlagged() {
        #expect(BatterySnapshot.condition(permanentFailureStatus: 1) == "Service Recommended")
        #expect(BatterySnapshot.condition(permanentFailureStatus: 64) == "Service Recommended")
    }
}

struct BatteryHealthTests {
    private func json(_ s: String) -> Data { s.data(using: .utf8)! }

    @Test func parsesMaximumCapacityFromRealShape() {
        let data = json("""
        {"SPPowerDataType":[{"sppower_battery_health_info":{"sppower_battery_cycle_count":173,"sppower_battery_health":"Good","sppower_battery_health_maximum_capacity":"95%"}}]}
        """)
        #expect(BatteryHealth.parse(data) == 95)
    }

    @Test func returnsNilWhenAbsentOrOutOfRange() {
        #expect(BatteryHealth.parse(json("{\"SPPowerDataType\":[{}]}")) == nil)
        #expect(BatteryHealth.parse(json("not json")) == nil)

        #expect(BatteryHealth.parse(json("""
        {"SPPowerDataType":[{"sppower_battery_health_info":{"sppower_battery_health_maximum_capacity":"150%"}}]}
        """)) == nil)
    }
}

struct AdapterInfoTests {
    @Test func parsesRealAdapterDict() {
        let adapter = AdapterInfo.parse(from: [
            "Watts": 96,
            "Voltage": 20_000,
            "Current": 3_000,
            "Description": "USB-C Power Adapter",
            "IsWireless": false,
        ])
        #expect(adapter?.watts == 96)
        #expect(adapter?.voltage == 20)
        #expect(adapter?.amperage == 3)
        #expect(adapter?.deliveredWatts == 60)
        #expect(adapter?.name == "USB-C Power Adapter")
        #expect(adapter?.isWireless == false)
    }

    @Test func nilWhenOnBattery() {
        #expect(AdapterInfo.parse(from: nil) == nil)
        #expect(AdapterInfo.parse(from: [:]) == nil)

        #expect(AdapterInfo.parse(from: ["FamilyCode": 0]) == nil)
    }

    @Test func toleratesMissingKeys() {
        let adapter = AdapterInfo.parse(from: ["Watts": 30])
        #expect(adapter != nil)
        #expect(adapter?.watts == 30)
        #expect(adapter?.voltage == nil)
        #expect(adapter?.deliveredWatts == nil)
        #expect(adapter?.name == nil)
        #expect(adapter?.isWireless == false)
    }

    @Test func nameFallsBackToDescriptionAndHonorsWireless() {
        let adapter = AdapterInfo.parse(from: ["Watts": 15, "Description": "magsafe", "IsWireless": true])
        #expect(adapter?.name == "magsafe")
        #expect(adapter?.isWireless == true)
    }
}
