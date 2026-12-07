import Foundation

package struct Leftover: Identifiable, Hashable {
    package enum Domain { case user, system }

    package enum Category: String, CaseIterable {
        case appSupport = "Application Support"
        case caches = "Caches"
        case preferences = "Preferences"
        case logs = "Logs"
        case crashReports = "Crash Reports"
        case savedState = "Saved State"
        case containers = "Containers"
        case webData = "Web & Cookies"
        case launchAgents = "Launch Agents"
        case scripts = "Application Scripts"
        case plugins = "Plug-ins & Extensions"
        case helperTools = "Helper Tools"
        case receipts = "Receipts"
        case shared = "Shared Data"
    }

    package let id: URL
    package let category: Category
    package let domain: Domain
    package var sizeBytes: UInt64

    package var requiresAdmin: Bool { domain == .system }

    package init(id: URL, category: Category, domain: Domain, sizeBytes: UInt64) {
        self.id = id
        self.category = category
        self.domain = domain
        self.sizeBytes = sizeBytes
    }
}

package enum LeftoverScanner {
    package static func isValidBundleID(_ bundleID: String) -> Bool {
        let parts = bundleID.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count >= 2 else { return false }
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-")
        return parts.allSatisfy { part in
            !part.isEmpty && part.unicodeScalars.allSatisfy { allowed.contains($0) }
        }
    }

    package static func brewExecutable() -> String? {
        ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"].first(where: FileManager.default.isExecutableFile)
    }

    package static func installedCaskTokens() -> [String] {
        guard let brew = brewExecutable() else { return [] }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: brew)
        process.arguments = ["list", "--cask", "-1"]
        let out = Pipe()
        process.standardOutput = out
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
        } catch {
            Log.notice(.uninstall, "couldn't launch brew to list casks — cask leftovers may be under-reported", error: error)
            return []
        }

        let data = out.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else { return [] }
        return (String(data: data, encoding: .utf8) ?? "")
            .split(separator: "\n")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
    }

    package static func homebrewCask(appName: String, installedCasks: [String]) -> String? {
        guard !installedCasks.isEmpty else { return nil }
        let tokens = Set(installedCasks)
        let lower = appName.lowercased()
        for candidate in [lower.replacingOccurrences(of: " ", with: "-"),
                          lower.replacingOccurrences(of: " ", with: "")]
        where tokens.contains(candidate) {
            return candidate
        }
        return nil
    }

    package static func caskOwns(appURL: URL, token: String, listOutput: String? = nil) -> Bool {
        guard token.range(of: "^[a-z0-9][a-z0-9-]*$", options: .regularExpression) != nil else {
            return false
        }

        let output: String
        if let listOutput {
            output = listOutput
        } else {
            guard let brew = brewExecutable() else { return false }
            let process = Process()
            process.executableURL = URL(fileURLWithPath: brew)
            process.arguments = ["list", "--cask", token]
            let out = Pipe()
            process.standardOutput = out
            process.standardError = FileHandle.nullDevice
            do {
                try process.run()
            } catch {
                return false
            }
            let data = out.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            guard process.terminationStatus == 0 else { return false }
            output = String(data: data, encoding: .utf8) ?? ""
        }

        let target = appURL.standardizedFileURL.resolvingSymlinksInPath()
        return output.split(whereSeparator: { $0.isNewline }).contains { line in
            let path = line.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !path.isEmpty else { return false }
            return URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath() == target
        }
    }

    package static func systemExtensions(bundleID: String?) -> [URL] {
        guard let bundleID, isValidBundleID(bundleID) else { return [] }
        let base = URL(fileURLWithPath: "/Library/SystemExtensions")
        guard FileManager.default.fileExists(atPath: base.path),
              let enumerator = FileManager.default.enumerator(
                at: base, includingPropertiesForKeys: nil,
                options: [.skipsHiddenFiles], errorHandler: { _, _ in true }) else { return [] }

        var found: [URL] = []
        for case let url as URL in enumerator where url.pathExtension == "systemextension" {
            let name = url.deletingPathExtension().lastPathComponent
            if startsWithBundleBoundary(name, bundleID) { found.append(url) }
        }
        return found
    }

    private static func startsWithBundleBoundary(_ filename: String, _ bundleID: String) -> Bool {
        filename == bundleID || filename.hasPrefix(bundleID + ".") || filename.hasPrefix(bundleID + " ")
    }
}
