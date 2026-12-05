import Foundation
import os

package enum LogLevel: Int, CaseIterable, Comparable, Codable, Identifiable {
    case debug = 0, info, notice, error, fault

    case off

    package var id: Int { rawValue }
    package static func < (lhs: LogLevel, rhs: LogLevel) -> Bool { lhs.rawValue < rhs.rawValue }

    package var osType: OSLogType {
        switch self {
        case .debug:  return .debug
        case .info:   return .info
        case .notice: return .default
        case .error:  return .error
        case .fault:  return .fault
        case .off:    return .default
        }
    }

    package var label: String {
        switch self {
        case .debug:  return "Debug"
        case .info:   return "Info"
        case .notice: return "Notice"
        case .error:  return "Error"
        case .fault:  return "Fault"
        case .off:    return "Off"
        }
    }

    package var badge: String {
        switch self {
        case .debug:  return "DBG"
        case .info:   return "INF"
        case .notice: return "NTC"
        case .error:  return "ERR"
        case .fault:  return "FLT"
        case .off:    return "OFF"
        }
    }

    package static let settingChoices: [LogLevel] = [.off, .error, .notice, .debug]

    package var settingLabel: String {
        switch self {
        case .off:    return "Off"
        case .error:  return "Errors"
        case .notice: return "Normal"
        case .debug:  return "Verbose"
        default:      return label
        }
    }
}

package enum LogCategory: String, CaseIterable, Identifiable, Codable {
    case app, sensors, smc, sampler, updater, history
    case cleanup, uninstall, settings, net, remote

    package var id: String { rawValue }

    package var title: String {
        switch self {
        case .app:        return "App"
        case .sensors:    return "Sensors"
        case .smc:        return "SMC"
        case .sampler:    return "Sampler"
        case .updater:    return "Updater"
        case .history:    return "History"
        case .cleanup:    return "Cleanup"
        case .uninstall:  return "Uninstall"
        case .settings:   return "Settings"
        case .net:        return "Network"
        case .remote:     return "Remote"
        }
    }
}

package enum Log {
    package struct Source: Codable, Equatable {
        package let file: String
        package let function: String
        package let line: Int

        package init(file: String, function: String, line: Int) {
            self.file = file
            self.function = function
            self.line = line
        }
    }

    package struct ErrorInfo: Codable, Equatable {
        package let type: String
        package let domain: String
        package let code: Int
        package let description: String
        package let underlying: String?

        package init(_ error: Error) {
            let ns = error as NSError
            type = String(describing: Swift.type(of: error))
            domain = ns.domain
            code = ns.code
            description = error.localizedDescription
            if let cause = ns.userInfo[NSUnderlyingErrorKey] as? NSError {
                underlying = "\(cause.localizedDescription) [\(cause.domain) \(cause.code)]"
            } else {
                underlying = nil
            }
        }

        package var inline: String {
            var text = "\(type)(\(domain) \(code)): \(description)"
            if let underlying { text += " ← \(underlying)" }
            return text
        }
    }

    package struct Entry: Identifiable, Codable, Equatable {
        package let id: UUID
        package let time: Date
        package let session: String
        package let level: LogLevel
        package let category: LogCategory
        package let message: String
        package let source: Source
        package let error: ErrorInfo?

        package init(id: UUID, time: Date, session: String, level: LogLevel, category: LogCategory, message: String, source: Source, error: ErrorInfo? = nil) {
            self.id = id
            self.time = time
            self.session = session
            self.level = level
            self.category = category
            self.message = message
            self.source = source
            self.error = error
        }
    }

    package static let session = String(UUID().uuidString.prefix(8))

    private static let minimumLevel = OSAllocatedUnfairLock(initialState: LogLevel.notice)

    package static func configure(minimumLevel level: LogLevel) {
        minimumLevel.withLock { $0 = level }
    }

    package static func debug(_ category: LogCategory, _ message: @autoclosure () -> String, error: Error? = nil,
                      file: String = #fileID, function: String = #function, line: Int = #line) {
        emit(.debug, category, message(), error, file, function, line)
    }
    package static func notice(_ category: LogCategory, _ message: @autoclosure () -> String, error: Error? = nil, report: Bool = true,
                       file: String = #fileID, function: String = #function, line: Int = #line) {
        emit(.notice, category, message(), error, file, function, line, report: report)
    }
    package static func error(_ category: LogCategory, _ message: @autoclosure () -> String, error: Error? = nil, report: Bool = true,
                      file: String = #fileID, function: String = #function, line: Int = #line) {
        emit(.error, category, message(), error, file, function, line, report: report)
    }
    package static func fault(_ category: LogCategory, _ message: @autoclosure () -> String, error: Error? = nil, report: Bool = true,
                      file: String = #fileID, function: String = #function, line: Int = #line) {
        emit(.fault, category, message(), error, file, function, line, report: report)
    }

    package static func noticeOnce(_ category: LogCategory, key: String, _ message: @autoclosure () -> String, error: Error? = nil,
                           file: String = #fileID, function: String = #function, line: Int = #line) {
        guard firstTime(key) else { return }
        emit(.notice, category, message(), error, file, function, line)
    }
    package static func errorOnce(_ category: LogCategory, key: String, _ message: @autoclosure () -> String, error: Error? = nil,
                          file: String = #fileID, function: String = #function, line: Int = #line) {
        guard firstTime(key) else { return }
        emit(.error, category, message(), error, file, function, line)
    }

    private static let firedKeys = OSAllocatedUnfairLock(initialState: Set<String>())
    private static func firstTime(_ key: String) -> Bool {
        firedKeys.withLock { keys in
            guard !keys.contains(key) else { return false }
            keys.insert(key)
            return true
        }
    }

    private static func emit(_ level: LogLevel, _ category: LogCategory, _ message: @autoclosure () -> String,
                             _ error: Error?, _ file: String, _ function: String, _ line: Int, report: Bool = true) {
        let minimum = minimumLevel.withLock { $0 }
        let logs = minimum != .off && level >= minimum
        let reports = report && level >= .notice && ErrorReporting.isRunning

        guard logs || reports else { return }

        let text = message()
        let source = Source(file: shortName(file), function: function, line: line)
        let info = error.map(ErrorInfo.init)
        if reports { ErrorReporting.record(level, category, text, source: source, error: info) }
        guard logs else { return }

        let suffix = info.map { " | \($0.inline)" } ?? ""
        loggers[category]?.log(level: level.osType, "[\(session)] \(text)\(suffix) (\(source.file):\(line))")

        let entry = Entry(id: UUID(), time: Date(), session: session, level: level,
                          category: category, message: text, source: source, error: info)
        LogFile.shared.append(entry)
    }

    package static func writeSync(_ level: LogLevel, _ category: LogCategory, _ message: String,
                          file: String = #fileID, function: String = #function, line: Int = #line) {
        let source = Source(file: shortName(file), function: function, line: line)
        loggers[category]?.log(level: level.osType, "[\(session)] \(message)")
        let entry = Entry(id: UUID(), time: Date(), session: session, level: level,
                          category: category, message: message, source: source, error: nil)
        LogFile.shared.appendSync(entry)
    }

    private static func shortName(_ fileID: String) -> String {
        String(fileID.split(separator: "/").last ?? Substring(fileID))
    }

    private static let subsystem = Bundle.main.bundleIdentifier ?? "com.syntaxlab.vitals"

    private static let loggers: [LogCategory: os.Logger] = Dictionary(
        uniqueKeysWithValues: LogCategory.allCases.map { ($0, os.Logger(subsystem: subsystem, category: $0.rawValue)) }
    )
}
