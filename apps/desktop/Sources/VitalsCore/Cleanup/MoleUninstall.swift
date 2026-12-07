import Foundation
import VitalsMachine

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

    package struct Plan: Sendable, Equatable {
        package let leftovers: [Leftover]
        package let kept: [URL]

        package let notes: [String]
    }

    package let mole: Mole

    package init(mole: Mole) { self.mole = mole }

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

    package static func only(_ bundle: URL, in plan: UninstallPlan) throws -> UninstallPlan {
        let path = bundle.standardizedFileURL.path
        let apps = plan.apps.filter { URL(fileURLWithPath: $0.appPath.path).standardizedFileURL.path == path }
        guard !apps.isEmpty else { throw MoleError.noMatchingApps }
        return UninstallPlan(apps: apps, personalDataRemoved: plan.personalDataRemoved, personalDataKept: plan.personalDataKept,
                             unmatchedNames: plan.unmatchedNames, warnings: plan.warnings)
    }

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

    package static func kept(from plan: UninstallPlan, excluding bundle: URL, bundleID: String?) -> [URL] {
        let bundlePath = bundle.standardizedFileURL.path
        let prefs = bundleID.map { ["/Library/Preferences/\($0).plist", "/Library/Preferences/\($0).plist.lockfile"] } ?? []
        return plan.personalDataKept
            .map { URL(fileURLWithPath: $0.path).standardizedFileURL }
            .filter { url in
                !url.path.hasPrefix(bundlePath + "/") && !isVitals(url.path) && !prefs.contains { url.path.hasSuffix($0) }
            }
    }

    private static func isVitals(_ path: String) -> Bool {
        path.contains("/com.syntaxlabtechnology.vitals")
            || path.split(separator: "/").contains { $0.hasPrefix(".vitals") || ($0.hasPrefix("Vitals") && $0.hasSuffix(".app")) }
    }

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
