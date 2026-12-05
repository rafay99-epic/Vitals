import Foundation
import SwiftUI
import VitalsContracts
import VitalsMachine
import VitalsCore

/// Cleanup pages: Quick (Mole) and per-project Developer junk.
/// Persisted in `@AppStorage("cleanupPage")`.
enum CleanupPage: String, CaseIterable, Identifiable {
    case quick, developer

    var id: String { rawValue }
    var title: String {
        switch self {
        case .quick: return "Quick"
        case .developer: return "Developer"
        }
    }
    var symbol: String {
        switch self {
        case .quick: return "sparkles"
        case .developer: return "hammer"
        }
    }
}

/// Outcome of a Developer sweep. Bytes are what the service confirmed freed.
struct ReclaimResult {
    var freedBytes: UInt64
    var failureCount: Int
}

@MainActor
@Observable
final class CleanupModel {
    // MARK: - Developer junk

    private(set) var devProjects: [DevJunkScanner.Project] = []
    var devSelection: Set<URL> = []
    private(set) var isDevScanning = false
    private(set) var isDevCleaning = false
    private(set) var hasDevRun = false
    private(set) var lastDevResult: ReclaimResult?

    @ObservationIgnored private var devScanTask: Task<Void, Never>?
    /// Reused when deleting so `DevJunkScanner`'s root check validates against the scanned set.
    @ObservationIgnored private var devRoots: [URL] = []

    var selectedDevArtifacts: [DevJunkScanner.Artifact] {
        devProjects.flatMap { project in
            project.artifacts.filter { devSelection.contains($0.url) }
        }
    }
    var devSelectedBytes: UInt64 { selectedDevArtifacts.reduce(0) { $0 + $1.sizeBytes } }
    var devSelectedCount: Int { devSelection.count }
    var devTotalBytes: UInt64 { devProjects.reduce(0) { $0 + $1.totalBytes } }

    /// Projects owning at least one selected artifact, for the confirmation.
    var selectedDevProjects: [DevJunkScanner.Project] {
        devProjects.filter { project in
            project.artifacts.contains { devSelection.contains($0.url) }
        }
    }

    func isDevProjectSelected(_ project: DevJunkScanner.Project) -> Bool {
        !project.artifacts.isEmpty && project.artifacts.allSatisfy { devSelection.contains($0.url) }
    }

    func selectedBytes(in project: DevJunkScanner.Project) -> UInt64 {
        project.artifacts.filter { devSelection.contains($0.url) }.reduce(0) { $0 + $1.sizeBytes }
    }

    func toggleDevArtifact(_ url: URL) {
        if devSelection.contains(url) { devSelection.remove(url) } else { devSelection.insert(url) }
    }

    func toggleDevProject(_ project: DevJunkScanner.Project) {
        if isDevProjectSelected(project) {
            for artifact in project.artifacts { devSelection.remove(artifact.url) }
        } else {
            for artifact in project.artifacts { devSelection.insert(artifact.url) }
        }
    }

    /// An unknown modification date never counts as stale.
    func selectStaleDev(olderThanDays days: Int = 7) {
        guard let cutoff = Calendar.current.date(byAdding: .day, value: -days, to: Date()) else { return }
        devSelection = Set(
            devProjects.flatMap(\.artifacts)
                .filter { ($0.modified ?? .distantFuture) < cutoff }
                .map(\.url)
        )
    }

    func clearDevSelection() { devSelection.removeAll() }

    /// Lists per-project artifacts: structure first, sizes stream in off-main.
    func scanDev() {
        guard !isDevCleaning else { return }
        hasDevRun = true
        devScanTask?.cancel()
        isDevScanning = true
        let home = FileManager.default.homeDirectoryForCurrentUser

        // Detached itself so cancellation reaches the walk; a detached task nested
        // in a main-actor task wouldn't inherit it. A cancelled run leaves
        // isDevScanning alone so a stale run can't hide a fresh scan's spinner.
        devScanTask = Task.detached(priority: .userInitiated) { [weak self] in
            guard let self else { return }
            let roots = DevJunkScanner.defaultRoots(home: home)
            var projects = DevJunkScanner.scan(roots: roots)
            if Task.isCancelled { return }
            let structure = projects
            await MainActor.run {
                guard !Task.isCancelled else { return }
                self.devRoots = roots
                self.devProjects = structure
                self.devSelection.formIntersection(Set(structure.flatMap(\.artifacts).map(\.url)))
            }

            for index in projects.indices {
                if Task.isCancelled { return }
                projects[index] = DevJunkScanner.measured(projects[index])
                if Task.isCancelled { return }
                let snapshot = projects
                await MainActor.run {
                    guard !Task.isCancelled else { return }
                    self.devProjects = snapshot
                }
            }
            await MainActor.run {
                guard !Task.isCancelled else { return }
                self.isDevScanning = false
            }
        }
    }

