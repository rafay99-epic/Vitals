import Foundation
import VitalsMachine

package struct StagedUninstall: Identifiable, Sendable {
    package let id = UUID()
    package var apps: [InstalledApp]
    package var leftovers: [URL: [Leftover]]
    package var casks: [URL: String] = [:]
    package var systemExtensions: [URL: [URL]] = [:]
    package var kept: [URL: [URL]] = [:]
    package var bundlesNeedingAdmin: Set<URL> = []
    package var excluded: Set<URL> = []

    package init(apps: [InstalledApp], leftovers: [URL: [Leftover]], casks: [URL: String] = [:], systemExtensions: [URL: [URL]] = [:],
                 kept: [URL: [URL]] = [:], bundlesNeedingAdmin: Set<URL> = []) {
        self.apps = apps
        self.leftovers = leftovers
        self.casks = casks
        self.systemExtensions = systemExtensions
        self.kept = kept
        self.bundlesNeedingAdmin = bundlesNeedingAdmin
    }

    package var totalBytes: UInt64 {
        apps.reduce(0) { $0 + ($1.sizeBytes ?? 0) }
            + leftovers.values.joined().filter { !excluded.contains($0.id) }.reduce(0) { $0 + $1.sizeBytes }
    }

    package var needsAdmin: Bool {
        !bundlesNeedingAdmin.isEmpty
            || leftovers.values.joined().contains { $0.requiresAdmin && !excluded.contains($0.id) }
    }
}

package struct UninstallProgress: Sendable {
    package enum Phase: Equatable, Sendable {
        case quitting(String)
        case removingFiles(String)
        case homebrew(String)
        case awaitingAdmin
        case finishing

        package var label: String {
            switch self {
            case .quitting(let name): return "Quitting \(name)…"
            case .removingFiles(let name): return "Removing \(name) and its files…"
            case .homebrew(let name): return "Uninstalling \(name) with Homebrew…"
            case .awaitingAdmin: return "Enter your administrator password to remove system files…"
            case .finishing: return "Finishing up…"
            }
        }
    }

    package var completedApps: Int
    package let totalApps: Int
    package var phase: Phase
    package var results: [UninstallResult] = []

    package init(completedApps: Int, totalApps: Int, phase: Phase) {
        self.completedApps = completedApps
        self.totalApps = totalApps
        self.phase = phase
    }

    package var fraction: Double { totalApps > 0 ? Double(completedApps) / Double(totalApps) : 0 }
}

package struct UninstallResult: Identifiable, Sendable {
    package enum Outcome: Equatable, Sendable {
        case trashed(items: Int, bytes: UInt64)
        case homebrew
        case pendingAdmin
        case removedViaAdmin
        case failed(items: Int)
    }

    package let id: URL
    package let name: String
    package var outcome: Outcome
}

