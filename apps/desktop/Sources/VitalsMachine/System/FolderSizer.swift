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
        case unreadable
        case missing
    }

    private var counted = Set<FileKey>()

    package init() {}

    package func measure(_ url: URL, carving: Set<String> = []) -> FolderSize {
        var size = FolderSize()
        let root: URLResourceValues
        switch Self.read(url) {
        case .values(let values): root = values
        case .unreadable:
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
            if Self.isUnreadable(error, at: dir) { size.unreadable.append(dir) }
            return
        }
        let unreadable = UnreadableList()
        guard let enumerator = FileManager.default.enumerator(
            at: dir, includingPropertiesForKeys: Self.keys, options: [],
            errorHandler: { url, error in
                if Self.isUnreadable(error, at: url) { unreadable.urls.append(url) }
                return true
            }
        ) else { return }
        for case let url as URL in enumerator {
            if Task.isCancelled { break }
            let values: URLResourceValues
            switch Self.read(url) {
            case .values(let read): values = read
            case .unreadable:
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
        size.unreadable += unreadable.urls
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
            return isUnreadable(error, at: url) ? .unreadable : .missing
        }
    }

    package static func isUnreadable(_ error: Error, at url: URL) -> Bool {
        isDenied(error) || FileManager.default.fileExists(atPath: url.path)
    }

    package static func isDenied(_ error: Error) -> Bool {
        let error = error as NSError
        if error.domain == NSCocoaErrorDomain, error.code == NSFileReadNoPermissionError { return true }
        if error.domain == NSPOSIXErrorDomain, error.code == Int(EPERM) || error.code == Int(EACCES) { return true }
        if let underlying = error.userInfo[NSUnderlyingErrorKey] as? NSError { return isDenied(underlying) }
        return false
    }
}

private final class UnreadableList {
    var urls: [URL] = []
}

package struct StartupVolume: Equatable, Sendable {
    package let totalBytes: Double
    package let freeBytes: Double
    package let systemBytes: Double?
    package let dataBytes: Double?

    package init(totalBytes: Double, freeBytes: Double, systemBytes: Double?, dataBytes: Double?) {
        self.totalBytes = totalBytes
        self.freeBytes = freeBytes
        self.systemBytes = systemBytes
        self.dataBytes = dataBytes
    }

    package static func read() -> StartupVolume? {
        guard let space = VolumeSpace.boot() else { return nil }
        let split = split()
        return StartupVolume(totalBytes: Double(space.totalBytes), freeBytes: Double(space.freeBytes), systemBytes: split?.system, dataBytes: split?.data)
    }

    private static func split() -> (system: Double, data: Double)? {
        var root = statfs()
        var data = statfs()
        guard statfs("/", &root) == 0, statfs("/System/Volumes/Data", &data) == 0 else { return nil }
        guard root.f_fsid.val.0 != data.f_fsid.val.0 || root.f_fsid.val.1 != data.f_fsid.val.1 else { return nil }
        guard let dataUsed = spaceUsed("/System/Volumes/Data") else { return nil }
        let containerUsed = Double(root.f_blocks &- root.f_bfree) * Double(root.f_bsize)
        let system = containerUsed - dataUsed
        return system >= 0 ? (system, dataUsed) : nil
    }

    private static func spaceUsed(_ path: String) -> Double? {
        var list = attrlist()
        list.bitmapcount = u_short(ATTR_BIT_MAP_COUNT)
        list.volattr = attrgroup_t(ATTR_VOL_INFO) | attrgroup_t(ATTR_VOL_SPACEUSED)
        let length = MemoryLayout<UInt32>.size + MemoryLayout<off_t>.size
        var buffer = [UInt8](repeating: 0, count: length)
        let status = buffer.withUnsafeMutableBytes { getattrlist(path, &list, $0.baseAddress, $0.count, 0) }
        guard status == 0 else { return nil }
        let (returned, used) = buffer.withUnsafeBytes {
            ($0.loadUnaligned(as: UInt32.self), $0.loadUnaligned(fromByteOffset: MemoryLayout<UInt32>.size, as: off_t.self))
        }
        guard returned >= length, used >= 0 else { return nil }
        return Double(used)
    }
}
