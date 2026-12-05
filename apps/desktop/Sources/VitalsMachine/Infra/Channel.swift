import Foundation

package enum Channel: String {
    case stable
    case nightly
    case dev

    package static let current: Channel = {
        let raw = Bundle.main.infoDictionary?["VitalsChannel"] as? String
        return raw.flatMap(Channel.init(rawValue:)) ?? .stable
    }()

    package var displayName: String {
        switch self {
        case .stable:  return "Vitals"
        case .nightly: return "Vitals Nightly"
        case .dev:     return "Vitals Dev"
        }
    }

    package var badge: String? {
        switch self {
        case .stable:  return nil
        case .nightly: return "NIGHTLY"
        case .dev:     return "DEV"
        }
    }

    package var assetName: String? {
        switch self {
        case .stable:  return "Vitals.dmg"
        case .nightly: return "Vitals-Nightly.dmg"
        case .dev:     return nil
        }
    }

    package var dataDirSuffix: String {
        switch self {
        case .stable:  return ".vitals"
        case .nightly: return ".vitals-nightly"
        case .dev:     return ".vitals-dev"
        }
    }

    package var isPrerelease: Bool { self == .nightly }

    package var updatesEnabled: Bool { self != .dev }

    package static var buildInfo: String? {
        Bundle.main.infoDictionary?["VitalsBuildInfo"] as? String
    }
}
