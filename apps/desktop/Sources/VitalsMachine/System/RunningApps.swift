import Foundation
import AppKit
import VitalsContracts

@MainActor
package enum RunningApps {
    package static func bundleIDs() -> Set<String> {
        Set(NSWorkspace.shared.runningApplications.compactMap(\.bundleIdentifier))
    }

    package static func list() -> [WireRunningApp] {
        NSWorkspace.shared.runningApplications
            .filter { $0.activationPolicy == .regular && $0.processIdentifier > 0 && $0.processIdentifier != getpid() }
            .map {
                WireRunningApp(
                    pid: $0.processIdentifier,
                    bundleId: $0.bundleIdentifier,
                    name: $0.localizedName ?? $0.bundleIdentifier ?? "App",
                    active: $0.isActive,
                    hidden: $0.isHidden
                )
            }
            .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    package static let protectedApp = "App is protected"

    package static func quit(_ app: AppRef, refusing isProtected: (pid_t) -> Bool) -> String? {
        act(app, refusing: isProtected) { $0.terminate() }
    }

    package static func hide(_ app: AppRef) -> String? { act(app, refusing: { _ in false }, { $0.hide() }) }

    package static func forceQuit(_ app: AppRef, refusing isProtected: (pid_t) -> Bool) -> String? {
        act(app, refusing: isProtected) { $0.forceTerminate() }
    }

    package static func launch(bundleId: String) async -> String? {
        guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleId) else { return "App not installed" }
        do {
            _ = try await NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration())
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    private static func act(_ ref: AppRef, refusing isProtected: (pid_t) -> Bool, _ body: (NSRunningApplication) -> Bool) -> String? {
        guard let app = NSRunningApplication(processIdentifier: ref.pid),
              app.activationPolicy == .regular,
              ref.bundleId == nil || app.bundleIdentifier == ref.bundleId,
              app.processIdentifier != getpid()
        else { return "App is no longer running" }
        if isProtected(app.processIdentifier) { return protectedApp }
        return body(app) ? nil : "The app declined"
    }
}
