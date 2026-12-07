import Testing
import AppKit
import Foundation
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

@MainActor
struct UninstallerTests {
    @Test func runRefusesAProtectedApp() async {
        let app = InstalledApp(id: URL(fileURLWithPath: "/Applications/Vitals.app"), name: "Vitals", bundleID: "com.syntaxlabtechnology.vitals",
                               protectedReason: "Vitals itself", requiresAdmin: false)
        var reports = 0
        let outcome = await Uninstaller.run(StagedUninstall(apps: [app], leftovers: [:])) { _ in reports += 1 }
        #expect(outcome.errorMessage != nil)
        #expect(outcome.trashed.isEmpty)
        #expect(reports == 0)
    }
}

@MainActor
struct MacCommandsTests {
    @Test func quitRefusesAProtectedApp() async throws {
        let finder = try #require(NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first)
        let ref = AppRef(pid: finder.processIdentifier, bundleId: "com.apple.finder")
        #expect(await MacCommands.perform(.quitApp(ref)) == RunningApps.protectedApp)
        #expect(RunningApps.forceQuit(ref, refusing: { _ in true }) == RunningApps.protectedApp)
    }

    @Test func aGoneAppIsNoLongerRunning() async {
        let gone = AppRef(pid: 99_999)
        #expect(await MacCommands.perform(.quitApp(gone)) == "App is no longer running")
        #expect(await MacCommands.perform(.forceQuitApp(gone)) == "App is no longer running")
    }
}

struct DevCleanupTests {
    @Test func scanReportsProjectsThenSizes() async throws {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent("vitals-dev-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: home) }
        let project = home.appendingPathComponent("Code/site")
        try FileManager.default.createDirectory(at: project.appendingPathComponent("node_modules/left-pad"), withIntermediateDirectories: true)
        try Data("{}".utf8).write(to: project.appendingPathComponent("package.json"))
        try Data(repeating: 7, count: 4096).write(to: project.appendingPathComponent("node_modules/left-pad/index.js"))

        var found: [DevProject] = []
        var measured: [DevProject] = []
        for await event in DevCleanup.scan(home: home) {
            switch event {
            case let .found(projects, _): found = projects
            case let .measured(projects): measured = projects
            }
        }
        #expect(found.map(\.name) == ["site"])
        #expect(found.first?.artifacts.map(\.kindName) == ["node_modules"])
        #expect((measured.first?.totalBytes ?? 0) >= 4096)
    }
}
