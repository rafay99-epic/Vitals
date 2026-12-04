import SwiftUI
import WidgetKit
import VitalsSnapshot

/// Shared chrome for every widget, ported from the old floating desktop
/// widgets: a tinted icon-tile header, the reading time, and a rim that warms
/// with the reading's severity (held still: widgets don't animate).
struct WidgetCard<Content: View>: View {
    let title: String
    let symbol: String
    let tint: Color
    /// 0–1 severity of this widget's reading. Always a real reading.
    var intensity: Double = 0
    /// When the reading was taken; nil for the notices, which have none.
    var takenAt: Date?
    @ViewBuilder var content: () -> Content

    private var glow: Double { min(max(intensity, 0), 1) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 7) {
                IconTile(symbol: symbol, tint: tint)
                Text(title)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                Spacer(minLength: 4)
                if let takenAt {
                    Text("as of \(takenAt.formatted(date: .omitted, time: .shortened))")
                        .font(.system(size: 9.5))
                        .foregroundStyle(.tertiary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                }
            }
            content()
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .containerBackground(for: .widget) {
            ZStack {
                Rectangle().fill(.regularMaterial)
                // Inner heat tint that brightens with the reading.
                Rectangle().fill(tint.opacity(0.12 * glow))
                // Resting hairline, then the rim lit in the tint.
                ContainerRelativeShape().strokeBorder(.separator.opacity(0.6), lineWidth: 1)
                ContainerRelativeShape().strokeBorder(tint.opacity(0.75 * glow), lineWidth: 1.2)
            }
        }
    }
}

/// The tinted icon tile in a card header.
struct IconTile: View {
    let symbol: String
    let tint: Color

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 11, weight: .medium))
            .symbolRenderingMode(.hierarchical)
            .foregroundStyle(tint)
            .frame(width: 22, height: 22)
            .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(tint.opacity(0.16)))
    }
}

/// A card's big number: rounded, monospaced digits.
struct HeroValue: View {
    let text: String
    var size: CGFloat = 30

    var body: some View {
        Text(text)
            .font(.system(size: size, weight: .semibold, design: .rounded))
            .monospacedDigit()
            .contentTransition(.numericText())
            .lineLimit(1)
            .minimumScaleFactor(0.6)
    }
}

/// The small tertiary line under or beside a hero.
struct Caption: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 10.5))
            .foregroundStyle(.tertiary)
            .lineLimit(1)
    }
}

/// Line + fill sparkline drawn with `Path`, normalized to its own min/max.
struct WidgetSparkline: View {
    let values: [Double]
    let tint: Color

    var body: some View {
        GeometryReader { geo in
            let points = points(in: geo.size)
            if points.count >= 2 {
                ZStack {
                    fillPath(points, in: geo.size)
                        .fill(LinearGradient(colors: [tint.opacity(0.22), tint.opacity(0.02)],
                                             startPoint: .top, endPoint: .bottom))
                    Path { $0.addLines(points) }
                        .stroke(tint.opacity(0.9), style: StrokeStyle(lineWidth: 1.5, lineJoin: .round))
                }
            }
        }
        .frame(maxHeight: .infinity)
        .frame(minHeight: 22)
    }

    private func points(in size: CGSize) -> [CGPoint] {
        guard values.count >= 2, let lo = values.min(), let hi = values.max() else { return [] }
        let span = hi - lo
        let stepX = size.width / CGFloat(values.count - 1)
        return values.enumerated().map { index, value in
            // A flat series sits on the baseline rather than mid-height.
            let t = span > 0 ? (value - lo) / span : 0
            return CGPoint(x: CGFloat(index) * stepX, y: size.height - CGFloat(t) * size.height)
        }
    }

    private func fillPath(_ points: [CGPoint], in size: CGSize) -> Path {
        var path = Path()
        guard let first = points.first, let last = points.last else { return path }
        path.move(to: CGPoint(x: first.x, y: size.height))
        path.addLines(points)
        path.addLine(to: CGPoint(x: last.x, y: size.height))
        path.closeSubpath()
        return path
    }
}

/// "Direction glyph + rate", the hero unit of the network and disk cards.
/// "—" before the second sample, when there's no rate yet.
struct RateRow: View {
    let symbol: String
    let value: Double?
    let tint: Color

    var body: some View {
        HStack(spacing: 3) {
            Image(systemName: symbol)
                .font(.system(size: 11, weight: .semibold))
            Text(value.map(rate) ?? "—")
                .font(.system(size: 15, weight: .semibold, design: .rounded))
                .monospacedDigit()
                .contentTransition(.numericText())
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .foregroundStyle(tint)
    }
}

/// A thin capsule filled to `fraction`.
struct CapacityBar: View {
    let fraction: Double
    let tint: Color

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(.quaternary.opacity(0.5))
                Capsule().fill(tint).frame(width: min(max(fraction, 0), 1) * geo.size.width)
            }
        }
        .frame(height: 5)
    }
}