    func stopDevScan() {
        devScanTask?.cancel()
        isDevScanning = false
    }

    /// Deletes permanently: artifacts are regenerable, so the Trash would only waste space.
    func cleanDev() {
        let targets = selectedDevArtifacts
        guard !targets.isEmpty, !isDevCleaning else { return }
        let roots = devRoots
        isDevCleaning = true

        Task { [weak self] in
            guard let self else { return }
            let result = await Task.detached(priority: .userInitiated) {
                DevJunkScanner.delete(targets, roots: roots)
            }.value
            lastDevResult = ReclaimResult(freedBytes: result.freedBytes, failureCount: result.failures.count)
            Log.notice(.cleanup, "developer clean freed \(ByteCountFormatter.string(fromByteCount: Int64(result.freedBytes), countStyle: .file))\(result.failures.isEmpty ? "" : ", \(result.failures.count) failed")")
            isDevCleaning = false
            devSelection.removeAll()
            scanDev()
        }
    }

    func dismissDevResult() { lastDevResult = nil }

    // MARK: - Quick (Mole)

    /// The last preview Mole wrote, and when.
    private(set) var molePreview: MoleCleanup.Preview?
    private(set) var isMoleScanning = false
    private(set) var isMoleCleaning = false
    private(set) var moleOutcome: MoleCleanup.Outcome?
    private(set) var moleError: String?
    /// Paths in Mole's whitelist, shown as protected in the preview.
    private(set) var protectedPaths: Set<String> = Set(MoleWhitelist.paths())
    /// The bundled Mole's version once it has verified; shown in the footer.
    private(set) var moleVersion: String?
    @ObservationIgnored private var moleTask: Task<Void, Never>?

    /// Verifies the bundled Mole against its manifest before every run; nil
    /// when this build has none or a file changed (then the error says why).
    private func moleCleanup() -> MoleCleanup? {
        do {
            let mole = try Mole.bundled()
            moleVersion = mole.mole.version
            return MoleCleanup(mole: mole)
        } catch {
            moleError = error.localizedDescription
            Log.error(.cleanup, "bundled Mole unavailable", error: error)
            return nil
        }
    }

    func scanMole() {
        guard !isMoleScanning, !isMoleCleaning, let cleanup = moleCleanup() else { return }
        isMoleScanning = true
        moleError = nil
        moleTask = Task { [weak self] in
            do {
                let preview = try await cleanup.preview()
                guard let self, !Task.isCancelled else { return }
                self.molePreview = preview
            } catch {
                guard let self, !Task.isCancelled else { return }
                self.moleError = error.localizedDescription
                Log.error(.cleanup, "Mole preview failed", error: error)
            }
            self?.isMoleScanning = false
        }
    }

    func cancelMoleScan() {
        moleTask?.cancel()
        moleTask = nil
        isMoleScanning = false
    }

    func cleanMole() {
        guard let preview = molePreview, !isMoleCleaning, let cleanup = moleCleanup() else { return }
        isMoleCleaning = true
        moleError = nil
        Log.notice(.cleanup, "Mole quick clean started (\(preview.plan.summary?.items ?? 0) items)")
        moleTask = Task { [weak self] in
            do {
                let outcome = try await cleanup.clean(preview)
                guard let self else { return }
                self.moleOutcome = outcome
                if !outcome.unexpected.isEmpty {
                    Log.error(.cleanup, "Mole removed \(outcome.unexpected.count) paths that weren't in the preview")
                }
                Log.notice(.cleanup, "Mole quick clean finished: \(outcome.removed) removed")
                self.isMoleCleaning = false
                self.molePreview = nil
                self.scanMole()
            } catch MoleCleanup.Refusal.stale {
                guard let self else { return }
                self.isMoleCleaning = false
                self.molePreview = nil
                self.scanMole()
                self.moleError = MoleCleanup.Refusal.stale.localizedDescription
            } catch {
                guard let self else { return }
                Log.error(.cleanup, "Mole clean failed", error: error)
                self.isMoleCleaning = false
                self.molePreview = nil
                self.moleError = "Mole may have removed some files before it stopped. \(error.localizedDescription) Scan again to see what's left."
            }
        }
    }

    /// Adds `path` to Mole's whitelist (shared with terminal Mole) and rescans.
    func protect(_ path: String) {
        do {
            try MoleWhitelist.add(path)
            protectedPaths = Set(MoleWhitelist.paths())
            scanMole()
        } catch {
            moleError = "Couldn't update Mole's whitelist: \(error.localizedDescription)"
        }
    }

    func dismissMoleOutcome() { moleOutcome = nil }
    func dismissMoleError() { moleError = nil }

    deinit {
        devScanTask?.cancel()
        moleTask?.cancel()
    }
}
