import SwiftUI
import VitalsCore

struct SensorsView: View {
    var body: some View {
        MetricScroll {
            TemperaturesCard()
            FanCard()
        }
    }
}

private struct TemperaturesCard: View {
    @Environment(VitalsModel.self) private var model
    @Environment(AppSettings.self) private var settings

    var body: some View {
        SectionCard(title: "Temperatures", symbol: "thermometer.medium") {
            if model.hasLoaded && model.cpuSensors.isEmpty && model.gpuTemp == nil
                && model.ssdTemp == nil && model.batteryTemp == nil {
                CardPlaceholder("Temperature sensors are unavailable on this Mac.")
            } else {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(alignment: .top, spacing: 24) {
                        statColumn("Average", model.averageCPUTemp.map { settings.format($0) } ?? "—")
                        statColumn("Hottest", model.hottestCPUSensor.map { settings.format($0.celsius) } ?? "—",
                                   note: model.hottestCPUSensor?.label)
                        statColumn("Thermal", model.thermalState.label)
                        Spacer(minLength: 0)
                    }
                    let others = otherTemps
                    if !others.isEmpty {
                        Divider()
                        MetricRowGrid(rows: others)
                    }
                    if !model.cpuSensors.isEmpty {
                        Divider()
                        CoreTempGrid(sensors: model.cpuSensors)
                    }
                }
            }
        }
    }

    private var otherTemps: [MetricRow] {
        var rows: [MetricRow] = []
        if let gpu = model.gpuTemp {
            rows.append(MetricRow(symbol: "cpu.fill", label: "GPU", value: settings.formatWithUnit(gpu)))
        }
        if let ssd = model.ssdTemp {
            rows.append(MetricRow(symbol: "internaldrive", label: "SSD", value: settings.formatWithUnit(ssd)))
        }
        if let battery = model.batteryTemp {
            rows.append(MetricRow(symbol: "battery.100percent", label: "Battery", value: settings.formatWithUnit(battery)))
        }
        return rows
    }
}
