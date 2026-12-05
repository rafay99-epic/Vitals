import Testing
import Foundation
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

/// One engine for every alert: the Mac's overheat rule lives next to the Guard
/// rules, keeps its own switch, and never reaches phones that can't decode it.
struct OverheatRuleTests {
    private static let start = Date(timeIntervalSince1970: 1_790_000_000)

    private func inputs(at offset: TimeInterval, temp: Double?, thermal: Int = 0) -> RuleEngine.Inputs {
        RuleEngine.Inputs(
            now: Self.start.addingTimeInterval(offset),
            pressureLevel: 0,
            swapUsed: 0,
            cpuPercent: 10,
            thermalLevel: thermal,
            memoryTotal: 16 << 30,
            classified: ProcessGroups.classify([], ownUid: 501, ownPid: 9999),
            table: [],
            averageCPUTemp: temp
        )
    }

    @Test func overheatRaisesAfterTwoMinutesAboveTheThreshold() {
        var engine = RuleEngine(settings: RuleEngine.defaultSettings, overheat: .init(enabled: true, celsius: 85))
        #expect(engine.evaluate(inputs(at: 0, temp: 90)).isEmpty)
        #expect(engine.evaluate(inputs(at: 119, temp: 90)).isEmpty)
        let raised = engine.evaluate(inputs(at: 120, temp: 90))
        guard case let .raised(alert)? = raised.first else {
            Issue.record("expected an overheat alert")
            return
        }
        #expect(alert.rule == "overheat")
        #expect(alert.summary.contains("85 °C"))
    }

    @Test func overheatTextUsesTheUsersUnit() {
        var engine = RuleEngine(settings: RuleEngine.defaultSettings, overheat: .init(enabled: true, celsius: 85, label: "185 °F"))
        _ = engine.evaluate(inputs(at: 0, temp: 90))
        guard case let .raised(alert)? = engine.evaluate(inputs(at: 120, temp: 90)).first else {
            Issue.record("expected an overheat alert")
            return
        }
        #expect(alert.summary.contains("185 °F"))
    }

    @Test func aDipBelowTheThresholdRestartsTheHold() {
        var engine = RuleEngine(settings: RuleEngine.defaultSettings, overheat: .init(enabled: true, celsius: 85))
        _ = engine.evaluate(inputs(at: 0, temp: 90))
        _ = engine.evaluate(inputs(at: 60, temp: 80))
        #expect(engine.evaluate(inputs(at: 150, temp: 90)).isEmpty)
    }

    @Test func noReadingNeverRaises() {
        var engine = RuleEngine(settings: RuleEngine.defaultSettings, overheat: .init(enabled: true, celsius: 85))
        _ = engine.evaluate(inputs(at: 0, temp: nil))
        #expect(engine.evaluate(inputs(at: 200, temp: nil)).isEmpty)
    }

    @Test func turningTheGuardOffLeavesOverheatOn() {
        let guardOff = GuardSettings(enabled: false, cooldownSeconds: 600, rules: RuleEngine.defaultSettings.rules)
        var engine = RuleEngine(settings: guardOff, overheat: .init(enabled: true, celsius: 85))
        _ = engine.evaluate(inputs(at: 0, temp: 90, thermal: 3))
        let changes = engine.evaluate(inputs(at: 120, temp: 90, thermal: 3))
        let rules = changes.compactMap { change -> String? in
            if case let .raised(alert) = change { return alert.rule }
            return nil
        }
        #expect(rules == ["overheat"])
    }

    @Test func overheatStaysOffTheWire() {
        let overheat = WireAlert(id: "a", rule: "overheat", severity: "warning", summary: "", raisedAt: 0, clearedAt: nil, groups: [], plan: WireCalmPlan(actions: [], summary: ""))
        let thermal = WireAlert(id: "b", rule: "thermal", severity: "warning", summary: "", raisedAt: 0, clearedAt: nil, groups: [], plan: WireCalmPlan(actions: [], summary: ""))
        #expect(!AlertCenter.isWireAlert(overheat))
        #expect(AlertCenter.isWireAlert(thermal))
    }

    @Test func settingOneRuleLeavesTheOthers() {
        let next = RuleEngine.defaultSettings.setting(.thermal, enabled: false)
        #expect(next.rule(.thermal)?.enabled == false)
        #expect(next.rule(.memoryPressure) == RuleEngine.defaultSettings.rule(.memoryPressure))
        #expect(next.enabled == RuleEngine.defaultSettings.enabled)
    }

    @Test func aMissingMemoryReadHoldsAnOpenAlert() {
        var engine = RuleEngine(settings: RuleEngine.defaultSettings)
        func memory(_ offset: TimeInterval, _ pressure: Int?) -> RuleEngine.Inputs {
            RuleEngine.Inputs(now: Self.start.addingTimeInterval(offset), pressureLevel: pressure, swapUsed: pressure == nil ? nil : 0,
                              cpuPercent: 10, thermalLevel: 0, memoryTotal: pressure == nil ? nil : 16 << 30,
                              classified: ProcessGroups.classify([], ownUid: 501, ownPid: 9999), table: [])
        }
        _ = engine.evaluate(memory(0, 2))
        _ = engine.evaluate(memory(10, 2))
        #expect(engine.active.map(\.rule) == ["memoryPressure"])
        // 90 s with no memory reading neither clears nor re-raises it.
        #expect(engine.evaluate(memory(100, nil)).isEmpty)
        #expect(engine.active.map(\.rule) == ["memoryPressure"])
    }

    @Test func agentRuleHoldsWhenTotalMemoryIsUnknown() {
        let settings = GuardSettings(enabled: true, cooldownSeconds: 600, rules: [GuardRule(kind: "agentOverload", enabled: true, threshold: 6, holdSeconds: 0)])
        var engine = RuleEngine(settings: settings)
        // One agent process holding 10 GB of a 16 GB Mac: over the 40% memory line.
        let rows = [ProcessSampler.Row(pid: 10, ppid: 1, uid: 501, startTimeMs: 10, name: "claude", path: "/usr/local/bin/claude", cpuPercent: 5, memory: 10 << 30)]
        let classified = ProcessGroups.classify(rows, ownUid: 501, ownPid: 9999)
        func tick(_ offset: TimeInterval, total: UInt64?) -> [RuleEngine.Change] {
            engine.evaluate(RuleEngine.Inputs(now: Self.start.addingTimeInterval(offset), pressureLevel: 0, swapUsed: 0, cpuPercent: 10,
                                              thermalLevel: 0, memoryTotal: total, classified: classified, table: rows))
        }
        #expect(tick(0, total: 16 << 30).count == 1)
        // Without the total, the memory half can't be judged: the alert stays open.
        #expect(tick(10, total: nil).isEmpty)
        #expect(tick(200, total: nil).isEmpty)
        #expect(engine.active.map(\.rule) == ["agentOverload"])
    }
}
