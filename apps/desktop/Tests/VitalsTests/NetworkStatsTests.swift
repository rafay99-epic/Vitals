import Testing
import Foundation
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

struct NetworkStatsTests {
    @Test func normalDeltaIsBytesOverElapsed() {
        #expect(CounterRate.perSecond(previous: 1000, current: 2000, elapsed: 2) == 500)
    }

    @Test func zeroElapsedIsZero() {
        #expect(CounterRate.perSecond(previous: 0, current: 5000, elapsed: 0) == 0)
    }

    @Test func counterDecreaseIsZero() {
        #expect(CounterRate.perSecond(previous: 9000, current: 100, elapsed: 1) == 0)
    }

    @Test func equalCountersAreZero() {
        #expect(CounterRate.perSecond(previous: 4242, current: 4242, elapsed: 1) == 0)
    }

    @Test func largeValuesDoNotOverflow() {
        let previous: UInt64 = 5_000_000_000
        let current: UInt64 = 15_000_000_000
        #expect(CounterRate.perSecond(previous: previous, current: current, elapsed: 1) == 10_000_000_000)
    }

    @Test func rateFormatsAcrossMagnitudes() {
        #expect(NetworkFormat.rate(0) == "0 B/s")
        #expect(NetworkFormat.rate(-5) == "0 B/s")
        #expect(NetworkFormat.rate(540) == "540 B/s")
        #expect(NetworkFormat.rate(999) == "999 B/s")
        #expect(NetworkFormat.rate(1000) == "1.0 KB/s")
        #expect(NetworkFormat.rate(540_000) == "540 KB/s")
        #expect(NetworkFormat.rate(1_200_000) == "1.2 MB/s")
        #expect(NetworkFormat.rate(2_500_000_000) == "2.5 GB/s")
    }

    @Test func compactRateFormatsAcrossMagnitudes() {
        #expect(NetworkFormat.compactRate(0) == "0B")
        #expect(NetworkFormat.compactRate(-5) == "0B")
        #expect(NetworkFormat.compactRate(540) == "540B")
        #expect(NetworkFormat.compactRate(1000) == "1.0K")
        #expect(NetworkFormat.compactRate(540_000) == "540K")
        #expect(NetworkFormat.compactRate(1_200_000) == "1.2M")
        #expect(NetworkFormat.compactRate(2_500_000_000) == "2.5G")
    }

    @Test func bytesFormatsAcrossMagnitudes() {
        #expect(NetworkFormat.bytes(0) == "0 B")
        #expect(NetworkFormat.bytes(512) == "512 B")
        #expect(NetworkFormat.bytes(1000) == "1.0 KB")
        #expect(NetworkFormat.bytes(1_400_000_000) == "1.4 GB")
        #expect(NetworkFormat.bytes(2_000_000_000_000) == "2.0 TB")
    }

    @Test func countsPhysicalInterfacesOnly() {
        #expect(NetworkStats.isCountedInterface("en0"))
        #expect(NetworkStats.isCountedInterface("en5"))

        #expect(!NetworkStats.isCountedInterface("lo0"))
        #expect(!NetworkStats.isCountedInterface("utun0"))
        #expect(!NetworkStats.isCountedInterface("awdl0"))
        #expect(!NetworkStats.isCountedInterface("llw0"))
        #expect(!NetworkStats.isCountedInterface("bridge0"))
        #expect(!NetworkStats.isCountedInterface("gif0"))
        #expect(!NetworkStats.isCountedInterface("stf0"))
        #expect(!NetworkStats.isCountedInterface("ap1"))
        #expect(!NetworkStats.isCountedInterface("anpi0"))
        #expect(!NetworkStats.isCountedInterface("XHC20"))
    }
}
