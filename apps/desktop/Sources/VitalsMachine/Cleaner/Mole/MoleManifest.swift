import CryptoKit
import Foundation

package struct VerifiedMole: Sendable, Equatable {
    package let directory: URL

    package let version: String

    package var entryScript: URL { directory.appendingPathComponent("mole") }
}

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
