import SwiftUI
import VitalsSnapshot

// The widget links only VitalsSnapshot, so these mirror the app's helpers of
// the same names (Views/Components.swift, SystemCards.swift `BatteryContent`,
// VitalsMachine `NetworkFormat.rate`). Change both together.

/// Green at ≤40 °C sliding to red at ≥90 °C. Input is always °C.
func tempGradientColor(_ celsius: Double) -> Color {
    Color(hue: 0.33 * (1 - tempSeverity(celsius)), saturation: 0.85, brightness: 0.88)
}

/// 0 at ≤40 °C, 1 at ≥90 °C.
func tempSeverity(_ celsius: Double) -> Double {
    min(max((celsius - 40) / 50, 0), 1)
}

func pressureColor(_ pressure: WidgetSnapshot.Pressure) -> Color {
    switch pressure {
    case .normal: .green
    case .warning: .yellow
    case .critical: .red
    }
}

func thermalTint(_ thermal: WidgetSnapshot.Thermal) -> Color {
    switch thermal {
    case .nominal: .green
    case .fair: .yellow
    case .serious: .orange
    case .critical: .red
    }
}

func gigabytes(_ bytes: UInt64) -> Double { Double(bytes) / 1_073_741_824 }

func formatBytes(_ bytes: Int64) -> String {
    ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file)
}

func percent(_ value: Double) -> String { String(format: "%.0f%%", value) }

/// "0 B/s", "540 KB/s", "1.2 MB/s". Base 1000, C locale.
func rate(_ bytesPerSec: Double) -> String {
    let value = (bytesPerSec.isFinite && bytesPerSec > 0) ? bytesPerSec : 0
    func oneDecimal(_ v: Double) -> String { String(format: "%.1f", v) }
    if value < 1000 { return "\(Int(value.rounded())) B/s" }
    let kb = value / 1000
    if kb < 1000 { return kb >= 100 ? "\(Int(kb.rounded())) KB/s" : "\(oneDecimal(kb)) KB/s" }
    let mb = kb / 1000
    if mb < 1000 { return "\(oneDecimal(mb)) MB/s" }
    return "\(oneDecimal(mb / 1000)) GB/s"
}

enum BatteryContent {
    static func symbol(for battery: WidgetSnapshot.Battery?) -> String {
        guard let battery else { return "battery.100percent" }
        if battery.isCharging { return "battery.100percent.bolt" }
        switch battery.percent {
        case ..<13: return "battery.0percent"
        case ..<38: return "battery.25percent"
        case ..<63: return "battery.50percent"
        case ..<88: return "battery.75percent"
        default: return "battery.100percent"
        }
    }

    static func stateLine(for battery: WidgetSnapshot.Battery) -> String {
        if battery.isCharging { return "Charging" }
        if battery.externalPower { return battery.fullyCharged ? "Fully charged, on power adapter" : "On power adapter" }
        return "On battery"
    }

    static func chargeTint(for battery: WidgetSnapshot.Battery) -> Color {
        if battery.isCharging { return .green }
        switch battery.percent {
        case ..<20: return .red
        case ..<50: return .orange
        default: return .green
        }
    }

    static func timeText(_ minutes: Int) -> String {
        minutes < 60 ? "\(minutes) min" : "\(minutes / 60) h \(minutes % 60) min"
    }
}
