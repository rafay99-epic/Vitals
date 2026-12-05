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
        /// The preview is older than `freshness`; nothing runs until the user sees a new one.
        case stale

        package var errorDescription: String? {
            switch self {
            case let .touchesVitals(path): return "Mole's plan includes Vitals itself (\(path)), so nothing was cleaned."
            case .stale: return "The list was more than 5 minutes old, so nothing was cleaned. Vitals scanned again; check the new list and press Clean."
            }
        }
    }

    package let mole: Mole

    package init(mole: Mole) { self.mole = mole }

    package static func bundled() throws -> MoleCleanup { MoleCleanup(mole: try Mole.bundled()) }

    package var version: String { mole.mole.version }

    package static func protectedPaths() -> Set<String> { Set(MoleWhitelist.paths()) }

    package static func protect(_ path: String) throws { try MoleWhitelist.add(path) }

    package func preview(at now: Date = Date()) async throws -> Preview {
        let plan = try await mole.cleanPlan()
        if let path = Self.vitalsPath(in: plan) { throw Refusal.touchesVitals(path) }
        return Preview(plan: plan, at: now)
    }

    /// Cleans what `preview` showed, then verifies. A stale preview refuses,
    /// so `unexpected` is always measured against the list the user saw.
    package func clean(_ preview: Preview, now: Date = Date()) async throws -> Outcome {
        guard now.timeIntervalSince(preview.at) <= Self.freshness else { throw Refusal.stale }
        let current = preview
        let started = now.addingTimeInterval(-1)
        _ = try await mole.clean()
        let history = try await mole.history(limit: Self.historyLimit)
        let session = Self.cleanSession(in: history, since: started)
        // Scope the comparison to this run's session when Mole logged one, so a
        // concurrent clean (terminal Mole, another Vitals channel) can't leak in.
        let window = session.flatMap { Self.window(of: $0) } ?? (started, Date.distantFuture)
        let removed = history.deletions.filter { deletion in
            deletion.removed && (deletion.date.map { $0 >= window.0 && $0 <= window.1 } ?? false)
        }
        return Outcome(
            potential: current.plan.summary?.potential,
            removed: session.map { $0.actions.removed + $0.actions.trashed } ?? removed.count,
            checked: removed.count,
            // A full page means older rows of this run may be cut off.
            removedIsLowerBound: session == nil && history.deletions.count >= Self.historyLimit,
            unexpected: Self.unexpected(removed.map(\.path), plan: current.plan)
        )
    }

    private static let stampFormat: DateFormatter = {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return format
    }()

    /// A session's start and end, widened by a second each way (Mole logs whole seconds).
    package static func window(of session: MoleHistory.Session) -> (Date, Date)? {
        guard let start = stampFormat.date(from: session.startedAt), let end = stampFormat.date(from: session.endedAt) else { return nil }
        return (start.addingTimeInterval(-1), end.addingTimeInterval(1))
    }

    /// The real (not dry-run) clean session that started at or after `since`.
    package static func cleanSession(in history: MoleHistory, since: Date) -> MoleHistory.Session? {
        let format = stampFormat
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
