import Foundation

package enum AppInfo {
    package static let version = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "0"
}
