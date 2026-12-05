import SwiftUI
import VitalsCore

struct Deferred<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @State private var ready = false

    var body: some View {
        ZStack {
            if ready {
                content()
            } else {
                Color.clear
            }
        }
        .task {
            guard !ready else { return }

            try? await Task.sleep(for: .milliseconds(90))
            ready = true
        }
    }
}

private struct AnimationsEnabledKey: EnvironmentKey { static let defaultValue = true }

extension EnvironmentValues {
    var animationsEnabled: Bool {
        get { self[AnimationsEnabledKey.self] }
        set { self[AnimationsEnabledKey.self] = newValue }
    }
}

private struct NumericTransition: ViewModifier {
    @Environment(\.animationsEnabled) private var enabled
    func body(content: Content) -> some View {
        content.contentTransition(enabled ? .numericText() : .identity)
    }
}

extension View {
    func numericTransition() -> some View { modifier(NumericTransition()) }
}

func tempGradientColor(_ celsius: Double) -> Color {
    let t = min(max((celsius - 40) / 50, 0), 1)
    return Color(hue: 0.33 * (1 - t), saturation: 0.85, brightness: 0.88)
}

@MainActor private let byteFormatter: ByteCountFormatter = {
    let formatter = ByteCountFormatter()
    formatter.countStyle = .file
    return formatter
}()

@MainActor func formatBytes(_ bytes: UInt64) -> String {
    byteFormatter.string(fromByteCount: Int64(bytes))
}

func gigabytes(_ bytes: UInt64) -> Double {
    Double(bytes) / 1_073_741_824
}

func gigabytes(_ bytes: Double) -> Double {
    bytes / 1_073_741_824
}

func swapSummary(_ memory: MemorySnapshot) -> String {
    guard memory.swapTotal > 0 else { return "None" }
    return String(format: "%.2f GB of %.1f GB", gigabytes(memory.swapUsed), gigabytes(memory.swapTotal))
}

func pressureColor(_ pressure: MemoryPressure) -> Color {
    switch pressure {
    case .normal: return .green
    case .warning: return .yellow
    case .critical: return .red
    }
}
