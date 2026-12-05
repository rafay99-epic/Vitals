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

    @Test func theNewestRealCleanSessionCounts() throws {
        let json = #"{"sessions": [{"command": "clean", "run_id": "", "started_at": "2026-12-04 10:00:00", "ended_at": "2026-12-04 10:01:00", "items": 5, "size": "1MB", "actions": {"removed": 5, "trashed": 0, "skipped": 0, "failed": 0, "rebuilt": 0, "other": 0}}, {"command": "clean-dry-run", "run_id": "", "started_at": "2026-12-04 12:00:05", "ended_at": "2026-12-04 12:00:30", "items": 0, "size": "0B", "actions": {"removed": 0, "trashed": 0, "skipped": 0, "failed": 0, "rebuilt": 0, "other": 0}}, {"command": "clean", "run_id": "", "started_at": "2026-12-04 12:00:10", "ended_at": "2026-12-04 12:02:00", "items": 640, "size": "3GB", "actions": {"removed": 640, "trashed": 0, "skipped": 2, "failed": 0, "rebuilt": 0, "other": 0}}], "deletions": [], "logs": {"operations": "", "deletions": ""}, "limit": 200}"#
        guard let history = try? MoleParser.history(json) else {
            Issue.record("fixture JSON didn't parse; check the history shape")
            return
        }
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd HH:mm:ss"
        let since = try #require(format.date(from: "2026-12-04 12:00:09"))
        #expect(MoleCleanup.cleanSession(in: history, since: since)?.actions.removed == 640)
        #expect(MoleCleanup.cleanSession(in: history, since: since.addingTimeInterval(3_600)) == nil)
    }

    @Test func keptPersonalDataIsListedNotRemoved() {
        let plan = UninstallPlan(
            apps: [],
            personalDataRemoved: [],
            personalDataKept: [
                PlanPath(path: "/Users/test/Library/Preferences/com.foo.plist", size: nil),
                PlanPath(path: "/Users/test/.vitals/history", size: nil),
            ],
            unmatchedNames: [], warnings: []
        )
        let bundle = URL(fileURLWithPath: "/Applications/Foo.app")
        #expect(MoleUninstall.kept(from: plan, excluding: bundle, bundleID: nil).map(\.path) == ["/Users/test/Library/Preferences/com.foo.plist"])
        // Vitals deletes the app's own preferences itself, so they're never shown as kept.
        #expect(MoleUninstall.kept(from: plan, excluding: bundle, bundleID: "com.foo").isEmpty)
        #expect(MoleUninstall.leftovers(from: plan, excluding: bundle).isEmpty)
    }

    @Test func aSessionWindowIsWidenedBySecond() throws {
        let json = #"{"sessions": [{"command": "clean", "run_id": "", "started_at": "2026-12-04 12:00:10", "ended_at": "2026-12-04 12:02:00", "items": 1, "size": "1MB", "actions": {"removed": 1, "trashed": 0, "skipped": 0, "failed": 0, "rebuilt": 0, "other": 0}}], "deletions": [], "logs": {"operations": "", "deletions": ""}, "limit": 200}"#
        let session = try #require(try MoleParser.history(json).sessions.first)
        let window = try #require(MoleCleanup.window(of: session))
        #expect(window.1.timeIntervalSince(window.0) == 112)
    }

    @Test func aPlanForAnotherAppRefuses() throws {
        func app(_ path: String) -> UninstallPlan.App {
            .init(name: "Foo", size: MoleSize("1MB"), isHomebrewCask: false, appPath: PlanPath(path: path, size: nil),
                  userFiles: [PlanPath(path: path + "-leftover", size: nil)], systemFiles: [], notes: [])
        }
        let plan = UninstallPlan(apps: [app("/Applications/Foo.app"), app("/Users/test/Applications/Foo.app")],
                                 personalDataRemoved: [], personalDataKept: [], unmatchedNames: [], warnings: [])
        let mine = try MoleUninstall.only(URL(fileURLWithPath: "/Users/test/Applications/Foo.app"), in: plan)
        #expect(mine.apps.map(\.appPath.path) == ["/Users/test/Applications/Foo.app"])
        #expect(throws: MoleError.noMatchingApps) { try MoleUninstall.only(URL(fileURLWithPath: "/Applications/Bar.app"), in: plan) }
    }
}
