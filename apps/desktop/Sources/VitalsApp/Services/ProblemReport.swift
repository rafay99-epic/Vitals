import AppKit
import VitalsCore

enum ProblemReport {
    static var issueURL: URL {
        var components = URLComponents(string: "https://github.com/\(Updater.repository)/issues/new")!
        components.queryItems = [
            URLQueryItem(name: "template", value: "bug_report.yml"),
            URLQueryItem(name: "app", value: "Mac"),
            URLQueryItem(name: "version", value: AppInfo.version),
            URLQueryItem(name: "channel", value: Channel.current.rawValue.capitalized),
            URLQueryItem(name: "os", value: HardwareInfo.osVersion),
            URLQueryItem(name: "device", value: HardwareInfo.chipName),
        ]
        return components.url!
    }

    @MainActor
    static func open() {
        Log.notice(.app, "opening the GitHub bug form")
        NSWorkspace.shared.open(issueURL)
    }
}
