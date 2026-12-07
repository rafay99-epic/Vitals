import SwiftUI
import WidgetKit
import VitalsSnapshot

@main
struct VitalsWidgets: WidgetBundle {
    var body: some Widget {
        CombinedWidget()
        CPUTemperatureWidget()
        CPUUsageWidget()
        GPUWidget()
        MemoryWidget()
        BatteryWidget()
        FanWidget()
        NetworkWidget()
        DiskWidget()
        StorageWidget()
    }
}

protocol VitalsWidget: Widget {
    static var kind: WidgetKindID { get }
}

extension VitalsWidget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: Self.kind.rawValue, provider: SnapshotProvider()) { entry in
            WidgetRoot(kind: Self.kind, state: entry.state)
        }
        .configurationDisplayName(Self.kind.title)
        .description(Self.kind.summary)
        .supportedFamilies(Self.kind == .combined ? [.systemMedium, .systemLarge] : [.systemSmall, .systemMedium])
    }
}

struct CombinedWidget: VitalsWidget { static let kind = WidgetKindID.combined }
struct CPUTemperatureWidget: VitalsWidget { static let kind = WidgetKindID.cpu }
struct CPUUsageWidget: VitalsWidget { static let kind = WidgetKindID.cpuUsage }
struct GPUWidget: VitalsWidget { static let kind = WidgetKindID.gpu }
struct MemoryWidget: VitalsWidget { static let kind = WidgetKindID.memory }
struct BatteryWidget: VitalsWidget { static let kind = WidgetKindID.battery }
struct FanWidget: VitalsWidget { static let kind = WidgetKindID.fan }
struct NetworkWidget: VitalsWidget { static let kind = WidgetKindID.network }
struct DiskWidget: VitalsWidget { static let kind = WidgetKindID.disk }
struct StorageWidget: VitalsWidget { static let kind = WidgetKindID.storage }

struct WidgetRoot: View {
    let kind: WidgetKindID
    let state: WidgetState

    var body: some View {
        switch state {
        case .live(let snapshot): card(snapshot)
        case .stale: notice("Vitals isn't running", "Open Vitals to see live readings.")
        case .waiting: notice("Waiting for Vitals", "Open Vitals to see readings.")
        }
    }

    @ViewBuilder
    private func card(_ s: WidgetSnapshot) -> some View {
        switch kind {
        case .cpu: CPUCard(s: s)
        case .cpuUsage: CPUUsageCard(s: s)
        case .gpu: GPUCard(s: s)
        case .memory: MemoryCard(s: s)
        case .battery: BatteryCard(s: s)
        case .fan: FanCard(s: s)
        case .network: NetworkCard(s: s)
        case .disk: DiskCard(s: s)
        case .storage: StorageCard(s: s)
        case .combined: CombinedCard(s: s)
        }
    }

    private func notice(_ title: String, _ detail: String) -> some View {
        WidgetCard(title: kind.shortTitle, symbol: kind.symbol, tint: .secondary) {
            Text(title)
                .font(.system(size: 15, weight: .semibold))
            Caption(text: detail)
        }
    }
}

extension WidgetKindID {
    var title: String {
        switch self {
        case .cpu: "CPU Temperature"
        case .cpuUsage: "CPU Usage"
        case .gpu: "GPU"
        case .memory: "Memory"
        case .battery: "Battery"
        case .fan: "Fan"
        case .network: "Network"
        case .disk: "Disk I/O"
        case .storage: "Storage"
        case .combined: "Vitals"
        }
    }

    var shortTitle: String {
        switch self {
        case .cpu: "CPU"
        case .disk: "Disk"
        default: title
        }
    }

    var symbol: String {
        switch self {
        case .cpu: "cpu"
        case .cpuUsage, .combined: "gauge.with.dots.needle.50percent"
        case .gpu: "cpu.fill"
        case .memory: "memorychip"
        case .battery: "battery.100percent"
        case .fan: "fan"
        case .network: "network"
        case .disk, .storage: "internaldrive"
        }
    }

    var summary: String {
        switch self {
        case .cpu: "Average CPU temperature."
        case .cpuUsage: "CPU load and thermal state."
        case .gpu: "GPU load and memory."
        case .memory: "Memory in use and pressure."
        case .battery: "Charge and time remaining."
        case .fan: "Fan speed."
        case .network: "Download and upload rates."
        case .disk: "Disk read and write rates."
        case .storage: "Startup disk space."
        case .combined: "CPU, memory, fan, GPU, network and disk at a glance."
        }
    }
}
