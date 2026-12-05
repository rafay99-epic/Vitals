import Foundation
import VitalsContracts
import VitalsMachine

package typealias PowerControl = VitalsMachine.PowerControl
package typealias AudioWatch = VitalsMachine.AudioWatch
package typealias ProcessFailure = ProcessControl.Failure
package typealias ClassifiedProcesses = ProcessGroups.Classified

@MainActor
package enum MacCommands {
    package static let protectedApp = "App is protected"

    package static func perform(_ command: RemoteCommand) async -> String? {
        switch command {
        case .displayOff: return SystemPower.displaySleep()
        case .lock: return SystemPower.lock()
        case .sleep: return SystemPower.send(.sleep)
        case .restart: return SystemPower.send(.restart)
        case .shutDown: return SystemPower.send(.shutDown)
        case .logOut: return SystemPower.send(.logOut)
        case let .quitApp(app): return ProcessGroups.isProtectedNow(app.pid) ? protectedApp : RunningApps.quit(app)
        case let .hideApp(app): return RunningApps.hide(app)
        case let .forceQuitApp(app): return ProcessGroups.isProtectedNow(app.pid) ? protectedApp : RunningApps.forceQuit(app)
        case let .launchApp(bundleId): return await RunningApps.launch(bundleId: bundleId)
        case let .stopEmulator(kind, id): return await Task.detached { Emulators.stop(kind: kind, id: id) }.value
        case let .setVolume(level): return SystemControl.setVolume(level)
        case let .setMuted(muted): return SystemControl.setMuted(muted)
        case let .clipboardSet(text): return SystemControl.setClipboard(text)
        case let .openURL(url): return SystemControl.open(url)
        case .keepAwake, .allowSleep, .processes, .calmDown, .undoCalm, .locate:
            return "Handled by the remote model"
        }
    }

    package static func apps() async -> WireApps {
        let running = RunningApps.list()
        let emulators = await Task.detached(priority: .utility) { Emulators.list() }.value
        return WireApps(running: running, emulators: emulators)
    }

    package static func clipboard() -> String? { SystemControl.clipboard() }

    package static func setClipboard(_ text: String) -> String? { SystemControl.setClipboard(text) }

    package static func locate() { SystemControl.locate() }

    package static func apply(_ action: ProcessAction, classified: ClassifiedProcesses) -> ProcessFailure? {
        ProcessControl.apply(action) { pid in
            classified.groupByPid[pid].map { $0 == .protected } ?? ProcessGroups.isProtectedNow(pid)
        }
    }

    package static var hasBattery: Bool { Battery.isPresent }

    package static var hasFans: Bool { (SMC()?.fanCount ?? 0) > 0 }
}
