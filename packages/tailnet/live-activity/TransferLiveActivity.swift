import ActivityKit
import SwiftUI
import WidgetKit

@main
struct VitalsActivityBundle: WidgetBundle {
  var body: some Widget {
    TransferLiveActivity()
  }
}

struct TransferLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: TransferAttributes.self) { context in
      LockScreenView(state: context.state, stale: context.isStale)
        .padding(16)
        .activityBackgroundTint(.black)
        .activitySystemActionForegroundColor(.white)
        .environment(\.colorScheme, .dark)
    } dynamicIsland: { context in
      let state = context.state
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 8) {
            BeatTile(size: 28)
            Text(state.status).font(.subheadline).foregroundStyle(state.statusColor).lineLimit(1)
          }
        }
        DynamicIslandExpandedRegion(.trailing) {
          Text("\(state.filesDone) of \(state.files)")
            .font(.subheadline.weight(.semibold)).monospacedDigit()
            .frame(maxHeight: .infinity)
        }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 6) {
            Headline(state: state)
            Bar(fraction: state.fraction, color: state.tint)
            BytesLine(state: state, stale: context.isStale)
          }
          .padding(.top, 4)
        }
      } compactLeading: {
        Ring(fraction: state.fraction, color: state.tint).frame(width: 16, height: 16)
      } compactTrailing: {
        Text("\(state.filesDone)/\(state.files)")
          .font(.caption.weight(.semibold)).monospacedDigit()
          .foregroundStyle(state.tint)
      } minimal: {
        Ring(fraction: state.fraction, color: state.tint).frame(width: 16, height: 16)
      }
      .keylineTint(state.tint)
    }
  }
}

private struct LockScreenView: View {
  let state: TransferAttributes.ContentState
  let stale: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 10) {
        BeatTile(size: 36)
        VStack(alignment: .leading, spacing: 1) {
          Headline(state: state)
          Text(state.status).font(.subheadline).foregroundStyle(state.statusColor).lineLimit(1)
        }
        Spacer(minLength: 8)
        Text("\(state.filesDone) of \(state.files)")
          .font(.subheadline.weight(.semibold)).monospacedDigit()
      }
      Bar(fraction: state.fraction, color: state.tint)
      BytesLine(state: state, stale: stale)
    }
  }
}

private struct Headline: View {
  let state: TransferAttributes.ContentState

  var body: some View {
    if state.state == .done {
      Label(state.files == 1 ? "Sent 1 file" : "Sent \(state.files) files", systemImage: "checkmark.circle.fill")
        .font(.headline).lineLimit(1)
        .symbolRenderingMode(.hierarchical)
        .labelStyle(TintedIcon(color: .vitalsGreen))
    } else {
      Text(state.title).font(.headline).lineLimit(1)
    }
  }
}

private struct TintedIcon: LabelStyle {
  let color: Color

  func makeBody(configuration: Configuration) -> some View {
    HStack(spacing: 5) {
      configuration.icon.foregroundStyle(color)
      configuration.title
    }
  }
}

private struct BytesLine: View {
  let state: TransferAttributes.ContentState
  let stale: Bool

  var body: some View {
    HStack {
      Text(state.bytesText).monospacedDigit()
      Spacer(minLength: 8)
      if stale || state.state == .paused || state.state == .offline {
        Text("as of \(state.updatedAt, style: .time)").monospacedDigit()
      }
    }
    .font(.caption)
    .foregroundStyle(.secondary)
  }
}

private struct Bar: View {
  let fraction: Double
  let color: Color

  var body: some View {
    GeometryReader { geo in
      ZStack(alignment: .leading) {
        Capsule().fill(.white.opacity(0.18))
        Capsule().fill(color).frame(width: geo.size.width * fraction)
      }
    }
    .frame(height: 5)
  }
}

private struct Ring: View {
  let fraction: Double
  let color: Color

  var body: some View {
    ZStack {
      Circle().stroke(color.opacity(0.25), lineWidth: 2.5)
      Circle().trim(from: 0, to: fraction)
        .stroke(color, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
        .rotationEffect(.degrees(-90))
    }
  }
}

private struct BeatTile: View {
  let size: CGFloat

  var body: some View {
    RoundedRectangle(cornerRadius: size * 0.24, style: .continuous)
      .fill(Color(hex: 0x0d1f17))
      .overlay(
        BeatMark()
          .stroke(Color.vitalsGreen, style: StrokeStyle(lineWidth: size / 16, lineCap: .round, lineJoin: .round))
          .frame(width: size * 0.72, height: size * 0.45)
      )
      .frame(width: size, height: size)
  }
}

private struct BeatMark: Shape {
  func path(in rect: CGRect) -> Path {
    let points: [(CGFloat, CGFloat)] = [(2, 18), (12, 18), (16, 26), (24, 4), (28, 18), (46, 18)]
    let sx = rect.width / 48, sy = rect.height / 30
    var path = Path()
    path.addLines(points.map { CGPoint(x: rect.minX + $0.0 * sx, y: rect.minY + $0.1 * sy) })
    return path
  }
}

private extension Color {
  init(hex: UInt32) {
    self.init(red: Double((hex >> 16) & 0xff) / 255, green: Double((hex >> 8) & 0xff) / 255, blue: Double(hex & 0xff) / 255)
  }

  static let vitalsGreen = Color(hex: 0x5cf2a6)
  static let vitalsBlue = Color(hex: 0x74d4ff)
  static let vitalsOrange = Color(hex: 0xffb45c)
  static let vitalsRed = Color(hex: 0xff4d6d)
}

private extension TransferAttributes.ContentState {
  var fraction: Double {
    let ratio = bytes > 0 ? Double(bytesDone) / Double(bytes) : files > 0 ? Double(filesDone) / Double(files) : 0
    return min(max(ratio, 0), 1)
  }

  var tint: Color {
    switch state {
    case .moving: .vitalsBlue
    case .paused, .offline: .vitalsOrange
    case .done: .vitalsGreen
    case .failed: .vitalsRed
    case .cancelled: .secondary
    }
  }

  var status: String {
    switch state {
    case .moving: "In progress"
    case .done: "Done"
    case .paused: "Paused"
    case .offline: "Paused · no connection"
    case .failed: "Stopped"
    case .cancelled: "Cancelled"
    }
  }

  var statusColor: Color {
    state == .failed ? .vitalsRed : .secondary
  }

  var bytesText: String {
    let units: [(Double, String)] = [(1e12, "TB"), (1e9, "GB"), (1e6, "MB"), (1e3, "KB")]
    let total = Double(bytes)
    let (divisor, unit) = units.first { total >= $0.0 } ?? (1, "bytes")
    let digits = divisor > 1 && total / divisor < 10 ? 1 : 0
    let format = FloatingPointFormatStyle<Double>.number.precision(.fractionLength(digits))
    return "\((Double(bytesDone) / divisor).formatted(format)) of \((total / divisor).formatted(format)) \(unit)"
  }
}
