import SwiftUI
import VitalsCore

enum NavSection: String, CaseIterable, Identifiable {
    case overview
    case cpu, gpu, memory, battery, network, sensors, history
    case device
    case diskHealth, cleanup, applications, remote
    case settings

    var id: String { rawValue }

    var title: String {
        switch self {
        case .overview:     return "Overview"
        case .cpu:          return "CPU"
        case .gpu:          return "GPU"
        case .memory:       return "Memory"
        case .battery:      return "Battery"
        case .network:      return "Network"
        case .sensors:      return "Temps & Fans"
        case .history:      return "History"
        case .device:       return "Device"
        case .diskHealth:   return "Disk Health"
        case .cleanup:      return "Cleanup"
        case .applications: return "Applications"
        case .remote:       return "Remote"
        case .settings:     return "Settings"
        }
    }

    var symbol: String {
        switch self {
        case .overview:     return "gauge.with.dots.needle.50percent"
        case .cpu:          return "cpu"
        case .gpu:          return "cpu.fill"
        case .memory:       return "memorychip"
        case .battery:      return "battery.100percent"
        case .network:      return "network"
        case .sensors:      return "thermometer.medium"
        case .history:      return "chart.xyaxis.line"
        case .device:       return "iphone.gen3"
        case .diskHealth:   return "internaldrive"
        case .cleanup:      return "sparkles"
        case .applications: return "square.grid.2x2"
        case .remote:       return "iphone.radiowaves.left.and.right"
        case .settings:     return "gearshape"
        }
    }
}

@MainActor
@Observable
final class Navigator {
    var section: NavSection = LaunchOverrides.section ?? .overview

    var device: String? = LaunchOverrides.value(for: "--device")
    var remoteTab: RemoteView.Tab = LaunchOverrides.value(for: "--remote-tab").flatMap(RemoteView.Tab.init(rawValue:)) ?? .devices
}

enum LaunchOverrides {
    static var section: NavSection? {
        value(for: "--section").flatMap(NavSection.init(rawValue:))
    }

    static var historyMetric: HistoryView.Metric? {
        value(for: "--history-metric").flatMap(HistoryView.Metric.init(rawValue:))
    }

    static func has(_ flag: String, in args: [String] = ProcessInfo.processInfo.arguments) -> Bool {
        args.contains(flag)
    }

    static func value(for flag: String, in args: [String] = ProcessInfo.processInfo.arguments) -> String? {
        guard let index = args.firstIndex(of: flag), args.indices.contains(index + 1) else { return nil }
        return args[index + 1]
    }
}
