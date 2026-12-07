import Testing
import Foundation
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

struct CPUUsageTests {
    private func core(busy: UInt32, idle: UInt32) -> [UInt32] { [busy, 0, idle, 0] }

    @Test func overallIsBusyOverTotal() {
        let prev = [core(busy: 0, idle: 0), core(busy: 0, idle: 0)]
        let now  = [core(busy: 50, idle: 50), core(busy: 50, idle: 50)]
        let usage = CPUUsageSampler.clusterUsage(ticks: now, previous: prev, clusters: nil)
        #expect(usage?.overall == 50)
        #expect(usage?.performance == nil)
        #expect(usage?.efficiency == nil)
    }

    @Test func splitsBusyPerfFromIdleEfficiency() {
        let prev = Array(repeating: core(busy: 0, idle: 0), count: 4)
        let now = [core(busy: 0, idle: 100), core(busy: 0, idle: 100),
                   core(busy: 100, idle: 0), core(busy: 100, idle: 0)]
        let usage = CPUUsageSampler.clusterUsage(
            ticks: now, previous: prev, clusters: (performance: 2..<4, efficiency: 0..<2))
        #expect(usage?.performance == 100)
        #expect(usage?.efficiency == 0)
        #expect(usage?.overall == 50)
    }

    @Test func splitDroppedWhenRangesDontTileCoreCount() {
        let prev = Array(repeating: core(busy: 0, idle: 0), count: 4)
        let now = Array(repeating: core(busy: 100, idle: 0), count: 4)
        let usage = CPUUsageSampler.clusterUsage(
            ticks: now, previous: prev, clusters: (performance: 2..<3, efficiency: 0..<2))
        #expect(usage?.overall == 100)
        #expect(usage?.performance == nil)
        #expect(usage?.efficiency == nil)
    }

    @Test func allIdleIsZero() {
        let usage = CPUUsageSampler.clusterUsage(
            ticks: [core(busy: 0, idle: 100)], previous: [core(busy: 0, idle: 0)], clusters: nil)
        #expect(usage?.overall == 0)
    }

    @Test func perCoreFilledWhenSplitTrusted() {
        let prev = Array(repeating: core(busy: 0, idle: 0), count: 4)
        let now = [core(busy: 0, idle: 100), core(busy: 0, idle: 100),
                   core(busy: 100, idle: 0), core(busy: 100, idle: 0)]
        let usage = CPUUsageSampler.clusterUsage(
            ticks: now, previous: prev, clusters: (performance: 2..<4, efficiency: 0..<2))
        #expect(usage?.perCore.count == 4)

        #expect(usage?.perCore.map(\.id) == [0, 1, 2, 3])
        #expect(usage?.perCore.map(\.isPerformance) == [false, false, true, true])
        #expect(usage?.perCore.map(\.percent) == [0, 0, 100, 100])
    }

    @Test func perCoreEmptyWhenSplitNotTrusted() {
        let prev = Array(repeating: core(busy: 0, idle: 0), count: 4)
        let now = Array(repeating: core(busy: 100, idle: 0), count: 4)
        #expect(CPUUsageSampler.clusterUsage(ticks: now, previous: prev, clusters: nil)?.perCore.isEmpty == true)
        #expect(CPUUsageSampler.clusterUsage(
            ticks: now, previous: prev, clusters: (performance: 2..<3, efficiency: 0..<2))?.perCore.isEmpty == true)
    }
}
