import CryptoKit
import Foundation

/// A Mole directory that matched its MANIFEST.sha256 when it was checked.
/// Only `MoleManifest.verify` makes one, so holding a value means the check ran.
package struct VerifiedMole: Sendable, Equatable {
    package let directory: URL
    /// First line of the VERSION file written by `Scripts/vendor-mole.sh`, e.g. `V1.75.0`.
    package let version: String

    package var entryScript: URL { directory.appendingPathComponent("mole") }
}

/// Checks a vendored Mole copy against the MANIFEST.sha256 that
/// `Scripts/vendor-mole.sh` wrote: every listed file present with the same
/// sha256, and nothing else (no extra files, no symlinks).
package enum MoleManifest {
    package static let fileName = "MANIFEST.sha256"

    package static func verify(_ directory: URL) throws(MoleError) -> VerifiedMole {
        let root = directory.resolvingSymlinksInPath()
        let manifestURL = root.appendingPathComponent(fileName)
        guard let text = try? String(contentsOf: manifestURL, encoding: .utf8) else {
            throw .manifestUnreadable(path: manifestURL.path)
        }
        let expected = try parse(text)

        var actual: [String: URL] = [:]
        var extra: [String] = []
        // The path-based walker yields relative paths and does not follow symlinks.
        guard let walker = FileManager.default.enumerator(atPath: root.path) else {
            throw .manifestUnreadable(path: root.path)
        }
        while let relative = walker.nextObject() as? String {
            let type = walker.fileAttributes?[.type] as? FileAttributeType
            if type == .typeDirectory || relative == fileName { continue }
            if type == .typeRegular {
                actual[relative] = root.appendingPathComponent(relative)
            } else {
                extra.append(relative)
            }
        }

        extra += actual.keys.filter { expected[$0] == nil }
        let missing = expected.keys.filter { actual[$0] == nil }
        let changed = expected.compactMap { relative, hash -> String? in
            guard let url = actual[relative] else { return nil }
            guard let data = try? Data(contentsOf: url) else { return relative }
            return sha256Hex(data) == hash ? nil : relative
        }
        guard missing.isEmpty, extra.isEmpty, changed.isEmpty else {
            throw .manifestMismatch(missing: missing.sorted(), extra: extra.sorted(), changed: changed.sorted())
        }

        let versionText = (try? String(contentsOf: root.appendingPathComponent("VERSION"), encoding: .utf8)) ?? ""
        let version = versionText.split(separator: "\n").first.map(String.init) ?? ""
        return VerifiedMole(directory: root, version: version)
    }

    /// `<64 hex>  <relative path>` per line, as `shasum -a 256` prints it.
    static func parse(_ text: String) throws(MoleError) -> [String: String] {
        var entries: [String: String] = [:]
        var lines = text.split(separator: "\n", omittingEmptySubsequences: false)
        if lines.last?.isEmpty == true { lines.removeLast() }
        for (index, line) in lines.enumerated() {
            guard let match = line.wholeMatch(of: /([0-9a-f]{64})  (.+)/) else {
                throw .manifestMalformed(line: index + 1, text: String(line))
            }
            let path = String(match.2)
            let parts = path.split(separator: "/", omittingEmptySubsequences: false)
            guard !path.hasPrefix("/"), !parts.contains(where: { $0.isEmpty || $0 == "." || $0 == ".." }),
                  entries[path] == nil
            else { throw .manifestMalformed(line: index + 1, text: String(line)) }
            entries[path] = String(match.1)
        }
        return entries
    }

    static func sha256Hex(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}
