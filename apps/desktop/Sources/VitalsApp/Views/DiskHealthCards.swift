import SwiftUI
import VitalsCore

func diskWearTint(_ level: DiskHealthSnapshot.WearLevel) -> Color {
    switch level {
    case .normal:   return .green
    case .elevated: return .orange
    case .critical: return .red
    }
}

struct DiskHealthHeroCard: View {
    let disk: DiskHealthSnapshot

    var body: some View {
        SectionCard(title: "Drive health", symbol: "internaldrive.fill") {
            VStack(alignment: .leading, spacing: 12) {
                HeroReadout(value: "\(disk.percentUsed)%", caption: "used") {
                    VStack(alignment: .trailing, spacing: 2) {
                        conditionBadge
                        if let identity = identityLine {
                            Text(identity).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                Gauge(value: min(Double(disk.percentUsed) / 100, 1)) { EmptyView() }
                    .gaugeStyle(.accessoryLinearCapacity)
                    .tint(diskWearTint(disk.wearLevel))
                Text("of the drive's rated write endurance — the drive's own estimate")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private var identityLine: String? {
        let parts = [disk.model, disk.capacityBytes.map { formatBytes(UInt64($0)) }].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private var conditionBadge: some View {
        let ok = disk.criticalWarning == 0
        return Text(DiskHealthSnapshot.condition(criticalWarning: disk.criticalWarning))
            .font(.caption.weight(.medium))
            .capsuleTag(ok ? .green : .orange)
    }
}

struct DiskEnduranceCard: View {
    let disk: DiskHealthSnapshot

    var body: some View {
        SectionCard(title: "Endurance", symbol: "square.and.arrow.down") {
            VStack(alignment: .leading, spacing: 12) {
                HeroReadout(value: formatBytes(UInt64(disk.bytesWritten)), caption: "written, lifetime")
                Divider()
                MetricRowGrid(rows: [
                    MetricRow(symbol: "square.and.arrow.up", label: "Data read", value: formatBytes(UInt64(disk.bytesRead))),
                    MetricRow(symbol: "shield.lefthalf.filled", label: "Spare blocks", value: "\(disk.availableSpare)%"),
                    MetricRow(symbol: "scissors", label: "TRIM", value: disk.trimText),
                ])
            }
        }
    }
}

struct DiskLifetimeCard: View {
    @Environment(AppSettings.self) private var settings
    let disk: DiskHealthSnapshot

    var body: some View {
        SectionCard(title: "Lifetime", symbol: "clock.arrow.circlepath") {
            MetricRowGrid(rows: rows)
        }
    }

    private var rows: [MetricRow] {
        var rows: [MetricRow] = [
            MetricRow(symbol: "power", label: "Powered on", value: disk.poweredOnText),
            MetricRow(symbol: "arrow.triangle.2.circlepath", label: "Power cycles", value: "\(disk.powerCycles)"),
            MetricRow(symbol: "bolt.slash", label: "Unsafe shutdowns", value: "\(disk.unsafeShutdowns)"),
        ]
        if let temp = disk.temperature {
            rows.append(MetricRow(symbol: "thermometer.medium", label: "Temperature", value: settings.formatWithUnit(temp)))
        }

        if disk.mediaErrors > 0 {
            rows.append(MetricRow(symbol: "exclamationmark.triangle", label: "Media errors", value: "\(disk.mediaErrors)"))
        }
        return rows
    }
}

func diskSymbol(for disk: DiskHealthSnapshot?) -> String {
    (disk?.criticalWarning ?? 0) == 0 ? "internaldrive.fill" : "internaldrive.badge.exclamationmark"
}
