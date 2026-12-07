import Testing
import Foundation
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

@MainActor
struct PowerThrottleTests {
    @Test func acUsesBaseInterval() {
        #expect(PowerThrottle.interval(base: 2, isOnBattery: false, isLowPowerMode: false, reduceOnBattery: true) == 2)
        #expect(PowerThrottle.interval(base: 1, isOnBattery: false, isLowPowerMode: false, reduceOnBattery: true) == 1)
        #expect(PowerThrottle.interval(base: 5, isOnBattery: false, isLowPowerMode: false, reduceOnBattery: true) == 5)
    }

    @Test func batteryDoublesCappedAtFive() {
        #expect(PowerThrottle.interval(base: 1, isOnBattery: true, isLowPowerMode: false, reduceOnBattery: true) == 2)
        #expect(PowerThrottle.interval(base: 2, isOnBattery: true, isLowPowerMode: false, reduceOnBattery: true) == 4)

        #expect(PowerThrottle.interval(base: 5, isOnBattery: true, isLowPowerMode: false, reduceOnBattery: true) == 5)
    }

    @Test func batteryRespectsReduceToggle() {
        #expect(PowerThrottle.interval(base: 1, isOnBattery: true, isLowPowerMode: false, reduceOnBattery: false) == 1)
        #expect(PowerThrottle.interval(base: 2, isOnBattery: true, isLowPowerMode: false, reduceOnBattery: false) == 2)
    }

    @Test func lowPowerFloorsAtTenRegardlessOfSource() {
        #expect(PowerThrottle.interval(base: 1, isOnBattery: true, isLowPowerMode: true, reduceOnBattery: true) == 10)
        #expect(PowerThrottle.interval(base: 2, isOnBattery: false, isLowPowerMode: true, reduceOnBattery: false) == 10)
        #expect(PowerThrottle.interval(base: 5, isOnBattery: false, isLowPowerMode: true, reduceOnBattery: true) == 10)
    }

    @Test func neverBelowHalfSecond() {
        #expect(PowerThrottle.interval(base: 0, isOnBattery: false, isLowPowerMode: false, reduceOnBattery: false) == 0.5)
        #expect(PowerThrottle.interval(base: 0, isOnBattery: true, isLowPowerMode: false, reduceOnBattery: true) == 0.5)
    }

    private func freshSettings(_ id: String = #function) -> AppSettings {
        let name = "vitals.test.power.\(id)"
        let suite = UserDefaults(suiteName: name)!
        suite.removePersistentDomain(forName: name)
        return AppSettings(defaults: suite)
    }

    @Test func reduceOnBatteryShipsOnByDefault() {
        let settings = freshSettings()
        #expect(settings.reduceOnBattery == true)
    }

    @Test func effectiveIntervalFollowsPowerState() {
        let settings = freshSettings()
        settings.refreshInterval = 2
        settings._setPowerStateForTesting(isOnBattery: false, isLowPowerMode: false)
        #expect(settings.effectiveRefreshInterval == 2)
        settings._setPowerStateForTesting(isOnBattery: true, isLowPowerMode: false)
        #expect(settings.effectiveRefreshInterval == 4)

        settings._setPowerStateForTesting(isOnBattery: true, isLowPowerMode: true)
        #expect(settings.effectiveRefreshInterval == 10)
        settings._setPowerStateForTesting(isOnBattery: false, isLowPowerMode: true)
        #expect(settings.effectiveRefreshInterval == 10)

        settings._setPowerStateForTesting(isOnBattery: false, isLowPowerMode: false)
        #expect(settings.effectiveRefreshInterval == 2)
    }

    @Test func reduceOnBatteryOptOutRestoresFullRate() {
        let settings = freshSettings()
        settings.refreshInterval = 2
        settings._setPowerStateForTesting(isOnBattery: true, isLowPowerMode: false)
        settings.reduceOnBattery = false
        #expect(settings.effectiveRefreshInterval == 2)
    }
}
