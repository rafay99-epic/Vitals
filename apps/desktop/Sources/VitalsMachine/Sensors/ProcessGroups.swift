import Foundation

package enum ProcessGroup: String, CaseIterable, Sendable {
    case agents, emulators, devServers, browsers, other, protected
}

package struct ProcessGroups {
    package struct Totals: Equatable, Sendable {
        package let group: ProcessGroup
        package var count: Int
        package var cpuPercent: Double
        package var memory: UInt64

        package init(group: ProcessGroup, count: Int, cpuPercent: Double, memory: UInt64) {
            self.group = group
            self.count = count
            self.cpuPercent = cpuPercent
            self.memory = memory
        }
    }

    package struct Classified: Sendable {
        package let groupByPid: [pid_t: ProcessGroup]
        package let totals: [Totals]

        package func group(of pid: pid_t) -> ProcessGroup { groupByPid[pid] ?? .protected }
        package func totals(for group: ProcessGroup) -> Totals { totals.first { $0.group == group } ?? Totals(group: group, count: 0, cpuPercent: 0, memory: 0) }

        package init(groupByPid: [pid_t: ProcessGroup], totals: [Totals]) {
            self.groupByPid = groupByPid
            self.totals = totals
        }
    }

    package static let agentNames: Set<String> = [
        "claude", "codex", "opencode", "opencode.exe", "cursor-agent", "gemini", "aider", "goose", "amp", "crush", "qwen"
    ]
    package static let agentPathMarkers = ["/claude/versions/", "/.codex/", "/codex/bin/", "/opencode/bin/"]
    package static let emulatorNames: Set<String> = [
        "qemu-system-aarch64", "qemu-system-x86_64", "emulator", "Simulator", "launchd_sim"
    ]
    package static let devServerNames: Set<String> = [
        "node", "bun", "deno", "java", "xcodebuild", "swift-frontend", "gradle", "ruby", "python3", "python", "esbuild", "watchman"
    ]
    package static let browserPrefixes = ["Google Chrome", "Brave Browser", "Arc", "Firefox", "Safari", "Microsoft Edge", "com.apple.WebKit"]
    package static let protectedNames: Set<String> = [
        "kernel_task", "launchd", "WindowServer", "loginwindow", "Finder", "Dock", "SystemUIServer", "ControlCenter",
        "Tailscale", "tailscaled", "IPNExtension", "io.tailscale.ipn.macsys.network-extension", "vitals-gateway",
        "Vitals", "Vitals Dev", "Vitals Nightly", "coreaudiod", "mds", "mds_stores"
    ]

    package static func isProtectedNow(_ pid: pid_t, ownUid: uid_t = getuid(), ownPid: pid_t = getpid()) -> Bool {
        guard let owner = ProcessSampler.owner(of: pid), let parent = ProcessSampler.parent(of: pid), let path = ProcessSampler.path(of: pid) else {
            return true
        }
        return owner != ownUid || pid == ownPid || parent == ownPid || protectedNames.contains(ProcessSampler.name(of: pid)) || path.hasPrefix("/System/")
    }

    package static func classify(_ rows: [ProcessSampler.Row], ownUid: uid_t = getuid(), ownPid: pid_t = getpid()) -> Classified {
        let byPid = Dictionary(rows.map { ($0.pid, $0) }, uniquingKeysWith: { first, _ in first })
        var memo: [pid_t: ProcessGroup] = [:]

        func base(_ row: ProcessSampler.Row) -> ProcessGroup? {
            if row.uid != ownUid || row.pid == ownPid || row.ppid == ownPid || protectedNames.contains(row.name) || row.path.hasPrefix("/System/") {
                return .protected
            }
            if agentNames.contains(row.name) || agentPathMarkers.contains(where: row.path.contains) { return .agents }
            if emulatorNames.contains(row.name) { return .emulators }
            return nil
        }

        func resolve(_ pid: pid_t, depth: Int) -> ProcessGroup {
            if let cached = memo[pid] { return cached }
            guard let row = byPid[pid] else { return .other }
            let group: ProcessGroup
            if let direct = base(row) {
                group = direct
            } else {
                let inherited = depth < 32 && row.ppid > 1 ? resolve(row.ppid, depth: depth + 1) : .other
                if inherited == .agents || inherited == .emulators {
                    group = inherited
                } else if browserPrefixes.contains(where: row.name.hasPrefix) || inherited == .browsers {
                    group = .browsers
                } else if devServerNames.contains(row.name) {
                    group = .devServers
                } else {
                    group = .other
                }
            }
            memo[pid] = group
            return group
        }

        var totals = Dictionary(uniqueKeysWithValues: ProcessGroup.allCases.map { ($0, Totals(group: $0, count: 0, cpuPercent: 0, memory: 0)) })
        for row in rows {
            let group = resolve(row.pid, depth: 0)
            totals[group]?.count += 1
            totals[group]?.cpuPercent += row.cpuPercent
            totals[group]?.memory += row.memory
        }
        return Classified(groupByPid: memo, totals: ProcessGroup.allCases.compactMap { totals[$0] })
    }
}
