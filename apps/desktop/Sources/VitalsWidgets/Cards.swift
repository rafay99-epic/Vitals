import SwiftUI
import WidgetKit
import VitalsSnapshot

// The old floating desktop widgets' cards (removed in #151), ported as-is to
// read a `WidgetSnapshot`. "—" marks a missing reading, never a made-up one.

/// Average CPU die temperature, tinted by the dashboard's gradient.
struct CPUCard: View {
    let s: WidgetSnapshot

    var body: some View {
        let temp = s.cpu.temperature
        let tint = temp.map(tempGradientColor) ?? .secondary
        WidgetCard(title: "CPU", symbol: "cpu", tint: tint, intensity: temp.map(tempSeverity) ?? 0, takenAt: s.takenAt) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                HeroValue(text: temp.map(s.temperatureUnit.format) ?? "—")
                    .foregroundStyle(tint)
                Spacer(minLength: 0)
                Caption(text: "\(s.cpu.coreCount) cores")
            }
            WidgetSparkline(values: s.cpu.temperatureHistory, tint: tint)
        }
    }
}

/// Overall CPU utilization and the thermal state.
struct CPUUsageCard: View {
    let s: WidgetSnapshot

    var body: some View {
        WidgetCard(title: "CPU Usage", symbol: "gauge.with.dots.needle.50percent", tint: .blue,
                   intensity: (s.cpu.usage ?? 0) / 100, takenAt: s.takenAt) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                HeroValue(text: s.cpu.usage.map(percent) ?? "—")
                Spacer(minLength: 0)
                Text(s.cpu.thermal.label)
                    .font(.system(size: 10.5))
                    .foregroundStyle(thermalTint(s.cpu.thermal))
            }
            WidgetSparkline(values: s.cpu.usageHistory, tint: .blue)
        }
    }
}

/// GPU utilization, with GPU memory in use beside it.
struct GPUCard: View {
    let s: WidgetSnapshot

    var body: some View {
        WidgetCard(title: "GPU", symbol: "cpu.fill", tint: .purple,
                   intensity: (s.gpu?.utilization ?? 0) / 100, takenAt: s.takenAt) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                HeroValue(text: s.gpu?.utilization.map(percent) ?? "—")
                Spacer(minLength: 0)
                if let used = s.gpu?.memoryUsed {
                    Text(String(format: "%.1f GB", gigabytes(used)))
                        .font(.system(size: 10.5))
                        .foregroundStyle(.secondary)
                }
            }
            WidgetSparkline(values: s.gpu?.utilizationHistory ?? [], tint: .purple)
        }
    }
}

/// Memory used, tinted by macOS memory pressure.
struct MemoryCard: View {
    let s: WidgetSnapshot

    var body: some View {
        let memory = s.memory
        let tint = memory.map { pressureColor($0.pressure) } ?? .indigo
        WidgetCard(title: "Memory", symbol: "memorychip", tint: tint, intensity: memory?.usedFraction ?? 0, takenAt: s.takenAt) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                HeroValue(text: memory.map { String(format: "%.1f GB", gigabytes($0.used)) } ?? "—", size: 27)
                Spacer(minLength: 0)
                if let memory {
                    Text("\(Int((memory.usedFraction * 100).rounded()))%")
                        .font(.system(size: 10.5))
                        .foregroundStyle(tint)
                }
            }
            WidgetSparkline(values: memory?.usedHistory ?? [], tint: tint)
        }
    }
}

/// Charge, time remaining, a capacity bar and the charge state. Says so on a
/// Mac with no battery.
struct BatteryCard: View {
    let s: WidgetSnapshot

