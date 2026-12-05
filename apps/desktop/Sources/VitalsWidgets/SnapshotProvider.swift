import Foundation
import WidgetKit
import VitalsSnapshot

struct SnapshotEntry: TimelineEntry {
    let date: Date
    let state: WidgetState
}

/// Reads `widget.json` from the App Group container; nothing else. The app
/// writes it every 10 s and asks WidgetKit to reload, within its budget.
struct SnapshotProvider: TimelineProvider {
    /// How long before WidgetKit asks again on its own, if the app hasn't.
    private static let refreshAfter: TimeInterval = 15 * 60

    func placeholder(in context: Context) -> SnapshotEntry {
        entry(at: .now)
    }

    func getSnapshot(in context: Context, completion: @escaping (SnapshotEntry) -> Void) {
        completion(entry(at: .now))
    }

    /// The current reading, then the moment it goes stale, so a widget flips
    /// to "Vitals isn't running" on time even if no reload comes.
    func getTimeline(in context: Context, completion: @escaping (Timeline<SnapshotEntry>) -> Void) {
        let now = Date.now
        let snapshot = Self.read()
        var entries = [SnapshotEntry(date: now, state: WidgetState(snapshot: snapshot, at: now))]
        if let snapshot, !snapshot.isStale(at: now) {
            entries.append(SnapshotEntry(date: snapshot.staleAt, state: .stale(since: snapshot.takenAt)))
        }
        let next = min(now.addingTimeInterval(Self.refreshAfter), snapshot?.staleAt ?? .distantFuture)
        completion(Timeline(entries: entries, policy: .after(max(next, now.addingTimeInterval(60)))))
    }

    private func entry(at now: Date) -> SnapshotEntry {
        SnapshotEntry(date: now, state: WidgetState(snapshot: Self.read(), at: now))
    }

    private static func read() -> WidgetSnapshot? {
        guard let group = WidgetSnapshot.appGroupID(),
              let url = WidgetSnapshot.fileURL(appGroup: group) else { return nil }
        return WidgetSnapshot.read(from: url)
    }
}
