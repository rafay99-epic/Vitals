import AppKit
import VitalsContracts
import VitalsMachine

package typealias DropPlaced = DropFiles.Placed
package typealias DropFailure = DropFiles.Failure
package typealias ClipEntry = ClipDrop.Entry
package typealias ClipSource = ClipDrop.Source
package typealias ClipFailure = ClipDrop.Failure
package typealias ClipMaterialized = ClipDrop.Materialized
package typealias ClipboardWatcher = ClipWatcher

package enum Transfers {
    package static let maxFiles = DropFiles.maxFiles
    package static let tooMany = DropFiles.tooMany

    package static func expand(_ urls: [URL]) throws -> [DropItem] { try DropFiles.expand(urls) }

    @MainActor package static func fileURLs(from pasteboard: NSPasteboard) -> [URL] { DropFiles.fileURLs(from: pasteboard) }

    package static func place(_ files: [ReceivedDropFile], staging: URL, into folder: URL) throws -> DropPlaced {
        try DropFiles.place(files, staging: staging, into: folder)
    }

    package static func materializeClip(id: String, kind: ClipKind, origin: String, into directory: URL) throws -> ClipMaterialized {
        try ClipDrop.materialize(id: id, kind: kind, origin: origin, into: directory)
    }

    package static func resolveClips(_ items: [ClipPlacement], in directory: URL) throws -> [ClipSource] {
        try ClipDrop.resolve(items, in: directory)
    }

    package static func saveClips(_ sources: [ClipSource], to downloads: URL, folder: String?, deviceName: String) throws -> [URL] {
        try ClipDrop.save(sources, to: downloads, folder: folder, deviceName: deviceName)
    }

    package static func clipboardEntries(_ sources: [ClipSource], downloads: URL, deviceName: String) throws -> [ClipEntry] {
        try ClipDrop.clipboardEntries(sources, downloads: downloads, deviceName: deviceName)
    }

    @MainActor package static func writeClipboard(_ entries: [ClipEntry]) -> Bool { ClipDrop.write(entries) }

    package static func clipSummary(_ kinds: [ClipKind], to destination: ClipDestination, folder: String?, deviceName: String) -> (title: String, body: String) {
        ClipDrop.summary(kinds, to: destination, folder: folder, deviceName: deviceName)
    }

    @MainActor package static var clipboardReadsBlocked: Bool { ClipWatcher.readsBlocked }

    package static func thumbnails(paths: [String], pixels: Int) async -> [WireThumb] { await FileThumbs.make(paths: paths, pixels: pixels) }

    @MainActor package static func reveal(_ path: String) { FileThumbs.show(path) }
}
