import SwiftUI
import VitalsCore
import AppKit

struct VitalsApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    private let settings: AppSettings
    private let model: VitalsModel
    private let updater: Updater
    private let navigator: Navigator
    private let remote: RemoteModel
    private let menuBar: MenuBarController

    init() {
        DataHome.prepare()

        CrashReporter.install()
        ErrorReporting.startIfEnabled()
        let settings = AppSettings()
        let model = VitalsModel(settings: settings)
        let updater = Updater()
        let navigator = Navigator()
        model.start()
        updater.startAutomaticChecks(settings: settings)
        settings.applyActivationPolicy()
        settings.applyTheme()
        self.settings = settings
        self.model = model
        self.updater = updater
        self.navigator = navigator
        let remote = RemoteModel(vitals: model, settings: settings)
        self.remote = remote
        menuBar = MenuBarController(model: model, settings: settings, navigator: navigator, share: remote.share)
        remote.share.openSharing = {
            navigator.section = .remote
            navigator.remoteTab = .sharing
            MainWindow.open()
        }
        AppDelegate.openFiles = { urls in remote.share.offer(urls, from: .dock) }
        AppDelegate.services = ShareServices(share: remote.share)
        Log.notice(.app, "Vitals \(Updater.currentVersion) launched (\(Channel.current.rawValue))")
        Task.detached(priority: .utility) {
            CrashReporter.reportPreviousRunIfNeeded()
        }
    }

    var body: some Scene {
        Window("Vitals", id: "main") {
            ContentView()
                .environment(model)
                .environment(settings)
                .environment(updater)
                .environment(navigator)
                .environment(remote)
                .environment(remote.share)
                .environment(remote.phonePages)
        }
        .defaultSize(width: 1100, height: 760)

        .windowStyle(.hiddenTitleBar)
        .commands {
            SettingsCommands(navigator: navigator)
            CommandGroup(replacing: .help) {}
        }
    }
}

struct SettingsCommands: Commands {
    let navigator: Navigator
    @Environment(\.openWindow) private var openWindow

    var body: some Commands {
        MainWindow.keep(openWindow)
        CommandGroup(replacing: .appSettings) {
            Button("Settings…") {
                navigator.section = .settings
                openWindow(id: "main")
                NSApp.activate(ignoringOtherApps: true)
            }
            .keyboardShortcut(",", modifiers: .command)
        }
    }
}

@MainActor
enum MainWindow {
    private static var action: OpenWindowAction?

    static func keep(_ action: OpenWindowAction) -> EmptyCommands {
        self.action = action
        return EmptyCommands()
    }

    static func open() {
        action?(id: "main")
        NSApp.activate(ignoringOtherApps: true)
    }
}
