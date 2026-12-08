import Foundation

package struct FolderSize: Equatable, Sendable {
    package var bytes: UInt64 = 0
    package var carved: UInt64 = 0
    package var carvedFolders = 0
    package var unreadable: [URL] = []
    package var exists = true

    package init() {}
}

package final class FolderSizer {
    private static let keys: [URLResourceKey] = [
        .isRegularFileKey, .isDirectoryKey, .isSymbolicLinkKey, .totalFileAllocatedSizeKey,
        .volumeIdentifierKey, .linkCountKey, .fileIdentifierKey
    ]

    private struct FileKey: Hashable {
        let volume: NSObject?
        let file: UInt64
    }

    private enum Read {
        case values(URLResourceValues)
        case denied
        case missing
    }

    private var counted = Set<FileKey>()

    package init() {}

    package func measure(_ url: URL, carving: Set<String> = []) -> FolderSize {
        var size = FolderSize()
        let root: URLResourceValues
        switch Self.read(url) {
        case .values(let values): root = values
        case .denied:
            size.unreadable.append(url)
            return size
        case .missing:
            size.exists = false
            return size
        }
        if root.isSymbolicLink == true { return size }
        guard root.isDirectory == true else {
            size.bytes = allocated(root)
            return size
        }
        walk(url, volume: root.volumeIdentifier as? NSObject, carving: carving, into: &size)
        return size
    }

    private func walk(_ dir: URL, volume: NSObject?, carving: Set<String>, into size: inout FolderSize) {
        do {
            _ = try FileManager.default.contentsOfDirectory(atPath: dir.path)
        } catch {
            if Self.isDenied(error) { size.unreadable.append(dir) }
            return
        }
        let denied = DeniedList()
        guard let enumerator = FileManager.default.enumerator(
            at: dir, includingPropertiesForKeys: Self.keys, options: [],
            errorHandler: { url, error in
                if Self.isDenied(error) { denied.urls.append(url) }
                return true
            }
        ) else { return }
        for case let url as URL in enumerator {
            if Task.isCancelled { break }
            let values: URLResourceValues
            switch Self.read(url) {
            case .values(let read): values = read
            case .denied:
                size.unreadable.append(url)
                continue
            case .missing: continue
            }
            if values.isSymbolicLink == true { continue }
            if values.isDirectory == true {
                if let volume, let other = values.volumeIdentifier as? NSObject, !other.isEqual(volume) {
                    enumerator.skipDescendants()
                    continue
                }
                if carving.contains(url.lastPathComponent) {
                    enumerator.skipDescendants()
                    var inner = FolderSize()
                    walk(url, volume: volume, carving: [], into: &inner)
                    size.carved += inner.bytes
                    size.carvedFolders += 1
                    size.unreadable += inner.unreadable
                }
                continue
            }
            size.bytes += allocated(values)
        }
        size.unreadable += denied.urls
    }

    private func allocated(_ values: URLResourceValues) -> UInt64 {
        guard values.isRegularFile == true else { return 0 }
        if (values.linkCount ?? 1) > 1, let id = values.fileIdentifier,
           !counted.insert(FileKey(volume: values.volumeIdentifier as? NSObject, file: id)).inserted { return 0 }
        return UInt64(values.totalFileAllocatedSize ?? 0)
    }

    private static func read(_ url: URL) -> Read {
        do {
            return .values(try url.resourceValues(forKeys: Set(keys)))
        } catch {
            return isDenied(error) ? .denied : .missing
        }
    }

    package static func isDenied(_ error: Error) -> Bool {
        let error = error as NSError
        if error.domain == NSCocoaErrorDomain, error.code == NSFileReadNoPermissionError { return true }
        if error.domain == NSPOSIXErrorDomain, error.code == Int(EPERM) || error.code == Int(EACCES) { return true }
        if let underlying = error.userInfo[NSUnderlyingErrorKey] as? NSError { return isDenied(underlying) }
        return false
    }
}

private final class DeniedList {
    var urls: [URL] = []
}

package struct StartupVolume: Equatable, Sendable {
    package let totalBytes: Double
    package let freeBytes: Double
    package let systemBytes: Double?

    package init(totalBytes: Double, freeBytes: Double, systemBytes: Double?) {
        self.totalBytes = totalBytes
        self.freeBytes = freeBytes
        self.systemBytes = systemBytes
    }

    package var usedBytes: Double { max(0, totalBytes - freeBytes) }

    package static func read() -> StartupVolume? {
        guard let space = VolumeSpace.boot() else { return nil }
        return StartupVolume(totalBytes: Double(space.totalBytes), freeBytes: Double(space.freeBytes), systemBytes: systemBytes(totalBytes: Double(space.totalBytes)))
    }

    private static func systemBytes(totalBytes: Double) -> Double? {
        var root = statfs()
        var data = statfs()
        guard statfs("/", &root) == 0, statfs("/System/Volumes/Data", &data) == 0 else { return nil }
        guard root.f_fsid.val.0 != data.f_fsid.val.0 || root.f_fsid.val.1 != data.f_fsid.val.1 else { return nil }
        let free = Double(root.f_bfree) * Double(root.f_bsize)
        let dataUsed = Double(data.f_blocks &- data.f_bfree) * Double(data.f_bsize)
        let system = totalBytes - free - dataUsed
        return system >= 0 ? system : nil
    }
}
