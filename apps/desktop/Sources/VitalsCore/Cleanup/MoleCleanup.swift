import Foundation
import VitalsMachine

/// Quick clean through Mole: preview, clean, then check what actually went.
///
/// Mole has no item selection: a run deletes everything in its preview except
/// whitelisted paths, and it rescans when it runs. So the preview the user saw
/// must be fresh (`freshness`), and afterwards Mole's own deletion log is
/// compared with that preview so anything extra is surfaced, not hidden.
package struct MoleCleanup: Sendable {
    /// A preview older than this is rescanned before cleaning.
    package static let freshness: TimeInterval = 300
    /// Mole's `history --limit` never returns more than this many deletions.
    package static let historyLimit = 200

    package struct Preview: Sendable, Equatable {
        package let plan: CleanPlan
        package let at: Date

        /// Rows whose bytes aren't already counted under a parent row.
        package var countableItems: [CleanPlan.Item] {
            plan.sections.flatMap(\.items).filter { $0.countedUnder == nil }
        }
    }

    package struct Outcome: Sendable, Equatable {
        /// Mole's own estimate for the run that was cleaned.
        package let potential: MoleSize?
        /// Items Mole's own session summary says it removed.
        package let removed: Int
        /// How many of those Vitals compared with the preview. Less than
        /// `removed` when the run was bigger than `historyLimit`.
        package let checked: Int
        /// True when Mole logged no session for the run, so `removed` comes from
        /// its capped deletion list and may be short.
        package let removedIsLowerBound: Bool
        /// Removed paths that weren't in the preview (Mole rescans when it runs).
        package let unexpected: [String]
    }

    package enum Refusal: Error, Equatable, LocalizedError {
        /// The preview names Vitals itself or its data; nothing runs.
        case touchesVitals(String)

        package var errorDescription: String? {
            switch self {
            case let .touchesVitals(path): return "Mole's plan includes Vitals itself (\(path)), so nothing was cleaned."
            }
        }
    }

    package let mole: Mole

    package init(mole: Mole) { self.mole = mole }

    package func preview(at now: Date = Date()) async throws -> Preview {
        let plan = try await mole.cleanPlan()
        if let path = Self.vitalsPath(in: plan) { throw Refusal.touchesVitals(path) }
        return Preview(plan: plan, at: now)
    }

    /// Cleans, rescanning first when `preview` is stale, then verifies.
    package func clean(_ preview: Preview, now: Date = Date()) async throws -> Outcome {
        let current = now.timeIntervalSince(preview.at) <= Self.freshness ? preview : try await self.preview(at: now)
        let started = now.addingTimeInterval(-1)
        _ = try await mole.clean()
        let history = try await mole.history(limit: Self.historyLimit)
        let removed = history.deletions.filter { deletion in
            deletion.removed && (deletion.date.map { $0 >= started } ?? false)
        }
        let session = Self.cleanSession(in: history, since: started)
        return Outcome(
            potential: current.plan.summary?.potential,
            removed: session.map { $0.actions.removed + $0.actions.trashed } ?? removed.count,
            checked: removed.count,
            removedIsLowerBound: session == nil && removed.count >= Self.historyLimit,
            unexpected: Self.unexpected(removed.map(\.path), plan: current.plan)
        )
    }

    /// The real (not dry-run) clean session that started at or after `since`.
    package static func cleanSession(in history: MoleHistory, since: Date) -> MoleHistory.Session? {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd HH:mm:ss"
        // Mole logs whole seconds; allow the second the run started in.
        let floor = since.addingTimeInterval(-1)
        // Newest by start time; the stamp format sorts as text.
        return history.sessions
            .filter { $0.command == "clean" && (format.date(from: $0.startedAt).map { $0 >= floor } ?? false) }
            .max { $0.startedAt < $1.startedAt }
    }

    /// Removed paths that are neither a preview row nor inside one.
    package static func unexpected(_ removed: [String], plan: CleanPlan) -> [String] {
        let planned = plan.sections.flatMap(\.items).map(\.path)
        return removed.filter { path in
            !planned.contains { path == $0 || path.hasPrefix($0.hasSuffix("/") ? $0 : $0 + "/") }
        }
    }

    /// The first row that is a Vitals app bundle or a Vitals data folder (any channel).
    package static func vitalsPath(in plan: CleanPlan) -> String? {
        let bundles = ["/Vitals.app", "/Vitals Nightly.app", "/Vitals Dev.app"]
        return plan.sections.flatMap(\.items).map(\.path).first { path in
            bundles.contains { path.hasSuffix($0) || path.contains($0 + "/") }
                || path.split(separator: "/").contains { $0.hasPrefix(".vitals") }
        }
    }
}
