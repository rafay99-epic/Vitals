import Foundation
import WidgetKit
import VitalsMachine
import VitalsSnapshot

/// Keeps `widget.json` in the App Group container fresh for the WidgetKit
/// widgets. The app's sample tick asks `isDue`, and only then builds a
/// snapshot and hands it to `write`. Nothing is written while no Vitals widget
/// is placed, and WidgetKit is asked to reload at most once a minute (it
/// budgets reloads; the file itself stays at most 10 s old).
@MainActor
package final class WidgetSnapshotWriter {
    /// The WidgetKit calls, swapped out in tests.
    package struct Center: Sendable {
        package var placedKinds: @Sendable () async -> Set<String>
        package var reload: @Sendable (Set<String>) -> Void

        package init(placedKinds: @escaping @Sendable () async -> Set<String>,
                     reload: @escaping @Sendable (Set<String>) -> Void) {
            self.placedKinds = placedKinds
            self.reload = reload
        }

        package static let live = Center(
            placedKinds: {
                await withCheckedContinuation { done in
                    WidgetCenter.shared.getCurrentConfigurations { result in
                        done.resume(returning: Set(((try? result.get()) ?? []).map(\.kind)))
                    }
                }
            },
            reload: { kinds in kinds.forEach { WidgetCenter.shared.reloadTimelines(ofKind: $0) } }
        )
    }

    package static let writeInterval: TimeInterval = 10
    package static let reloadInterval: TimeInterval = 60
    /// How often to re-ask WidgetKit which widgets are placed.
    package static let lookInterval: TimeInterval = 60

    private let fileURL: URL?
    private let center: Center
    /// Runs the disk write and reload. A serial background queue in the app,
    /// inline in tests.
    private let io: (@escaping @Sendable () -> Void) -> Void
    private(set) var placedKinds: Set<String> = []
    private var lastWrite = Date.distantPast
    private var lastReload = Date.distantPast
    private var lastLook = Date.distantPast

    /// `appGroup` nil (as under `swift run` / `swift test`) turns the writer off.
    package convenience init(appGroup: String? = WidgetSnapshot.appGroupID()) {
        let queue = DispatchQueue(label: "vitals.widget-snapshot", qos: .utility)
        self.init(fileURL: appGroup.flatMap(WidgetSnapshot.fileURL(appGroup:)), center: .live) { queue.async(execute: $0) }
    }

    package init(fileURL: URL?, center: Center, io: @escaping (@escaping @Sendable () -> Void) -> Void) {
        self.fileURL = fileURL
        self.center = center
        self.io = io
    }

    /// True when a placed widget shows GPU readings, which are sampled on demand.
    package var wantsGPU: Bool {
        placedKinds.contains { WidgetKindID(rawValue: $0)?.needsGPU == true }
    }

    /// Whether to build and write a snapshot this tick. Also re-checks the
    /// placed widgets once a minute, so adding the first one starts the writes.
    package func isDue(at now: Date = Date()) -> Bool {
        guard fileURL != nil else { return false }
        if now.timeIntervalSince(lastLook) >= Self.lookInterval {
            lastLook = now
            Task { await refreshPlacedKinds() }
        }
        return !placedKinds.isEmpty && now.timeIntervalSince(lastWrite) >= Self.writeInterval
    }

    package func refreshPlacedKinds() async {
        placedKinds = await center.placedKinds()
    }

    package func write(_ snapshot: WidgetSnapshot, at now: Date = Date()) {
        guard let fileURL, !placedKinds.isEmpty else { return }
        let data: Data
        do { data = try snapshot.encoded() } catch {
            Log.errorOnce(.app, key: "widget-encode", "widget snapshot didn't encode", error: error)
            return
        }
        lastWrite = now
        let reloadDue = now.timeIntervalSince(lastReload) >= Self.reloadInterval
        if reloadDue { lastReload = now }
        let reloadKinds = reloadDue ? placedKinds : []
        let center = center
        io {
            do {
                try FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
                try data.write(to: fileURL, options: .atomic)
            } catch {
                Log.noticeOnce(.app, key: "widget-write", "widget snapshot write failed", error: error)
                return
            }
            if !reloadKinds.isEmpty { center.reload(reloadKinds) }
        }
    }
}
