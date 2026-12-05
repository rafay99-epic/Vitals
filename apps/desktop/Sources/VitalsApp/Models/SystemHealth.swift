import Foundation
import VitalsCore
import SwiftUI

enum SystemHealth {
    enum Level: Int, Comparable {
        case good = 0, elevated, high, critical
        static func < (a: Level, b: Level) -> Bool { a.rawValue < b.rawValue }

        var tint: Color {
            switch self {
            case .good: return .green
            case .elevated: return .yellow
            case .high: return .orange
            case .critical: return .red
            }
        }
    }

    static func thermalLevel(_ state: ProcessInfo.ThermalState) -> Level {
        switch state {
        case .nominal: return .good
        case .fair: return .elevated
        case .serious: return .high
        case .critical: return .critical
        @unknown default: return .good
        }
    }

    static func pressureLevel(_ pressure: MemoryPressure) -> Level {
        switch pressure {
        case .normal: return .good
        case .warning: return .elevated
        case .critical: return .critical
        }
    }

    static func temperatureLevel(celsius: Double) -> Level {
        switch celsius {
        case ..<75: return .good
        case ..<88: return .elevated
        case ..<96: return .high
        default: return .critical
        }
    }

    static func fanLevel(rpm: Double, maxRPM: Double) -> Level {
        guard maxRPM > 0 else { return .good }
        return rpm >= maxRPM * 0.95 ? .elevated : .good
    }

    static func isThrottling(_ state: ProcessInfo.ThermalState) -> Bool {
        state == .serious || state == .critical
    }

    static func headline(level: Level, throttling: Bool) -> String {
        if throttling {
            return level == .critical ? "Throttling under heavy load" : "Throttling to cool down"
        }
        switch level {
        case .good: return "Running smoothly"
        case .elevated: return "Under load"
        case .high: return "Working hard"
        case .critical: return "Under pressure"
        }
    }
}
