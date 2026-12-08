import Foundation
import VitalsContracts
import VitalsMachine

package struct CalmLedger: Equatable, Sendable {
    package enum Action: String, Sendable {
        case pause, throttle
    }

    package struct Entry: Equatable, Sendable {
        package let ref: ProcessRef
        package let name: String
        package let group: ProcessGroup
        package let action: Action

        package init(ref: ProcessRef, name: String, group: ProcessGroup, action: Action) {
            self.ref = ref
            self.name = name
            self.group = group
            self.action = action
        }
    }

    package private(set) var since: Date?
    package private(set) var calmed: [ProcessRef: Entry] = [:]
    package private(set) var refused: [ProcessRef: Entry] = [:]

    package init() {}

    package var isEmpty: Bool { calmed.isEmpty }

    package mutating func record(applied: [Entry], refused failed: [Entry], at date: Date) {
        if since == nil { since = date }
        for entry in applied {
            calmed[entry.ref] = entry
            refused.removeValue(forKey: entry.ref)
        }
        for entry in failed where calmed[entry.ref] == nil { refused[entry.ref] = entry }
        settle()
    }

    package mutating func record(plan actions: [ProcessAction], failed: Set<ProcessRef>, table: [ProcessSampler.Row], classified: ProcessGroups.Classified, at date: Date) {
        var names: [ProcessRef: String] = [:]
        for row in table { names[ProcessRef(pid: row.pid, startTimeMs: row.startTimeMs)] = row.name }
        let entries = actions.compactMap { action -> Entry? in
            let kind: Action
            switch action.action {
            case .pause: kind = .pause
            case .throttle: kind = .throttle
            default: return nil
            }
            return Entry(ref: action.target, name: names[action.target] ?? "pid \(action.target.pid)", group: classified.group(of: action.target.pid), action: kind)
        }
        record(applied: entries.filter { !failed.contains($0.ref) }, refused: entries.filter { failed.contains($0.ref) }, at: date)
    }

    package mutating func prune(table: [ProcessSampler.Row]) {
        prune(alive: Set(table.map { ProcessRef(pid: $0.pid, startTimeMs: $0.startTimeMs) }))
    }

    package func entries(for target: CalmTarget?) -> [Entry] {
        switch target {
        case nil: return Array(calmed.values)
        case let .group(group): return calmed.values.filter { $0.group.rawValue == group }
        case let .process(ref): return calmed[ref].map { [$0] } ?? []
        }
    }

    package static func reversal(_ entries: [Entry]) -> [ProcessAction] {
        entries.map { ProcessAction(target: $0.ref, action: $0.action == .pause ? .resume : .unthrottle) }
    }

    package mutating func forget(_ entries: [Entry]) {
        for entry in entries { calmed.removeValue(forKey: entry.ref) }
        let undone = Set(entries.map(\.group))
        let stillCalmed = Set(calmed.values.map(\.group))
        refused = refused.filter { !undone.contains($0.value.group) || stillCalmed.contains($0.value.group) }
        settle()
    }

    package mutating func prune(alive: Set<ProcessRef>) {
        calmed = calmed.filter { alive.contains($0.key) }
        refused = refused.filter { alive.contains($0.key) }
        settle()
    }

    private mutating func settle() {
        if calmed.isEmpty && refused.isEmpty { since = nil }
    }

    package func wire(table: [ProcessSampler.Row], classified: ProcessGroups.Classified) -> WireCalmState? {
        guard let since, !calmed.isEmpty || !refused.isEmpty else { return nil }
        var rows: [ProcessRef: ProcessSampler.Row] = [:]
        for row in table { rows[ProcessRef(pid: row.pid, startTimeMs: row.startTimeMs)] = row }
        let memory = { (entry: Entry) in Double(rows[entry.ref]?.memory ?? 0) }
        let cpu = { (entry: Entry) in rows[entry.ref]?.cpuPercent ?? 0 }
        var groups: [WireCalmedGroup] = []
        for group in ProcessGroup.allCases {
            for action in [Action.pause, .throttle] {
                let members = calmed.values.filter { $0.group == group && $0.action == action }
                let refusedHere = refused.values.filter { $0.group == group && $0.action == action }.count
                guard !members.isEmpty || refusedHere > 0 else { continue }
                groups.append(WireCalmedGroup(
                    group: group.rawValue,
                    action: action.rawValue,
                    count: members.count,
                    refused: refusedHere,
                    memoryBytes: members.reduce(0) { $0 + memory($1) },
                    cpuPercent: members.reduce(0) { $0 + cpu($1) }
                ))
            }
        }
        let wireEntry = { (entry: Entry) in
            WireCalmedProcess(process: entry.ref, name: entry.name, group: entry.group.rawValue, action: entry.action.rawValue, memoryBytes: memory(entry))
        }
        let sinceMs = Int64(since.timeIntervalSince1970 * 1000)
        let slowedGroups = Set(calmed.values.filter { $0.action == .throttle }.map(\.group))
        var fresh: [ProcessGroup: (count: Int, memory: Double)] = [:]
        for (ref, row) in rows where row.startTimeMs > sinceMs && calmed[ref] == nil && refused[ref] == nil {
            let group = classified.group(of: row.pid)
            guard slowedGroups.contains(group) else { continue }
            let current = fresh[group] ?? (0, 0)
            fresh[group] = (current.count + 1, current.memory + Double(row.memory))
        }
        return WireCalmState(
            at: sinceMs,
            groups: groups,
            processes: calmed.values.sorted { memory($0) > memory($1) }.prefix(256).map(wireEntry),
            refused: refused.values.sorted { memory($0) > memory($1) }.prefix(64).map(wireEntry),
            fresh: ProcessGroup.allCases.compactMap { group in fresh[group].map { WireNewSinceCalm(group: group.rawValue, count: $0.count, memoryBytes: $0.memory) } }
        )
    }
}
