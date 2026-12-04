import Foundation

/// Facts about the running build that every layer may need (logs, crash reports, updater).
package enum AppInfo {
    package static let version = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "0"
}
