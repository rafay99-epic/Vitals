import Testing
import AppKit
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

struct AppIconCacheTests {
    private func fatIcon() -> NSImage {
        let image = NSImage(size: NSSize(width: 1024, height: 1024))
        for side in [512, 1024] {
            let rep = NSBitmapImageRep(
                bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side,
                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
            image.addRepresentation(rep)
        }
        return image
    }

    @Test func flattenCollapsesToOneSmallBitmap() {
        let flat = AppIconCache.flatten(fatIcon())

        #expect(flat.representations.count == 1)

        #expect(flat.size == NSSize(width: 32, height: 32))
        let rep = flat.representations.first as? NSBitmapImageRep
        #expect(rep?.pixelsWide == 64)
        #expect(rep?.pixelsHigh == 64)
    }
}
