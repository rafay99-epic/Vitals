import SwiftUI
import AppKit

enum AppIconCache {
    private static let logicalSize = NSSize(width: 32, height: 32)
    private static let backingScale = 2

    private static let cache: NSCache<NSURL, NSImage> = {
        let cache = NSCache<NSURL, NSImage>()

        cache.countLimit = 512
        return cache
    }()

    static func cached(for url: URL) -> NSImage? {
        cache.object(forKey: url as NSURL)
    }

    nonisolated static func loadIcon(for url: URL) -> NSImage {
        let icon = flatten(NSWorkspace.shared.icon(forFile: url.path))
        cache.setObject(icon, forKey: url as NSURL)
        return icon
    }

    nonisolated static func flatten(_ source: NSImage) -> NSImage {
        let pixelsWide = Int(logicalSize.width) * backingScale
        let pixelsHigh = Int(logicalSize.height) * backingScale
        guard let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: pixelsWide, pixelsHigh: pixelsHigh,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
        ) else {
            source.size = logicalSize
            return source
        }
        rep.size = logicalSize
        NSGraphicsContext.saveGraphicsState()
        if let context = NSGraphicsContext(bitmapImageRep: rep) {
            NSGraphicsContext.current = context
            context.imageInterpolation = .high
            source.draw(in: NSRect(origin: .zero, size: logicalSize))
        }
        NSGraphicsContext.restoreGraphicsState()
        let icon = NSImage(size: logicalSize)
        icon.addRepresentation(rep)
        return icon
    }
}

struct AppIconView: View {
    let url: URL
    let size: CGFloat
    @State private var image: NSImage?

    var body: some View {
        ZStack {
            if let image {
                Image(nsImage: image).resizable()
            } else {
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(.quaternary.opacity(0.4))
            }
        }
        .frame(width: size, height: size)
        .task(id: url) {
            if let cached = AppIconCache.cached(for: url) {
                image = cached
            } else {
                image = await Task.detached(priority: .userInitiated) {
                    AppIconCache.loadIcon(for: url)
                }.value
            }
        }
    }
}