package enum Uninstaller {
    package struct Staging: Sendable {
        package let staged: StagedUninstall
        package let warning: String?
    }

    package static func stage(_ targets: [InstalledApp]) async -> Staging {
        let casksList = await Task.detached(priority: .userInitiated) { LeftoverScanner.installedCaskTokens() }.value
        var leftovers: [URL: [Leftover]] = [:]
        var casks: [URL: String] = [:]
        var systemExtensions: [URL: [URL]] = [:]
        var kept: [URL: [URL]] = [:]
        var warning: String?
        do {
            let planner = MoleUninstall(mole: try Mole.bundled())
            let plans = await planner.plans(for: targets.map {
                MoleUninstall.Target(bundleURL: $0.id, bundleID: $0.bundleID, name: $0.name)
            })
            var failed: [String] = []
            var notes: [String] = []
            for app in targets {
                switch plans[app.id] {
                case let .success(plan)?:
                    if !plan.kept.isEmpty { kept[app.id] = plan.kept }
                    notes += plan.notes.map { "\(app.name): \($0)" }
                    let found = plan.leftovers
                    leftovers[app.id] = await Task.detached(priority: .userInitiated) {
                        found.map { item in
                            var measured = item
                            if measured.sizeBytes == 0 { measured.sizeBytes = AppInventory.directorySize(item.id) }
                            return measured
                        }
                    }.value
                case let .failure(error)?:
                    failed.append(app.name)
                    Log.error(.uninstall, "Mole couldn't plan the uninstall of \(app.name)", error: error)
                case nil:
                    failed.append(app.name)
                }
            }
            if !failed.isEmpty {
                notes.append("Mole couldn't list leftovers for \(failed.joined(separator: ", ")); only the app itself will be removed.")
            }
            warning = notes.isEmpty ? nil : notes.joined(separator: "\n")
        } catch {
            warning = "\(error.localizedDescription) Only the apps themselves will be removed."
            Log.error(.uninstall, "bundled Mole unavailable for uninstall planning", error: error)
        }
        for app in targets {
            let extensions = await Task.detached(priority: .userInitiated) { LeftoverScanner.systemExtensions(bundleID: app.bundleID) }.value
            if !extensions.isEmpty { systemExtensions[app.id] = extensions }
            guard let candidate = LeftoverScanner.homebrewCask(appName: app.name, installedCasks: casksList) else { continue }
            let owns = await Task.detached(priority: .userInitiated) { LeftoverScanner.caskOwns(appURL: app.id, token: candidate) }.value
            if owns { casks[app.id] = candidate }
        }
        let needAdmin = Set(targets.map(\.id).filter { casks[$0] == nil && AppUninstaller.bundleNeedsAdmin($0) })
        return Staging(
            staged: StagedUninstall(apps: targets, leftovers: leftovers, casks: casks, systemExtensions: systemExtensions,
                                    kept: kept, bundlesNeedingAdmin: needAdmin),
            warning: warning
        )
    }

    package static func isAllowed(_ staged: StagedUninstall) -> Bool {
        staged.apps.allSatisfy { $0.protectedReason == nil && !AppInventory.isProtected(bundleID: $0.bundleID, url: $0.id) }
    }

    @MainActor
    package static func run(_ staged: StagedUninstall, progress report: @MainActor (UninstallProgress) -> Void) async -> UninstallOutcome {
        guard isAllowed(staged) else {
            Log.error(.uninstall, "refusing to uninstall a protected application")
            return UninstallOutcome(errorMessage: "Vitals won't remove a protected application.")
        }
        var progress = UninstallProgress(completedApps: 0, totalApps: staged.apps.count, phase: .quitting(staged.apps.first?.name ?? ""))
        func set(_ phase: UninstallProgress.Phase) {
            progress.phase = phase
            report(progress)
        }
        var combined = AppUninstaller.Outcome()
        var systemPaths: [(url: URL, bytes: UInt64)] = []

        for app in staged.apps {
            set(.quitting(app.name))
            await AppUninstaller.quit(bundleID: app.bundleID)

            let keep = staged.excluded
            let planned = staged.leftovers[app.id] ?? []
            let leftovers = planned.filter { !keep.contains($0.id) }

            var bundleHandledByBrew = false
            if let cask = staged.casks[app.id] {
                set(.homebrew(app.name))
                let zap = !planned.isEmpty && planned.allSatisfy { !keep.contains($0.id) }
                let removed = await Task.detached(priority: .userInitiated) { AppUninstaller.homebrewUninstall(cask: cask, zap: zap) }.value
                if removed { bundleHandledByBrew = true; combined.caskUninstalled += 1 }
            }

            let bundleViaAdmin = !bundleHandledByBrew && staged.bundlesNeedingAdmin.contains(app.id)
            if bundleViaAdmin { systemPaths.append((app.id, app.sizeBytes ?? 0)) }

            set(.removingFiles(app.name))
            let remaining = bundleHandledByBrew ? leftovers.filter { FileManager.default.fileExists(atPath: $0.id.path) } : leftovers
            let skipBundle = bundleHandledByBrew || bundleViaAdmin
            let outcome = await Task.detached(priority: .userInitiated) {
                AppUninstaller.uninstall(app: app, leftovers: remaining, skipBundle: skipBundle)
            }.value
            combined.trashed += outcome.trashed
            combined.failures += outcome.failures
            combined.freedBytes += outcome.freedBytes
            combined.trashedBytes += outcome.freedBytes
            for bundle in outcome.failedBundles { systemPaths.append((bundle, app.sizeBytes ?? 0)) }

            let bundleID = app.bundleID
            await Task.detached(priority: .utility) { AppUninstaller.clearDefaults(bundleID: bundleID) }.value
            for leftover in remaining where leftover.requiresAdmin { systemPaths.append((leftover.id, leftover.sizeBytes)) }

            progress.results.append(result(for: app, outcome: outcome, cask: bundleHandledByBrew, viaAdmin: bundleViaAdmin))
            progress.completedApps += 1
            report(progress)
        }

        var seen = Set<String>()
        let uniqueSystemPaths = systemPaths.filter { seen.insert($0.url.standardizedFileURL.path).inserted }
        if !uniqueSystemPaths.isEmpty, let script = AppUninstaller.systemRemovalScript(for: uniqueSystemPaths.map(\.url)) {
            set(.awaitingAdmin)
            do {
                try await PrivilegedShell.runAsAdmin(script, prompt: "Vitals needs administrator access to remove system-level leftover files.")
                let removed = uniqueSystemPaths.filter { !FileManager.default.fileExists(atPath: $0.url.path) }
                combined.usedAdmin = true
                combined.systemRemoved = removed.count
                combined.systemRemaining = uniqueSystemPaths.count - removed.count
                combined.freedBytes += removed.reduce(0) { $0 + $1.bytes }
            } catch let error as PrivilegedShell.AdminError {
                if error.cancelled {
                    combined.adminCancelled = true
                } else {
                    Log.error(.uninstall, "privileged leftover removal failed — \(error.message)")
                    combined.errorMessage = error.message
                }
            } catch {
                Log.error(.uninstall, "privileged leftover removal failed", error: error)
                combined.errorMessage = error.localizedDescription
            }
        }

        for index in progress.results.indices where progress.results[index].outcome == .pendingAdmin {
            if !FileManager.default.fileExists(atPath: progress.results[index].id.path) {
                progress.results[index].outcome = .removedViaAdmin
            }
        }
        set(.finishing)
        Log.notice(.uninstall, "uninstall finished: \(combined.trashed.count) trashed, \(combined.systemRemoved) system, \(ByteCountFormatter.string(fromByteCount: Int64(combined.freedBytes), countStyle: .file)) freed")
        return combined
    }

    private static func result(for app: InstalledApp, outcome: AppUninstaller.Outcome, cask: Bool, viaAdmin: Bool) -> UninstallResult {
        let result: UninstallResult.Outcome
        if cask {
            result = .homebrew
        } else if viaAdmin || !outcome.failedBundles.isEmpty {
            result = .pendingAdmin
        } else if outcome.failures.isEmpty {
            result = .trashed(items: outcome.trashed.count, bytes: outcome.freedBytes)
        } else {
            result = .failed(items: outcome.failures.count)
        }
        return UninstallResult(id: app.id, name: app.name, outcome: result)
    }
}

package enum Applications {
    private static let inventory = AppInventory()

    @MainActor
    package static func installed() async -> [InstalledApp] {
        var found = await inventory.scan()
        let running = RunningApps.bundleIDs()
        for index in found.indices {
            if let bundleID = found[index].bundleID { found[index].isRunning = running.contains(bundleID) }
        }
        return found
    }

    package static var applicationsFolderReadable: Bool {
        FileManager.default.isReadableFile(atPath: "/Applications")
    }

    package static func sizes(for urls: [URL]) -> AsyncStream<(URL, UInt64)> {
        inventory.sizes(for: urls)
    }
}
