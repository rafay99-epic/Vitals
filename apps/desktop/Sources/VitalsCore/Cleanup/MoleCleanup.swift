import Foundation
import VitalsMachine

package struct MoleCleanup: Sendable {
    package static let freshness: TimeInterval = 300

    package static let historyLimit = 200

    package struct Preview: Sendable, Equatable {
        package let plan: CleanPlan
        package let at: Date

        package var countableItems: [CleanPlan.Item] {
            plan.sections.flatMap(\.items).filter { $0.countedUnder == nil }
        }
    }

    package struct Outcome: Sendable, Equatable {
        package let potential: MoleSize?

        package let removed: Int

        package let checked: Int

        package let removedIsLowerBound: Bool

        package let unexpected: [String]
    }

    package enum Refusal: Error, Equatable, LocalizedError {
        case touchesVitals(String)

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

    package func clean(_ preview: Preview, now: Date = Date()) async throws -> Outcome {
        guard now.timeIntervalSince(preview.at) <= Self.freshness else { throw Refusal.stale }
        let current = preview
        let started = now.addingTimeInterval(-1)
        _ = try await mole.clean()
        let history = try await mole.history(limit: Self.historyLimit)
        let session = Self.cleanSession(in: history, since: started)

        let window = session.flatMap { Self.window(of: $0) } ?? (started, Date.distantFuture)
        let removed = history.deletions.filter { deletion in
            deletion.removed && (deletion.date.map { $0 >= window.0 && $0 <= window.1 } ?? false)
        }
        return Outcome(
            potential: current.plan.summary?.potential,
            removed: session.map { $0.actions.removed + $0.actions.trashed } ?? removed.count,
            checked: removed.count,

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

    package static func window(of session: MoleHistory.Session) -> (Date, Date)? {
        guard let start = stampFormat.date(from: session.startedAt), let end = stampFormat.date(from: session.endedAt) else { return nil }
        return (start.addingTimeInterval(-1), end.addingTimeInterval(1))
    }

    package static func cleanSession(in history: MoleHistory, since: Date) -> MoleHistory.Session? {
        let format = stampFormat

        let floor = since.addingTimeInterval(-1)

        return history.sessions
            .filter { $0.command == "clean" && (format.date(from: $0.startedAt).map { $0 >= floor } ?? false) }
            .max { $0.startedAt < $1.startedAt }
    }

    package static func unexpected(_ removed: [String], plan: CleanPlan) -> [String] {
        let planned = plan.sections.flatMap(\.items).map(\.path)
        return removed.filter { path in
            !planned.contains { path == $0 || path.hasPrefix($0.hasSuffix("/") ? $0 : $0 + "/") }
        }
    }

    package static func vitalsPath(in plan: CleanPlan) -> String? {
        let bundles = ["/Vitals.app", "/Vitals Nightly.app", "/Vitals Dev.app"]
        return plan.sections.flatMap(\.items).map(\.path).first { path in
            bundles.contains { path.hasSuffix($0) || path.contains($0 + "/") }
                || path.split(separator: "/").contains { $0.hasPrefix(".vitals") }
        }
    }
}
