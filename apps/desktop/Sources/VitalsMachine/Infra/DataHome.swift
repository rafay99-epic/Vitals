import Foundation

package enum DataHome {
    package static let directory: URL = {
        guard Bundle.main.bundleIdentifier != nil else {
            return FileManager.default.temporaryDirectory.appendingPathComponent("vitals-unbundled", isDirectory: true)
        }
        let home = FileManager.default.homeDirectoryForCurrentUser
        return home.appendingPathComponent(Channel.current.dataDirSuffix, isDirectory: true)
    }()

    package static var logsDirectory: URL { directory.appendingPathComponent("logs", isDirectory: true) }
    package static var historyDirectory: URL { directory.appendingPathComponent("history", isDirectory: true) }

    package static var historyDatabaseFile: URL { historyDirectory.appendingPathComponent("history.sqlite3") }

    package static var logFile: URL { logsDirectory.appendingPathComponent("vitals.log") }
    package static var logPrevious: URL { logsDirectory.appendingPathComponent("vitals-previous.log") }
    package static var crashAckFile: URL { logsDirectory.appendingPathComponent("crash-ack") }

    package static func prepare() {
        do {
            for subdir in [logsDirectory, historyDirectory] {
                try FileManager.default.createDirectory(at: subdir, withIntermediateDirectories: true)
            }
        } catch {
            Log.error(.app, "couldn't create data home at \(directory.path)", error: error)
        }
    }
}
