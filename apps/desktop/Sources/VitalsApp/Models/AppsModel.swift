import Foundation
import SwiftUI
import VitalsCore

@MainActor
@Observable
final class AppsModel {
    enum SortOrder: String, CaseIterable, Identifiable {
        case name, size
        var id: String { rawValue }
        var label: String { self == .name ? "Name" : "Size" }
    }

    private(set) var apps: [InstalledApp] = [] { didSet { refilter() } }
    private(set) var isScanning = false
    var selection: Set<URL> = []
    var searchText = "" { didSet { if searchText != oldValue { refilter() } } }
    var sortOrder: SortOrder = .name { didSet { if sortOrder != oldValue { refilter() } } }
    var staged: StagedUninstall?
    private(set) var isPreparingUninstall = false
    /// Non-nil while an uninstall runs; the sheet (bound to `staged`) shows it.
    private(set) var uninstallProgress: UninstallProgress?
    private(set) var lastOutcome: UninstallOutcome?
    /// Set when Mole couldn't plan leftovers for some apps; the sheet shows it.
    private(set) var planWarning: String?
    /// Set when /Applications itself couldn't be read, as opposed to nothing removable.
    private(set) var loadError: String?

    @ObservationIgnored private var sizeTask: Task<Void, Never>?

    private(set) var filteredApps: [InstalledApp] = []

    private func refilter() {
        var result = apps
        if !searchText.isEmpty {
            result = result.filter {
                $0.name.localizedCaseInsensitiveContains(searchText)
                    || ($0.bundleID?.localizedCaseInsensitiveContains(searchText) ?? false)
            }
        }
        if sortOrder == .size {
            result = result.sorted { ($0.sizeBytes ?? 0) > ($1.sizeBytes ?? 0) }
        }
        filteredApps = result
    }

    var selectedApps: [InstalledApp] {
        apps.filter { $0.protectedReason == nil && selection.contains($0.id) }
    }

    var selectedBytes: UInt64 {
        selectedApps.reduce(0) { $0 + ($1.sizeBytes ?? 0) }
    }

    var totalBytes: UInt64 {
        apps.reduce(0) { $0 + ($1.sizeBytes ?? 0) }
    }

    var runningCount: Int {
        apps.filter(\.isRunning).count
    }

    func refresh() {
        guard !isScanning else { return }
        isScanning = true
        loadError = nil
        selection.removeAll()
        sizeTask?.cancel()
        Task {
            let found = await Applications.installed()
            apps = found
            if found.isEmpty, !Applications.applicationsFolderReadable {
                loadError = "Vitals couldn't read your Applications folder."
            }
            isScanning = false
            computeSizes()
        }
    }

    deinit {
        sizeTask?.cancel()
    }

    /// Batched: publishing each streamed size would re-render the list per app.
    private func computeSizes() {
        let urls = apps.map(\.id)
        sizeTask = Task { [weak self] in
            guard let self else { return }
            var buffer: [URL: UInt64] = [:]
            for await (url, size) in Applications.sizes(for: urls) {
                if Task.isCancelled { return }
                buffer[url] = size
                if buffer.count >= 10 {
                    applySizes(buffer)
                    buffer.removeAll(keepingCapacity: true)
                }
            }
            applySizes(buffer)
        }
    }

    private func applySizes(_ sizes: [URL: UInt64]) {
        guard !sizes.isEmpty else { return }
        var updated = apps
        for index in updated.indices {
            if let size = sizes[updated[index].id] {
                updated[index].sizeBytes = size
            }
        }
        apps = updated
    }

    func prepareUninstall() {
        let targets = selectedApps
        guard !targets.isEmpty, !isPreparingUninstall else { return }
        isPreparingUninstall = true
        planWarning = nil
        Task {
            let staging = await Uninstaller.stage(targets)
            planWarning = staging.warning
            staged = staging.staged
            isPreparingUninstall = false
        }
    }

    func executeStagedUninstall() {
        guard let staged, uninstallProgress == nil else { return }
        guard Uninstaller.isAllowed(staged) else {
            Log.error(.uninstall, "refusing to uninstall a protected application")
            self.staged = nil
            return
        }
        uninstallProgress = UninstallProgress(completedApps: 0, totalApps: staged.apps.count, phase: .quitting(staged.apps.first?.name ?? ""))
        Task {
            let outcome = await Uninstaller.run(staged) { [weak self] progress in self?.uninstallProgress = progress }
            lastOutcome = outcome
            uninstallProgress = nil
            refresh()
        }
    }

    func finishUninstall() {
        staged = nil
        lastOutcome = nil
        uninstallProgress = nil
    }
}
