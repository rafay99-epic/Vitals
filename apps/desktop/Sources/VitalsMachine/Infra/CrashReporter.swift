import Foundation
import AppKit
import PrivateSensors

package enum CrashReporter {
    package static let cleanShutdownMessage = "session ended cleanly"

    private static let signalMarker = "===== VITALS-SIGNAL-CRASH"
    private static var ackFile: URL { DataHome.crashAckFile }

    package static func install() {
        DataHome.logFile.path.withCString { vitals_install_crash_handlers($0) }

        NSSetUncaughtExceptionHandler { exception in
            let reason = exception.reason ?? "(no reason)"
            let symbols = exception.callStackSymbols.joined(separator: "\n")
            Log.writeSync(.fault, .app, "Uncaught exception \(exception.name.rawValue): \(reason)\n\(symbols)")
        }
    }

    package static func markCleanShutdown() {
        Log.writeSync(.notice, .app, cleanShutdownMessage)
    }

    package static func reportPreviousRunIfNeeded() {
        let (combined, entries) = LogFile.readAll()
        guard !combined.isEmpty else { return }

        let total = combined.components(separatedBy: signalMarker).count - 1
        let acked = (try? String(contentsOf: ackFile, encoding: .utf8))
            .flatMap { Int($0.trimmingCharacters(in: .whitespacesAndNewlines)) } ?? 0
        if total > acked {
            let name = lastSignalName(in: combined) ?? "fatal signal"
            Log.fault(.app, "Previous run crashed (\(name)). The full backtrace is in vitals.log — please send it via Report a Problem.", report: false)
            try? "\(total)".write(to: ackFile, atomically: true, encoding: .utf8)
            return
        }

        if let previous = previousSession(in: entries), !previous.clean {
            Log.notice(.app, "Previous session \(previous.id) didn't exit cleanly — force quit, kill, or power loss (no crash was recorded).")
        }
    }

    private static func lastSignalName(in text: String) -> String? {
        guard let range = text.range(of: signalMarker, options: .backwards) else { return nil }
        let after = text[range.upperBound...].prefix(40)
        return after.split(separator: " ").first.map(String.init)
    }

    private static func previousSession(in entries: [Log.Entry]) -> (id: String, clean: Bool)? {
        var order: [String] = []
        var cleanBySession: [String: Bool] = [:]
        for entry in entries {
            if cleanBySession[entry.session] == nil {
                order.append(entry.session)
                cleanBySession[entry.session] = false
            }
            if entry.message == cleanShutdownMessage { cleanBySession[entry.session] = true }
        }
        guard let previous = order.last(where: { $0 != Log.session }) else { return nil }
        return (previous, cleanBySession[previous] ?? false)
    }
}
