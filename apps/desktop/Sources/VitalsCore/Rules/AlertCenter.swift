import Foundation
import VitalsContracts
import VitalsMachine

/// Runs the one `RuleEngine` on every sample, whether or not Remote is on, and
/// fans each raise/clear out to whoever subscribed: the Mac's notifications,
/// History's alert list (recorded here), and the gateway relay.
///
/// It also owns the latest process table and its grouping, because the
/// agent/emulator rules and the phone's process list read the same sweep.
@MainActor
package final class AlertCenter {
    /// One sample's worth of rule inputs, minus the process table (held here).
    package struct Reading: Sendable {
        /// nil when this tick had no memory reading.
        package let pressureLevel: Int?
        package let swapUsed: UInt64?
        package let memoryTotal: UInt64?
        package let cpuPercent: Double?
        package let thermalLevel: Int
        package let averageCPUTemp: Double?

        package init(pressureLevel: Int?, swapUsed: UInt64?, memoryTotal: UInt64?, cpuPercent: Double?, thermalLevel: Int, averageCPUTemp: Double?) {
            self.pressureLevel = pressureLevel
            self.swapUsed = swapUsed
            self.memoryTotal = memoryTotal
            self.cpuPercent = cpuPercent
            self.thermalLevel = thermalLevel
            self.averageCPUTemp = averageCPUTemp
        }
    }

    package private(set) var engine: RuleEngine
    package private(set) var latestTable: [ProcessSampler.Row] = []
    package private(set) var latestClassified = ProcessGroups.classify([])

    private var changeObservers: [(RuleEngine.Change) -> Void] = []
    private var classifiedObservers: [() -> Void] = []
    private var classifyGeneration = 0
    private let record: (WireAlert) -> Void

    /// `record` stores a raised alert for History; tests pass a no-op.
    package init(settings: GuardSettings, overheat: RuleEngine.Overheat, record: @escaping (WireAlert) -> Void = AlertCenter.recordInHistory) {
        engine = RuleEngine(settings: settings, overheat: overheat)
        self.record = record
    }

    package var settings: GuardSettings {
        get { engine.settings }
        set { engine.settings = newValue }
    }

    package var overheat: RuleEngine.Overheat {
        get { engine.overheat }
        set { engine.overheat = newValue }
    }

    /// Open alerts, every rule.
    package var active: [WireAlert] { engine.active }

    /// Open alerts phones understand (see `RuleEngine.Rule.isWireRule`).
    package var activeForWire: [WireAlert] { active.filter(Self.isWireAlert) }

    /// The agent/emulator rules need a process sweep; nothing else does.
    package var needsProcessTable: Bool { engine.settings.enabled }

    package nonisolated static func isWireAlert(_ alert: WireAlert) -> Bool {
        RuleEngine.Rule(rawValue: alert.rule)?.isWireRule ?? false
    }

    /// Called for every raise and clear, on the main actor.
    package func onChange(_ observer: @escaping (RuleEngine.Change) -> Void) {
        changeObservers.append(observer)
    }

    /// Called after a new process table has been grouped.
    package func onClassified(_ observer: @escaping () -> Void) {
        classifiedObservers.append(observer)
    }

    /// Groups a fresh process table off the main actor. Grouping walks every
    /// process's parent chain; a newer table supersedes a slower, older result,
    /// and the table and its grouping are always swapped in together.
    package func ingest(table: [ProcessSampler.Row]) {
        guard !table.isEmpty else { return }
        classifyGeneration += 1
        let generation = classifyGeneration
        Task { [weak self] in
            let classified = await Task.detached(priority: .utility) { ProcessGroups.classify(table) }.value
            guard let self, generation == self.classifyGeneration else { return }
            self.latestTable = table
            self.latestClassified = classified
            self.classifiedObservers.forEach { $0() }
        }
    }

    /// Evaluates every rule against one sample and publishes the changes.
    package func evaluate(_ reading: Reading, at now: Date = Date()) {
        let changes = engine.evaluate(RuleEngine.Inputs(
            now: now,
            pressureLevel: reading.pressureLevel,
            swapUsed: reading.swapUsed,
            cpuPercent: reading.cpuPercent,
            thermalLevel: reading.thermalLevel,
            memoryTotal: reading.memoryTotal,
            classified: latestClassified,
            table: latestTable,
            averageCPUTemp: reading.averageCPUTemp
        ))
        for change in changes {
            if case let .raised(alert) = change { record(alert) }
            changeObservers.forEach { $0(change) }
        }
    }

    package nonisolated static func recordInHistory(_ alert: WireAlert) {
        AlertLog.record(message: alert.summary, at: Date(timeIntervalSince1970: TimeInterval(alert.raisedAt) / 1000))
    }
}