    var body: some View {
        let battery = s.battery
        let tint = battery.map(BatteryContent.chargeTint(for:)) ?? .green
        WidgetCard(title: "Battery", symbol: BatteryContent.symbol(for: battery), tint: tint,
                   intensity: intensity(battery), takenAt: s.takenAt) {
            if let battery {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    HeroValue(text: "\(Int(battery.percent))%", size: 24)
                    Spacer(minLength: 0)
                    if let minutes = battery.minutesRemaining {
                        Text(BatteryContent.timeText(minutes))
                            .font(.system(size: 10.5))
                            .monospacedDigit()
                            .foregroundStyle(tint)
                    }
                }
                CapacityBar(fraction: battery.percent / 100, tint: tint)
                Caption(text: BatteryContent.stateLine(for: battery))
            } else {
                HeroValue(text: "—", size: 24)
                Caption(text: "No battery")
            }
        }
    }

    /// A draining battery warms the rim as it empties; on power there's nothing to flag.
    private func intensity(_ battery: WidgetSnapshot.Battery?) -> Double {
        guard let battery, !battery.externalPower else { return 0 }
        return 1 - battery.percent / 100
    }
}

/// Fan speed, honest about a stopped or absent fan.
struct FanCard: View {
    let s: WidgetSnapshot

    var body: some View {
        let fan = s.fans?.fans.first
        WidgetCard(title: "Fan", symbol: "fan", tint: .cyan, intensity: spinFraction ?? 0, takenAt: s.takenAt) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                HeroValue(text: value)
                if fan != nil {
                    Text("rpm")
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
            Caption(text: subtitle)
        }
    }

    /// Real RPM as a fraction of the rated maximum. nil without a live fan.
    private var spinFraction: Double? {
        guard let fan = s.fans?.fans.first, fan.maxRPM > 0 else { return nil }
        return min(max(fan.rpm / fan.maxRPM, 0), 1)
    }

    private var value: String {
        guard let fans = s.fans else { return "—" }
        guard let fan = fans.fans.first else { return "Fanless" }
        return "\(Int(fan.rpm))"
    }

    private var subtitle: String {
        guard let fans = s.fans else { return "No fan sensor" }
        guard let fan = fans.fans.first else { return "No fan on this Mac" }
        return fans.fans.count > 1 ? "\(fans.fans.count) fans" : "max \(Int(fan.maxRPM)) rpm"
    }
}

/// Download / upload rates with the download trend.
struct NetworkCard: View {
    let s: WidgetSnapshot

    var body: some View {
        WidgetCard(title: "Network", symbol: "network", tint: .mint, takenAt: s.takenAt) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                RateRow(symbol: "arrow.down", value: s.network?.downPerSec, tint: .mint)
                RateRow(symbol: "arrow.up", value: s.network?.upPerSec, tint: .orange)
                Spacer(minLength: 0)
            }
            WidgetSparkline(values: s.network?.downHistory ?? [], tint: .mint)
            if let name = s.network?.interface {
                Caption(text: name)
            }
        }
    }
}

/// Disk read / write rates with the read trend.
struct DiskCard: View {
    let s: WidgetSnapshot

    var body: some View {
        WidgetCard(title: "Disk I/O", symbol: "internaldrive", tint: .yellow, takenAt: s.takenAt) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                RateRow(symbol: "arrow.down", value: s.disk?.readPerSec, tint: .yellow)
                RateRow(symbol: "arrow.up", value: s.disk?.writePerSec, tint: .orange)
                Spacer(minLength: 0)
            }
            WidgetSparkline(values: s.disk?.readHistory ?? [], tint: .yellow)
        }
    }
}

/// Boot volume capacity.
struct StorageCard: View {
    let s: WidgetSnapshot

    var body: some View {
        let storage = s.storage
        WidgetCard(title: "Storage", symbol: "internaldrive", tint: .teal, intensity: storage?.usedFraction ?? 0, takenAt: s.takenAt) {
            if let storage {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    HeroValue(text: formatBytes(storage.used), size: 24)
                    Text("used")
                        .font(.system(size: 13))
                        .foregroundStyle(.secondary)
                    Spacer(minLength: 0)
                }
                CapacityBar(fraction: storage.usedFraction, tint: .teal)
                Caption(text: "\(formatBytes(storage.free)) free of \(formatBytes(storage.total))")
            } else {
                HeroValue(text: "—", size: 24)
                Caption(text: "Disk unavailable")
            }
        }
    }
}

