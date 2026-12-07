import SwiftUI
import VitalsCore

struct DashboardHealthHero: View {
    @Environment(VitalsModel.self) private var model
    let drill: (NavSection) -> Void
    @State private var hovered = false

    var body: some View {
        let level = overallLevel
        let throttling = SystemHealth.isThrottling(model.thermalState)
        Button { drill(.sensors) } label: {
            HStack(spacing: 16) {
                ZStack {
                    Circle().fill(level.tint.opacity(0.16)).frame(width: 60, height: 60)
                    Image(systemName: throttling ? "exclamationmark.triangle.fill" : "checkmark.circle.fill")
                        .font(.system(size: 26, weight: .medium))
                        .symbolRenderingMode(.hierarchical)
                        .foregroundStyle(level.tint)
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text(SystemHealth.headline(level: level, throttling: throttling))
                        .font(.system(size: 20, weight: .semibold))
                    Text(identityLine)
                        .font(.callout)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(hovered ? AnyShapeStyle(.secondary) : AnyShapeStyle(.quaternary))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(18)
            .cardBackground()
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .help("Open Temps & Fans")
    }

    private var overallLevel: SystemHealth.Level {
        var levels: [SystemHealth.Level] = [SystemHealth.thermalLevel(model.thermalState)]
        if let hottest = model.hottestCPUSensor {
            levels.append(SystemHealth.temperatureLevel(celsius: hottest.celsius))
        }
        if let memory = model.memory {
            levels.append(SystemHealth.pressureLevel(memory.pressure))
        }
        if !model.fans.isEmpty {
            levels.append(model.fans.map { SystemHealth.fanLevel(rpm: $0.rpm, maxRPM: $0.maxRPM) }.max() ?? .good)
        }
        return levels.max() ?? .good
    }

    private var identityLine: String {
        var parts = [HardwareInfo.chipName]
        if let memory = model.memory { parts.append(String(format: "%.0f GB", gigabytes(memory.total))) }
        parts.append(HardwareInfo.osVersion)
        parts.append("Up \(HardwareInfo.uptimeText)")
        return parts.joined(separator: " · ")
    }
}

struct DashboardTileGrid: View {
    @Environment(VitalsModel.self) private var model
    @Environment(AppSettings.self) private var settings
    let drill: (NavSection) -> Void

    private let columns = [
        GridItem(.flexible(), spacing: 12),
        GridItem(.flexible(), spacing: 12),
        GridItem(.flexible(), spacing: 12),
    ]

    var body: some View {
        LazyVGrid(columns: columns, spacing: 12) {
            DashboardTile(
                title: "CPU",
                value: model.averageCPUTemp.map { settings.format($0) } ?? "—",
                subtitle: String(format: "%.0f%% load · %d cores", model.cpuUsage, HardwareInfo.coreCount),
                symbol: "cpu",
                tint: model.averageCPUTemp.map(tempGradientColor) ?? .secondary,
                series: recent { $0.averageCPU }
            ) { drill(.cpu) }

            if let gpu = model.gpu {
                DashboardTile(
                    title: "GPU",
                    value: gpu.utilization.map { String(format: "%.0f%%", $0) } ?? "—",
                    subtitle: gpuSubtitle(gpu),
                    symbol: "cpu.fill",
                    tint: .purple,
                    series: recentCompact { $0.gpuUsage }
                ) { drill(.gpu) }
            }

            DashboardTile(
                title: "Memory",
                value: model.memory.map { String(format: "%.1f GB", gigabytes($0.used)) } ?? "—",
                subtitle: memorySubtitle,
                symbol: "memorychip",
                tint: model.memory.map { pressureColor($0.pressure) } ?? .indigo,
                series: recent { $0.memoryUsed }
            ) { drill(.memory) }

            if let battery = model.battery {
                DashboardTile(
                    title: "Battery",
                    value: "\(Int(battery.percent))%",
                    subtitle: batterySubtitle(battery),
                    symbol: BatteryContent.symbol(for: battery),
                    tint: BatteryContent.chargeTint(for: battery),
                    series: recentCompact { $0.batteryPercent }
                ) { drill(.battery) }
            }

            if let network = model.network {
                DashboardTile(
                    title: "Network",
                    value: "↓ " + NetworkFormat.rate(network.totalInPerSec),
                    subtitle: networkSubtitle(network),
                    symbol: "network",
                    tint: .mint,
                    series: recentCompact { $0.netInPerSec }
                ) { drill(.network) }
            }

            if let diskIO = model.diskIO {
                DashboardTile(
                    title: "Disk",
                    value: "R " + NetworkFormat.rate(diskIO.readPerSec),
                    subtitle: "W " + NetworkFormat.rate(diskIO.writePerSec),
                    symbol: "internaldrive",
                    tint: .yellow,
                    series: recentCompact { $0.diskReadPerSec }
                ) { drill(.history) }
            }

            if let disk = model.diskHealth {
                DashboardTile(
                    title: "Drive",
                    value: "\(disk.percentUsed)%",
                    subtitle: "of write endurance · \(DiskHealthSnapshot.condition(criticalWarning: disk.criticalWarning))",
                    symbol: diskSymbol(for: disk),
                    tint: diskWearTint(disk.wearLevel)
                ) { drill(.diskHealth) }
            }

            DashboardTile(
                title: "Thermal",
                value: model.thermalState.label,
                subtitle: "Reported by macOS",
                symbol: "thermometer.medium",
                tint: model.thermalState.tint
            ) { drill(.sensors) }
        }
    }

    private func recent(_ key: (VitalsModel.Sample) -> Double) -> [Double] {
        model.chartHistory.suffix(60).map(key)
    }
    private func recentCompact(_ key: (VitalsModel.Sample) -> Double?) -> [Double] {
        model.chartHistory.suffix(60).compactMap(key)
    }

    private func gpuSubtitle(_ gpu: GPUSnapshot) -> String {
        if let used = gpu.memoryUsed { return String(format: "%.1f GB memory", gigabytes(used)) }
        return gpu.name ?? "GPU"
    }

    private var memorySubtitle: String {
        guard let memory = model.memory else { return "—" }
        return String(format: "of %.0f GB · %@", gigabytes(memory.total), memory.pressure.label)
    }

    private func networkSubtitle(_ network: NetworkSnapshot) -> String {
        let up = "↑ " + NetworkFormat.rate(network.totalOutPerSec)
        let link = network.links.first { $0.name == network.primaryInterfaceName }
            ?? network.links.first { $0.isActive }
        guard let link else { return up }
        return "\(up) · \(link.displayName)"
    }

    private func batterySubtitle(_ battery: BatterySnapshot) -> String {
        if battery.externalPower, battery.fullyCharged, !battery.isCharging { return "Fully charged" }
        if !battery.isCharging, !battery.externalPower, let minutes = battery.timeRemainingMinutes {
            return "\(BatteryContent.timeText(minutes)) left"
        }
        return BatteryContent.stateLine(for: battery)
    }
}

struct DashboardTile: View {
    let title: String
    let value: String
    let subtitle: String
    let symbol: String
    let tint: Color
    var series: [Double] = []
    let action: () -> Void
    @State private var hovered = false

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    IconTile(symbol: symbol, tint: tint)
                    Text(title)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(.secondary)
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(hovered ? AnyShapeStyle(tint) : AnyShapeStyle(.quaternary))
                }
                Text(value)
                    .font(.system(size: 30, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                    .numericTransition()
                Text(subtitle)
                    .font(.caption)
                    .foregroundStyle(.tertiary)
                    .lineLimit(1)

                Group {
                    if series.count >= 2 {
                        Sparkline(values: series, tint: tint)
                    } else {
                        Color.clear
                    }
                }
                .frame(height: 26)
                .padding(.top, 2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .cardBackground()
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(tint.opacity(hovered ? 0.5 : 0), lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .help("Open \(title)")
    }
}

struct DashboardProcessesCard: View {
    var body: some View {
        SectionCard(title: "Top processes", symbol: "list.bullet.rectangle") {
            TopProcessesContent()
        }
    }
}
