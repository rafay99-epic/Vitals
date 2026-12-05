import Testing
import Foundation
import AppKit
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

@MainActor
struct SleepWakeTests {
    private func makeModel() -> (VitalsModel, AppSettings) {
        let name = "vitals.test.sleepwake.\(UUID().uuidString)"
        let suite = UserDefaults(suiteName: name)!
        suite.removePersistentDomain(forName: name)
        let settings = AppSettings(defaults: suite)
        return (VitalsModel(settings: settings), settings)
    }

    @Test func sleepTearsDownTheTimerWakeRebuildsIt() {
        let (model, _) = makeModel()
        model.start()
        #expect(model.isSamplingTimerActive)

        NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.willSleepNotification, object: nil)
        #expect(!model.isSamplingTimerActive)

        NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.didWakeNotification, object: nil)
        #expect(model.isSamplingTimerActive)
    }

    @Test func doubleSleepAndDoubleWakeAreNoOps() {
        let (model, _) = makeModel()
        model.start()
        #expect(model.isSamplingTimerActive)

        NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.willSleepNotification, object: nil)
        NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.willSleepNotification, object: nil)
        #expect(!model.isSamplingTimerActive)

        NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.didWakeNotification, object: nil)
        #expect(model.isSamplingTimerActive)

        NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.didWakeNotification, object: nil)
        #expect(model.isSamplingTimerActive)
    }
}

@MainActor
struct SamplerSkipTests {
    @Test func skippedReadsYieldNil() async {
        let snapshot = await SensorSampler().sample(.init())
        #expect(snapshot.gpu == nil)
        #expect(snapshot.power == nil)
        #expect(snapshot.topProcesses.isEmpty)
        #expect(snapshot.network?.wifi == nil)
    }
}
