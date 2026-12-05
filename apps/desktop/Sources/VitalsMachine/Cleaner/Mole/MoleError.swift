import Foundation

/// Everything that can go wrong between Vitals and its vendored copy of Mole.
package enum MoleError: Error, Equatable, Sendable {
    // Manifest
    case manifestUnreadable(path: String)
    case manifestMalformed(line: Int, text: String)
    /// The directory differs from MANIFEST.sha256: files missing, files not in
    /// the manifest (symlinks count), or files whose hash changed.
    case manifestMismatch(missing: [String], extra: [String], changed: [String])

    // Running
    case launchFailed(errno: Int32)
    case timedOut(seconds: Int)
    case cancelled
    /// Mole exited in a way the caller does not treat as success.
    case failed(exitCode: Int32, stderr: String)
    /// `uninstall --dry-run` matched none of the names it was given.
    case noMatchingApps
    /// An app name Mole would read as a flag (leading "-") or an empty one.
    case invalidAppName(String)
    /// Mole refused a real uninstall because there is no terminal to confirm on.
    case uninstallRefused
    /// The dry run finished but did not write its preview file.
    case previewMissing(path: String)

    // Parsing
    /// A line the parser does not understand. The whole parse fails; nothing is guessed.
    case unrecognizedLine(line: Int, text: String)
    case malformedJSON(String)
}
