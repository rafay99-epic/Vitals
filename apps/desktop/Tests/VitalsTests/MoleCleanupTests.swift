import Testing
import Foundation
@testable import VitalsCore
@testable import VitalsMachine

/// Locks the Mole safety rules that replaced the old cleaner's: a plan that
/// names Vitals refuses, anything removed outside the preview is reported, and
/// an uninstall plan never hands back the bundle itself, Vitals or /System.
struct MoleCleanupTests {
    private func plan(_ paths: [String]) -> CleanPlan {
        CleanPlan(
            sections: [CleanPlan.Section(title: "Caches", items: paths.map { CleanPlan.Item(path: $0, size: MoleSize("1MB"), itemCount: 1, countedUnder: nil) })],
            summary: nil
        )
    }

    @Test func aPlanThatNamesVitalsRefuses() {
        #expect(MoleCleanup.vitalsPath(in: plan(["/Users/test/Library/Caches/foo"])) == nil)
        #expect(MoleCleanup.vitalsPath(in: plan(["/Applications/Vitals Nightly.app"])) == "/Applications/Vitals Nightly.app")
        #expect(MoleCleanup.vitalsPath(in: plan(["/Users/test/.vitals-dev/history"])) == "/Users/test/.vitals-dev/history")
    }

    @Test func removalsOutsideThePreviewAreReported() {
        let preview = plan(["/Users/test/Library/Caches/a", "/Users/test/Library/Logs/b/"])
        let removed = ["/Users/test/Library/Caches/a", "/Users/test/Library/Caches/a/x", "/Users/test/Library/Logs/b/y", "/Users/test/Library/Caches/ab"]
        #expect(MoleCleanup.unexpected(removed, plan: preview) == ["/Users/test/Library/Caches/ab"])
    }

    @Test func uninstallLeftoversSkipTheBundleVitalsAndSystem() {
        let app = UninstallPlan.App(
            name: "Foo", size: MoleSize("10MB"), isHomebrewCask: false,
            appPath: PlanPath(path: "/Applications/Foo.app", size: nil),
            userFiles: [
                PlanPath(path: "/Users/test/Library/Caches/com.foo", size: MoleSize("2MB")),
                PlanPath(path: "/Applications/Foo.app/Contents", size: nil),
                PlanPath(path: "/Users/test/Library/Caches/com.syntaxlabtechnology.vitals", size: nil),
            ],
            systemFiles: [
                PlanPath(path: "/Library/LaunchDaemons/com.foo.helper.plist", size: nil),
                PlanPath(path: "/System/Library/Foo", size: nil),
            ],
            notes: []
        )
        let plan = UninstallPlan(apps: [app], personalDataRemoved: [PlanPath(path: "/Users/test/Library/Preferences/com.foo.plist", size: nil)], personalDataKept: [], unmatchedNames: [], warnings: [])
        let leftovers = MoleUninstall.leftovers(from: plan, excluding: URL(fileURLWithPath: "/Applications/Foo.app"))
        #expect(leftovers.map(\.id.path) == [
            "/Users/test/Library/Caches/com.foo",
            "/Users/test/Library/Preferences/com.foo.plist",
            "/Library/LaunchDaemons/com.foo.helper.plist",
        ])
        #expect(leftovers.map(\.domain) == [.user, .user, .system])
        #expect(leftovers.map(\.category) == [.caches, .preferences, .launchAgents])
        #expect(leftovers.first?.sizeBytes == 2_000_000)
    }

    @Test func moleNameMatchesByPathThenBundleID() throws {
        let json = #"[{"name": "Foo", "bundle_id": "com.foo", "source": "Homebrew", "uninstall_name": "foo-cask", "path": "/Applications/Foo.app", "size": "--"}]"#
        let apps = try MoleParser.apps(json)
        let byPath = MoleUninstall.Target(bundleURL: URL(fileURLWithPath: "/Applications/Foo.app"), bundleID: nil, name: "Foo")
        let byID = MoleUninstall.Target(bundleURL: URL(fileURLWithPath: "/Users/test/Applications/Foo.app"), bundleID: "com.foo", name: "Foo")
        let unknown = MoleUninstall.Target(bundleURL: URL(fileURLWithPath: "/Applications/Bar.app"), bundleID: "com.bar", name: "Bar")
        #expect(MoleUninstall.moleName(for: byPath, in: apps) == "foo-cask")
        #expect(MoleUninstall.moleName(for: byID, in: apps) == "foo-cask")
        #expect(MoleUninstall.moleName(for: unknown, in: apps) == "Bar")
    }
}
