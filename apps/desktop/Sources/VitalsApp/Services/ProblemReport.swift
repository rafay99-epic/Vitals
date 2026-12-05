import AppKit
import VitalsMachine

/// "Report a problem" opens a new GitHub issue on the repo's bug form, with the
/// version, channel, macOS and chip filled in. Nothing else leaves the Mac: no
/// logs, no paths. Crashes already reach Sentry on their own.
enum ProblemReport {
    /// The bug form URL. Query keys are the field `id`s in `.github/ISSUE_TEMPLATE/bug_report.yml`.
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
