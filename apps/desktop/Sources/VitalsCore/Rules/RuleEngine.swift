import Foundation
import VitalsContracts
import VitalsMachine

/// The one alert engine. Every rule (the Pressure Guard rules the phone edits,
/// plus the Mac's own overheat rule) is evaluated here on each sample, with a
/// hold time before it raises, a cooldown between raises, and a 60 s clear.
/// `AlertCenter` runs it and fans its changes out to every surface.
package struct RuleEngine {
    package enum Rule: String, CaseIterable, Sendable {
        case memoryPressure, swapGrowth, cpuSaturated, agentOverload, emulatorStack, thermal
        /// Mac-only for now: the phone contract (`GuardRuleKind`) has no such kind,
        /// so `isWireRule` keeps it off the bridge.
        case overheat

        /// Whether phones understand this rule (it appears in `GuardRuleKind`).
        package var isWireRule: Bool { self != .overheat }
    }

    /// The overheat rule's settings live with the Mac's own preferences
    /// (warning threshold, "notify when hot"), not in `GuardSettings`.
    package struct Overheat: Equatable, Sendable {
        package var enabled: Bool
        package var celsius: Double
        /// The threshold as the user reads it (their unit), for the alert text.
        package var label: String
        package static let holdSeconds = 120

        package init(enabled: Bool, celsius: Double, label: String? = nil) {
            self.enabled = enabled
            self.celsius = celsius
            self.label = label ?? "\(Int(celsius)) °C"
        }
    }

    package struct Inputs: Sendable {
        package let now: Date
        /// Memory readings are nil when the read failed; rules that need them
        /// hold their state that tick instead of raising or clearing.
        package let pressureLevel: Int?
        package let swapUsed: UInt64?
        package let cpuPercent: Double?
        package let thermalLevel: Int
        package let memoryTotal: UInt64?
        package let classified: ProcessGroups.Classified
        package let table: [ProcessSampler.Row]
        /// Average CPU die temperature, nil without a reading.
        package let averageCPUTemp: Double?

        package init(now: Date, pressureLevel: Int?, swapUsed: UInt64?, cpuPercent: Double? = nil, thermalLevel: Int, memoryTotal: UInt64?, classified: ProcessGroups.Classified, table: [ProcessSampler.Row], averageCPUTemp: Double? = nil) {
            self.averageCPUTemp = averageCPUTemp
            self.now = now
            self.pressureLevel = pressureLevel
            self.swapUsed = swapUsed
            self.cpuPercent = cpuPercent
            self.thermalLevel = thermalLevel
            self.memoryTotal = memoryTotal
            self.classified = classified
            self.table = table
        }
    }

    package enum Change: Equatable, Sendable {
        case raised(WireAlert)
        case cleared(WireAlert)
    }

    package static let clearAfter: TimeInterval = 60
    package static let swapWindow: TimeInterval = 60

    package static let defaultSettings = GuardSettings(
        enabled: true,
        cooldownSeconds: 600,
        rules: [
            GuardRule(kind: Rule.memoryPressure.rawValue, enabled: true, threshold: 2, holdSeconds: 10),
            GuardRule(kind: Rule.swapGrowth.rawValue, enabled: true, threshold: 4, holdSeconds: 0),
            GuardRule(kind: Rule.cpuSaturated.rawValue, enabled: true, threshold: 90, holdSeconds: 60),
            GuardRule(kind: Rule.agentOverload.rawValue, enabled: true, threshold: 6, holdSeconds: 20),
            GuardRule(kind: Rule.emulatorStack.rawValue, enabled: true, threshold: 2, holdSeconds: 10),
            GuardRule(kind: Rule.thermal.rawValue, enabled: true, threshold: 2, holdSeconds: 0)
        ]
    )

    private struct RuleState {
        var since: Date?
        var falseSince: Date?
        var active: WireAlert?
        var lastRaised: Date = .distantPast
    }

    package var settings: GuardSettings
    package var overheat: Overheat
    private var states: [Rule: RuleState] = [:]
    private var swapSamples: [(Date, UInt64)] = []

    package init(settings: GuardSettings, overheat: Overheat = Overheat(enabled: false, celsius: 85)) {
        self.settings = settings
        self.overheat = overheat
    }

    private func config(for rule: Rule) -> GuardRule? {
        guard rule != .overheat else {
            return GuardRule(kind: rule.rawValue, enabled: overheat.enabled, threshold: overheat.celsius, holdSeconds: Overheat.holdSeconds)
        }
        return settings.rules.first(where: { $0.kind == rule.rawValue })
    }

    package var active: [WireAlert] { Rule.allCases.compactMap { states[$0]?.active } }

    package mutating func evaluate(_ inputs: Inputs) -> [Change] {
        if let swap = inputs.swapUsed { swapSamples.append((inputs.now, swap)) }
        swapSamples.removeAll { inputs.now.timeIntervalSince($0.0) > Self.swapWindow }
        var changes: [Change] = []
        for rule in Rule.allCases {
            // The Guard's master switch covers its own rules; overheat has its own toggle.
            let switchedOn = settings.enabled || rule == .overheat
            guard switchedOn, let config = config(for: rule), config.enabled else {
                if let alert = states[rule]?.active { changes.append(.cleared(clear(alert, at: inputs.now))) }
                states[rule] = nil
                continue
            }
            var state = states[rule] ?? RuleState()
            // No reading for this rule's input: hold its state rather than guess.
            guard let firing = condition(rule, threshold: config.threshold, inputs: inputs) else { continue }
            if firing {
                state.falseSince = nil
                if state.since == nil { state.since = inputs.now }
                let held = inputs.now.timeIntervalSince(state.since ?? inputs.now) >= Double(config.holdSeconds)
                let cooled = inputs.now.timeIntervalSince(state.lastRaised) >= Double(settings.cooldownSeconds)
                if state.active == nil, held, cooled {
                    let alert = makeAlert(rule, inputs: inputs)
                    state.active = alert
                    state.lastRaised = inputs.now
                    changes.append(.raised(alert))
                }
            } else {
                state.since = nil
                if let alert = state.active {
                    if state.falseSince == nil { state.falseSince = inputs.now }
                    if inputs.now.timeIntervalSince(state.falseSince ?? inputs.now) >= Self.clearAfter {
                        changes.append(.cleared(clear(alert, at: inputs.now)))
                        state.active = nil
                        state.falseSince = nil
                    }
                }
            }
            states[rule] = state
        }
        return changes
    }

    private func clear(_ alert: WireAlert, at date: Date) -> WireAlert {
        WireAlert(
            id: alert.id, rule: alert.rule, severity: alert.severity, summary: alert.summary,
            raisedAt: alert.raisedAt, clearedAt: Int64(date.timeIntervalSince1970 * 1000),
            groups: alert.groups, plan: alert.plan
        )
    }

    /// nil when the input this rule needs wasn't read this tick.
    private func condition(_ rule: Rule, threshold: Double, inputs: Inputs) -> Bool? {
        switch rule {
        case .memoryPressure:
            guard let pressure = inputs.pressureLevel else { return nil }
            return Double(pressure) >= threshold
        case .swapGrowth:
            guard let swap = inputs.swapUsed else { return nil }
            guard let oldest = swapSamples.first else { return false }
            let growth = Double(swap) - Double(oldest.1)
            return Double(swap) > threshold * 1_073_741_824 && growth >= 512 * 1_048_576
        case .cpuSaturated:
            guard let cpu = inputs.cpuPercent else { return nil }
            return cpu >= threshold
        case .agentOverload:
            let agents = inputs.classified.totals(for: .agents)
            if Double(agents.count) >= threshold { return true }
            // The memory half needs the total; without it, hold rather than clear.
            guard let total = inputs.memoryTotal else { return nil }
            return Double(agents.memory) > Double(total) * 0.4
        case .emulatorStack:
            guard let pressure = inputs.pressureLevel else { return nil }
            return Double(inputs.classified.totals(for: .emulators).count) >= threshold && pressure >= 1
        case .thermal:
            return Double(inputs.thermalLevel) >= threshold
        case .overheat:
            guard let temp = inputs.averageCPUTemp else { return nil }
            return temp >= threshold
        }
    }

    private func severity(_ rule: Rule, inputs: Inputs) -> String {
        switch rule {
        case .memoryPressure: return (inputs.pressureLevel ?? 0) >= 2 ? "critical" : "warning"
        case .emulatorStack: return "critical"
        case .thermal: return inputs.thermalLevel >= 3 ? "critical" : "warning"
        default: return "warning"
        }
    }

    private func makeAlert(_ rule: Rule, inputs: Inputs) -> WireAlert {
        let agents = inputs.classified.totals(for: .agents)
        let emulators = inputs.classified.totals(for: .emulators)
        let summary: String
        switch rule {
        case .memoryPressure: summary = "Memory pressure is high: \(agents.count) agent processes, \(emulators.count) emulator processes"
        case .swapGrowth: summary = "Swap is growing fast (\(Self.gigabytes(inputs.swapUsed ?? 0)) GB used)"
        case .cpuSaturated: summary = "CPU has been saturated for a minute"
        case .agentOverload: summary = "\(agents.count) agent processes are using \(Self.gigabytes(agents.memory)) GB"
        case .emulatorStack: summary = "\(emulators.count) emulator processes running under memory pressure"
        case .thermal: summary = "Thermal pressure is up; macOS is throttling"
        case .overheat: summary = "CPU has stayed above \(overheat.label) for over 2 minutes"
        }
        return WireAlert(
            id: UUID().uuidString.lowercased(),
            rule: rule.rawValue,
            severity: severity(rule, inputs: inputs),
            summary: summary,
            raisedAt: Int64(inputs.now.timeIntervalSince1970 * 1000),
            clearedAt: nil,
            groups: Self.wireTotals(inputs.classified),
            plan: Self.calmPlan(inputs.table, classified: inputs.classified)
        )
    }

    package static func calmPlan(_ table: [ProcessSampler.Row], classified: ProcessGroups.Classified) -> WireCalmPlan {
        var actions: [ProcessAction] = []
        var paused = 0
        var throttled = 0
        for row in table {
            let ref = ProcessRef(pid: row.pid, startTimeMs: row.startTimeMs)
            switch classified.group(of: row.pid) {
            case .emulators where row.cpuPercent < 5 && (row.name.hasPrefix("qemu-system") || row.name == "emulator"):
                actions.append(ProcessAction(target: ref, action: .pause))
                paused += 1
            case .agents:
                actions.append(ProcessAction(target: ref, action: .throttle))
                throttled += 1
            default:
                break
            }
        }
        var parts: [String] = []
        if paused > 0 { parts.append("pause \(paused) idle emulator\(paused == 1 ? "" : "s")") }
        if throttled > 0 { parts.append("lower priority of \(throttled) agent process\(throttled == 1 ? "" : "es")") }
        let summary = parts.isEmpty ? "Nothing to calm right now" : parts.joined(separator: ", ").capitalizedFirst
        return WireCalmPlan(actions: Array(actions.prefix(64)), summary: summary)
    }

    package static func wireTotals(_ classified: ProcessGroups.Classified) -> [WireGroupTotals] {
        classified.totals.map {
            WireGroupTotals(group: $0.group.rawValue, count: $0.count, cpuPercent: $0.cpuPercent, memoryBytes: Double($0.memory))
        }
    }

    private static func gigabytes(_ bytes: UInt64) -> String {
        String(format: "%.1f", Double(bytes) / 1_073_741_824)
    }
}

private extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

extension GuardSettings {
    package func rule(_ rule: RuleEngine.Rule) -> GuardRule? {
        rules.first { $0.kind == rule.rawValue }
    }

    /// A copy with one rule switched on or off; other rules and fields untouched.
    package func setting(_ rule: RuleEngine.Rule, enabled: Bool) -> GuardSettings {
        GuardSettings(
            enabled: self.enabled,
            cooldownSeconds: cooldownSeconds,
            rules: rules.map { $0.kind == rule.rawValue ? GuardRule(kind: $0.kind, enabled: enabled, threshold: $0.threshold, holdSeconds: $0.holdSeconds) : $0 }
        )
    }
}
