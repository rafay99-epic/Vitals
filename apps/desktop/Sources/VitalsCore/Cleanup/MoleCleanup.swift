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
        package let removed: Int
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
        let history = try await mole.history(limit: 2_000)
        let removed = history.deletions.filter { deletion in
            deletion.removed && (deletion.date.map { $0 >= started } ?? false)
        }
        return Outcome(
            potential: current.plan.summary?.potential,
            removed: removed.count,
            unexpected: Self.unexpected(removed.map(\.path), plan: current.plan)
        )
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
