import Foundation
import AppKit
import IOKit.pwr_mgt

package struct PowerAssertion: Equatable {
    package enum Kind: Equatable {
        case system

        case display
    }
    package let kind: Kind

    package let type: String

    package let name: String?

    package var preventsSystemSleep: Bool { kind == .system }

    package init(kind: Kind, type: String, name: String? = nil) {
        self.kind = kind
        self.type = type
        self.name = name
    }
}

package enum PowerAssertions {
    private enum Key {
        static let type = "AssertType"
        static let name = "AssertName"
    }
    private enum AssertType {
        static let idleSystem  = "PreventUserIdleSystemSleep"
        static let system      = "PreventSystemSleep"
        static let noIdle      = "NoIdleSleepAssertion"
        static let idleDisplay = "PreventUserIdleDisplaySleep"
        static let noDisplay   = "NoDisplaySleepAssertion"
    }

    package static func current() -> [pid_t: [PowerAssertion]] {
        var dict: Unmanaged<CFDictionary>?
        guard IOPMCopyAssertionsByProcess(&dict) == kIOReturnSuccess,
              let raw = dict?.takeRetainedValue() as? [NSNumber: [[String: Any]]] else { return [:] }
        return parse(raw)
    }

    package static func parse(_ raw: [NSNumber: [[String: Any]]]) -> [pid_t: [PowerAssertion]] {
        var result: [pid_t: [PowerAssertion]] = [:]
        for (pidNumber, entries) in raw {
            let pid = pid_t(truncating: pidNumber)
            guard pid > 0 else { continue }
            let assertions = entries.compactMap(assertion(from:))
            if !assertions.isEmpty { result[pid] = assertions }
        }
        return result
    }

    private static func assertion(from entry: [String: Any]) -> PowerAssertion? {
        guard let type = entry[Key.type] as? String else { return nil }
        let kind: PowerAssertion.Kind
        switch type {
        case AssertType.idleSystem, AssertType.system, AssertType.noIdle:
            kind = .system
        case AssertType.idleDisplay, AssertType.noDisplay:
            kind = .display
        default:
            return nil
        }
        return PowerAssertion(kind: kind, type: type, name: entry[Key.name] as? String)
    }
}

package struct SleepBlocker: Identifiable {
    package let id: pid_t
    package let name: String
    package let bundleURL: URL?
    package let reason: String?
    package let preventsSystemSleep: Bool

    package init(id: pid_t, name: String, bundleURL: URL? = nil, reason: String? = nil, preventsSystemSleep: Bool) {
        self.id = id
        self.name = name
        self.bundleURL = bundleURL
        self.reason = reason
        self.preventsSystemSleep = preventsSystemSleep
    }
}

extension PowerAssertions {
    package static func blockers() -> [SleepBlocker] {
        let me = getuid()
        var byApp: [pid_t: SleepBlocker] = [:]
        for (pid, assertions) in current() {
            guard let info = bsdInfo(pid), info.pbi_uid == me, pid != getpid() else { continue }
            let owner = owningApp(of: pid, parent: pid_t(info.pbi_ppid))
            let system = assertions.contains(where: \.preventsSystemSleep)
            let reason = assertions.lazy.compactMap(\.name).first
            let existing = byApp[owner.pid]
            byApp[owner.pid] = SleepBlocker(
                id: owner.pid,
                name: owner.app?.localizedName ?? processName(pid),
                bundleURL: owner.app?.bundleURL,
                reason: existing?.reason ?? reason,
                preventsSystemSleep: (existing?.preventsSystemSleep ?? false) || system
            )
        }
        return byApp.values.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    private static func owningApp(of pid: pid_t, parent: pid_t) -> (pid: pid_t, app: NSRunningApplication?) {
        var current = pid
        var next = parent
        for _ in 0..<8 {
            if let app = NSRunningApplication(processIdentifier: current), app.activationPolicy != .prohibited {
                return (current, app)
            }
            guard next > 1, let info = bsdInfo(next) else { break }
            current = next
            next = pid_t(info.pbi_ppid)
        }
        return (pid, nil)
    }

    private static func bsdInfo(_ pid: pid_t) -> proc_bsdinfo? {
        var info = proc_bsdinfo()
        let size = Int32(MemoryLayout<proc_bsdinfo>.size)
        return proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size ? info : nil
    }

    private static func processName(_ pid: pid_t) -> String {
        var buffer = [CChar](repeating: 0, count: 256)
        proc_name(pid, &buffer, UInt32(buffer.count))
        let name = String(cString: buffer)
        return name.isEmpty ? "pid \(pid)" : name
    }
}
