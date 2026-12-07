import Foundation

package enum MoleError: Error, Equatable, Sendable {
    case manifestUnreadable(path: String)
    case manifestMalformed(line: Int, text: String)

    case manifestMismatch(missing: [String], extra: [String], changed: [String])

    case launchFailed(errno: Int32)
    case timedOut(seconds: Int)
    case cancelled

    case failed(exitCode: Int32, stderr: String)

    case noMatchingApps

    case invalidAppName(String)

    case uninstallRefused

    case previewMissing(path: String)

    case unrecognizedLine(line: Int, text: String)
    case malformedJSON(String)
}
