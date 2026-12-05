import Foundation
import VitalsMachine

/// Finds what each app left behind by asking Mole for an uninstall plan.
///
/// Mole won't remove anything without a terminal to confirm in, and it only
/// lists system-domain files ("review only"), so Vitals carries out the plan:
/// `AppUninstaller` moves user files to the Trash and removes system files
/// through its validated root script. This type only plans.
package struct MoleUninstall: Sendable {
    package struct Target: Sendable {
        package let bundleURL: URL
        package let bundleID: String?
        package let name: String

        package init(bundleURL: URL, bundleID: String?, name: String) {
            self.bundleURL = bundleURL
            self.bundleID = bundleID
            self.name = name
        }
    }

    /// One app's plan: what Vitals removes, and the personal data Mole keeps
    /// (preferences, containers…) that the sheet lists so nothing stays silently.
    package struct Plan: Sendable, Equatable {
        package let leftovers: [Leftover]
        package let kept: [URL]
        /// Mole's own notes and warnings for this app, shown in the sheet.
        package let notes: [String]
    }

    package let mole: Mole

    package init(mole: Mole) { self.mole = mole }

    /// One plan per app (Mole lists personal data for all apps as one block, so
    /// planning them together would blur whose files are whose).
    package func plans(for targets: [Target]) async -> [URL: Result<Plan, Error>] {
        let names = (try? await mole.installedApps()) ?? []
        var out: [URL: Result<Plan, Error>] = [:]
        for target in targets {
            let name = Self.moleName(for: target, in: names)
            do {
                let full = try await mole.uninstallPlan(for: [name])
                let plan = try Self.only(target.bundleURL, in: full)
                out[target.bundleURL] = .success(Plan(
                    leftovers: Self.leftovers(from: plan, excluding: target.bundleURL),
                    kept: Self.kept(from: plan, excluding: target.bundleURL, bundleID: target.bundleID),
                    notes: plan.apps.flatMap(\.notes) + plan.warnings
                ))
            } catch {
                out[target.bundleURL] = .failure(error)
            }
        }
        return out
    }

    /// The plan narrowed to the app at `bundle`. Mole matches by name, so a plan
    /// for some other app (or none) refuses instead of trashing its files.
    package static func only(_ bundle: URL, in plan: UninstallPlan) throws -> UninstallPlan {
        let path = bundle.standardizedFileURL.path
        let apps = plan.apps.filter { URL(fileURLWithPath: $0.appPath.path).standardizedFileURL.path == path }
        guard !apps.isEmpty else { throw MoleError.noMatchingApps }
        return UninstallPlan(apps: apps, personalDataRemoved: plan.personalDataRemoved, personalDataKept: plan.personalDataKept,
                             unmatchedNames: plan.unmatchedNames, warnings: plan.warnings)
    }

    /// The name Mole uninstalls this app by: matched on bundle path, then bundle
    /// id, falling back to the display name.
    package static func moleName(for target: Target, in apps: [MoleApp]) -> String {
        let path = target.bundleURL.standardizedFileURL.path
        if let byPath = apps.first(where: { URL(fileURLWithPath: $0.path).standardizedFileURL.path == path }) {
            return byPath.uninstallName
        }
        if let id = target.bundleID, let byID = apps.first(where: { $0.bundleID == id }) {
            return byID.uninstallName
        }
        return target.name
    }

    /// Converts a plan into leftovers, never including the bundle itself, a
    /// Vitals bundle or data folder, or anything under /System.
    package static func leftovers(from plan: UninstallPlan, excluding bundle: URL) -> [Leftover] {
        let bundlePath = bundle.standardizedFileURL.path
        var seen = Set<String>()
        func make(_ path: PlanPath, _ domain: Leftover.Domain) -> Leftover? {
            let url = URL(fileURLWithPath: path.path).standardizedFileURL
            let p = url.path
            guard p != bundlePath, !p.hasPrefix(bundlePath + "/"), !p.hasPrefix("/System"),
                  !isVitals(p), seen.insert(p).inserted else { return nil }
            return Leftover(id: url, category: category(for: p), domain: domain, sizeBytes: path.size?.bytes.map { UInt64(max(0, $0)) } ?? 0)
        }
        let user = plan.apps.flatMap(\.userFiles).compactMap { make($0, .user) }
        let personal = plan.personalDataRemoved.compactMap { make($0, .user) }
        let system = plan.apps.flatMap(\.systemFiles).compactMap { make($0, .system) }
        return user + personal + system
    }

    /// Personal data Mole leaves on disk, with the same exclusions as `leftovers`.
    /// The app's own preferences file is left out: Vitals clears it itself with
    /// `defaults delete <bundle id>` (`AppUninstaller.clearDefaults`).
    package static func kept(from plan: UninstallPlan, excluding bundle: URL, bundleID: String?) -> [URL] {
        let bundlePath = bundle.standardizedFileURL.path
        let prefs = bundleID.map { ["/Library/Preferences/\($0).plist", "/Library/Preferences/\($0).plist.lockfile"] } ?? []
        return plan.personalDataKept
            .map { URL(fileURLWithPath: $0.path).standardizedFileURL }
            .filter { url in
                !url.path.hasPrefix(bundlePath + "/") && !isVitals(url.path) && !prefs.contains { url.path.hasSuffix($0) }
            }
    }

    /// A Vitals data folder (`.vitals*`) or app bundle (`Vitals*.app`), or Vitals' own caches.
    private static func isVitals(_ path: String) -> Bool {
        path.contains("/com.syntaxlabtechnology.vitals")
            || path.split(separator: "/").contains { $0.hasPrefix(".vitals") || ($0.hasPrefix("Vitals") && $0.hasSuffix(".app")) }
    }

    /// The display group for a leftover, from where it lives.
    package static func category(for path: String) -> Leftover.Category {
        let rules: [(String, Leftover.Category)] = [
            ("/PrivilegedHelperTools/", .helperTools),
            ("/LaunchAgents/", .launchAgents),
            ("/LaunchDaemons/", .launchAgents),
            ("/receipts/", .receipts),
            ("/Saved Application State/", .savedState),
            ("/Group Containers/", .containers),
            ("/Containers/", .containers),
            ("/Application Scripts/", .scripts),
            ("/Preferences/", .preferences),
            ("/Caches/", .caches),
            ("/private/var/folders/", .caches),
            ("/var/folders/", .caches),
            ("/Logs/DiagnosticReports/", .crashReports),
            ("/Logs/", .logs),
            ("/WebKit/", .webData),
            ("/HTTPStorages/", .webData),
            ("/Cookies/", .webData),
            ("/PlugIns/", .plugins),
            ("/Extensions/", .plugins),
            ("/Internet Plug-Ins/", .plugins),
        ]
        return rules.first { path.contains($0.0) }?.1 ?? .appSupport
    }
}
