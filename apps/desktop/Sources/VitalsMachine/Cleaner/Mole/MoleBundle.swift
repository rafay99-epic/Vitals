import Foundation

extension Mole {
    /// The pinned copy `build.sh` puts in `Contents/Resources/Mole`, verified
    /// against its manifest. Throws in a build without it (`swift run`) or when a
    /// file changed, so cleanup refuses instead of running unknown scripts.
    package static func bundled(bundle: Bundle = .main) throws(MoleError) -> Mole {
        guard let resources = bundle.resourceURL else {
            throw .manifestUnreadable(path: "Contents/Resources/Mole")
        }
        return Mole(try MoleManifest.verify(resources.appendingPathComponent("Mole", isDirectory: true)))
    }
}

/// Mole's own whitelist (`~/.config/mole/whitelist`), one path per line. Mole
/// fixes the location, so a path protected in Vitals is protected in terminal
/// Mole too, and the other way round.
package enum MoleWhitelist {
    package static func file(home: String = NSHomeDirectory()) -> URL {
        URL(fileURLWithPath: home).appendingPathComponent(".config/mole/whitelist")
    }

    /// Paths currently protected; empty when there's no whitelist yet.
    package static func paths(home: String = NSHomeDirectory()) -> [String] {
        guard let text = try? String(contentsOf: file(home: home), encoding: .utf8) else { return [] }
        return text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && !$0.hasPrefix("#") }
    }

    /// Appends `path` unless it's already listed. Keeps every existing line.
    package static func add(_ path: String, home: String = NSHomeDirectory()) throws {
        guard !paths(home: home).contains(path) else { return }
        let url = file(home: home)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        var text = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        if !text.isEmpty, !text.hasSuffix("\n") { text += "\n" }
        text += path + "\n"
        try text.write(to: url, atomically: true, encoding: .utf8)
    }
}

extension MoleError: LocalizedError {
    package var errorDescription: String? {
        switch self {
        case .manifestUnreadable, .manifestMalformed, .manifestMismatch:
            return "Cleanup is unavailable in this build of Vitals (the bundled Mole didn't verify)."
        case .launchFailed: return "Mole couldn't start."
        case let .timedOut(seconds): return "Mole didn't finish within \(seconds / 60) minutes."
        case .cancelled: return "Cancelled."
        case let .failed(code, stderr): return "Mole stopped with an error (\(code)). \(stderr.prefix(200))"
        case .noMatchingApps: return "Mole didn't find that app."
        case let .invalidAppName(name): return "Can't plan an uninstall for \"\(name)\"."
        case .uninstallRefused: return "Mole only uninstalls from a terminal."
        case .previewMissing: return "Mole finished without writing its preview."
        case .unrecognizedLine, .malformedJSON:
            return "Mole's output changed in a way this version of Vitals doesn't understand, so nothing was cleaned."
        }
    }
}
