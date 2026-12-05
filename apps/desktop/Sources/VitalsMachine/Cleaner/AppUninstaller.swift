import Foundation
import AppKit

package enum AppUninstaller {
    package struct Outcome {
        package var trashed: [URL] = []
        package var failures: [(url: URL, reason: String)] = []
        package var freedBytes: UInt64 = 0
        package var trashedBytes: UInt64 = 0
        package var systemRemoved = 0
        package var systemRemaining = 0
        package var usedAdmin = false

        package var adminCancelled = false
        package var caskUninstalled = 0
        package var errorMessage: String?

        package var failedBundles: [URL] = []

        package init(trashed: [URL] = [], failures: [(url: URL, reason: String)] = [], freedBytes: UInt64 = 0, trashedBytes: UInt64 = 0, errorMessage: String? = nil, failedBundles: [URL] = []) {
            self.trashed = trashed
            self.failures = failures
            self.freedBytes = freedBytes
            self.trashedBytes = trashedBytes
            self.errorMessage = errorMessage
            self.failedBundles = failedBundles
        }
    }

    package static func runningApplication(bundleID: String?) -> NSRunningApplication? {
        guard let bundleID else { return nil }
        return NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
            .first { !$0.isTerminated }
    }

    @MainActor
    package static func quit(bundleID: String?) async {
        guard let running = runningApplication(bundleID: bundleID) else { return }
        running.terminate()
        var exited = false
        for _ in 0..<20 {
            if running.isTerminated { exited = true; break }
            try? await Task.sleep(for: .milliseconds(100))
        }
        if !exited {
            running.forceTerminate()
            for _ in 0..<5 {
                if running.isTerminated { exited = true; break }
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
        if exited { try? await Task.sleep(for: .milliseconds(250)) }
    }

    package static func bundleNeedsAdmin(_ url: URL) -> Bool {
        let fm = FileManager.default
        if let owner = try? fm.attributesOfItem(atPath: url.path)[.ownerAccountID] as? Int, owner == 0 {
            return true
        }
        return !fm.isWritableFile(atPath: url.deletingLastPathComponent().path)
    }

    package static func uninstall(app: InstalledApp, leftovers: [Leftover], skipBundle: Bool) -> Outcome {
        var outcome = Outcome()
        let userLeftovers = leftovers.filter { !$0.requiresAdmin }

        for leftover in userLeftovers where leftover.category == .launchAgents {
            bootout(agentPlist: leftover.id)
        }

        var sizes: [URL: UInt64] = [app.id: app.sizeBytes ?? 0]
        for leftover in userLeftovers { sizes[leftover.id] = leftover.sizeBytes }

        if !skipBundle {
            do {
                try FileManager.default.trashItem(at: app.id, resultingItemURL: nil)
                outcome.trashed.append(app.id)
                outcome.freedBytes += sizes[app.id] ?? 0
            } catch {
                Log.notice(.uninstall, "bundle trash failed for \(app.id.lastPathComponent), will try admin path", error: error)
                outcome.failedBundles.append(app.id)
            }
        }
        for url in userLeftovers.map(\.id) {
            do {
                try FileManager.default.trashItem(at: url, resultingItemURL: nil)
                outcome.trashed.append(url)
                outcome.freedBytes += sizes[url] ?? 0
            } catch {
                Log.notice(.uninstall, "couldn't trash leftover \(url.lastPathComponent)", error: error)
                outcome.failures.append((url, error.localizedDescription))
            }
        }
        return outcome
    }

    package static func clearDefaults(bundleID: String?) {
        guard let bundleID, LeftoverScanner.isValidBundleID(bundleID) else { return }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/defaults")
        process.arguments = ["delete", bundleID]
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
        } catch {
            Log.notice(.uninstall, "couldn't clear the preferences domain \(bundleID)", error: error)
            return
        }
        process.waitUntilExit()
    }

    package static func homebrewUninstall(cask: String, zap: Bool) -> Bool {
        guard let brew = LeftoverScanner.brewExecutable(),
              cask.range(of: "^[a-z0-9][a-z0-9-]*$", options: .regularExpression) != nil else { return false }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: brew)
        process.arguments = ["uninstall", "--cask"] + (zap ? ["--zap"] : []) + [cask]

        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
        } catch {
            Log.notice(.uninstall, "couldn't launch brew to uninstall cask \(cask)", error: error)
            return false
        }
        process.waitUntilExit()
        return process.terminationStatus == 0
    }

    package static func systemRemovalScript(for paths: [URL]) -> String? {
        let allowedRoots = ["/Library/", "/Users/Shared/", "/private/var/db/receipts/"]
        var lines = ["#!/bin/sh", "# Vitals app removal — exact validated paths only."]
        var any = false
        for url in paths {
            let path = url.standardizedFileURL.path
            guard path.hasPrefix("/"), path != "/", !path.contains(".."), !path.contains("'") else { continue }
            guard !path.hasPrefix("/System") else { continue }
            guard !url.lastPathComponent.hasPrefix("com.apple.") else { continue }

            let underApplications = path.hasPrefix("/Applications/") && url.pathExtension == "app"
            guard underApplications || allowedRoots.contains(where: { path.hasPrefix($0) }) else { continue }
            lines.append("rm -rf '\(path)' 2>/dev/null || true")
            any = true
        }
        return any ? lines.joined(separator: "\n") : nil
    }

    private static func bootout(agentPlist: URL) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/launchctl")
        process.arguments = ["bootout", "gui/\(getuid())", agentPlist.path]
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        guard (try? process.run()) != nil else { return }
        process.waitUntilExit()
    }
}