/// CPU temperature and usage, memory, fan, then GPU, network and disk rows
/// when there are readings for them. Medium fits the first three rows.
struct CombinedCard: View {
    let s: WidgetSnapshot
    @Environment(\.widgetFamily) private var family

    private struct Metric {
        let label: String
        let value: String
        let symbol: String
        let tint: Color
    }

    var body: some View {
        let rows = rows
        WidgetCard(title: "Vitals", symbol: "gauge.with.dots.needle.50percent", tint: .green,
                   intensity: overallIntensity, takenAt: s.takenAt) {
            Grid(horizontalSpacing: 14, verticalSpacing: 7) {
                ForEach(rows.indices.prefix(family == .systemLarge ? rows.count : 3), id: \.self) { index in
                    GridRow {
                        metric(rows[index].0)
                        metric(rows[index].1)
                    }
                }
            }
        }
    }

    private var rows: [(Metric, Metric)] {
        let temp = s.cpu.temperature
        let memory = s.memory
        var rows: [(Metric, Metric)] = [
            (Metric(label: "CPU", value: temp.map(s.temperatureUnit.format) ?? "—", symbol: "cpu",
                    tint: temp.map(tempGradientColor) ?? .secondary),
             Metric(label: "Usage", value: s.cpu.usage.map(percent) ?? "—", symbol: "gauge.with.dots.needle.50percent", tint: .blue)),
            (Metric(label: "Memory", value: memory.map { String(format: "%.1f GB", gigabytes($0.used)) } ?? "—",
                    symbol: "memorychip", tint: memory.map { pressureColor($0.pressure) } ?? .indigo),
             Metric(label: "Fan", value: fanValue, symbol: "fan", tint: .cyan)),
        ]
        if let gpu = s.gpu {
            rows.append((Metric(label: "GPU", value: gpu.utilization.map(percent) ?? "—", symbol: "cpu.fill", tint: .purple),
                         Metric(label: "GPU mem", value: gpu.memoryUsed.map { String(format: "%.1f GB", gigabytes($0)) } ?? "—",
                                symbol: "memorychip", tint: .purple)))
        }
        if let network = s.network {
            rows.append((Metric(label: "Down", value: rate(network.downPerSec), symbol: "arrow.down", tint: .mint),
                         Metric(label: "Up", value: rate(network.upPerSec), symbol: "arrow.up", tint: .mint)))
        }
        if let disk = s.disk {
            rows.append((Metric(label: "Read", value: rate(disk.readPerSec), symbol: "internaldrive", tint: .yellow),
                         Metric(label: "Write", value: rate(disk.writePerSec), symbol: "internaldrive.fill", tint: .yellow)))
        }
        return rows
    }

    /// The worst of CPU heat, CPU load and memory use.
    private var overallIntensity: Double {
        max(s.cpu.temperature.map(tempSeverity) ?? 0, max((s.cpu.usage ?? 0) / 100, s.memory?.usedFraction ?? 0))
    }

    private var fanValue: String {
        guard let fans = s.fans else { return "—" }
        guard let fan = fans.fans.first else { return "Fanless" }
        return "\(Int(fan.rpm))"
    }

    private func metric(_ metric: Metric) -> some View {
        HStack(spacing: 7) {
            Image(systemName: metric.symbol)
                .font(.system(size: 10, weight: .medium))
                .symbolRenderingMode(.hierarchical)
                .foregroundStyle(metric.tint)
                .frame(width: 20, height: 20)
                .background(RoundedRectangle(cornerRadius: 5, style: .continuous).fill(metric.tint.opacity(0.16)))
            VStack(alignment: .leading, spacing: 0) {
                Text(metric.label)
                    .font(.system(size: 9.5, weight: .medium))
                    .foregroundStyle(.tertiary)
                Text(metric.value)
                    .font(.system(size: 16, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                    .contentTransition(.numericText())
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
