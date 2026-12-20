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
    private struct FileKey: Hashable {
        let device: dev_t
        let file: UInt64
    }

    private struct Pending {
        let path: String
        let carved: Bool
        let carveRoot: Bool
    }

    private static let bufferSize = 128 * 1024

    private var counted = Set<FileKey>()

    package init() {}

    package func measure(_ url: URL, carving: Set<String> = []) -> FolderSize {
        var size = FolderSize()
        var root = stat()
        guard lstat(url.path, &root) == 0 else {
            if Self.isUnreadable(Self.posixError(), at: url) {
                size.unreadable.append(url)
            } else {
                size.exists = false
            }
            return size
        }
        switch root.st_mode & S_IFMT {
        case S_IFDIR:
            walk(url.path, device: root.st_dev, carving: carving, into: &size)
        case S_IFREG:
            let bytes = UInt64(max(0, root.st_blocks)) * 512
            size.bytes = count(device: root.st_dev, file: UInt64(root.st_ino), links: UInt32(root.st_nlink), bytes: bytes)
        default:
            break
        }
        return size
    }

    private func walk(_ start: String, device: dev_t, carving: Set<String>, into size: inout FolderSize) {
        var list = attrlist()
        list.bitmapcount = u_short(ATTR_BIT_MAP_COUNT)
        list.commonattr = attrgroup_t(ATTR_CMN_RETURNED_ATTRS) | attrgroup_t(ATTR_CMN_ERROR) | attrgroup_t(ATTR_CMN_NAME)
            | attrgroup_t(ATTR_CMN_OBJTYPE) | attrgroup_t(ATTR_CMN_FILEID)
        list.fileattr = attrgroup_t(ATTR_FILE_LINKCOUNT) | attrgroup_t(ATTR_FILE_ALLOCSIZE)
        let buffer = UnsafeMutableRawBufferPointer.allocate(byteCount: Self.bufferSize, alignment: 8)
        defer { buffer.deallocate() }
        var pending = [Pending(path: start, carved: false, carveRoot: false)]
        while let dir = pending.popLast() {
            if Task.isCancelled { return }
            let fd = open(dir.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
            guard fd >= 0 else {
                if markUnreadable(dir.path, error: Self.posixError(), into: &size), dir.carveRoot { size.carvedFolders += 1 }
                continue
            }
            defer { close(fd) }
            var info = stat()
            guard fstat(fd, &info) == 0 else {
                if markUnreadable(dir.path, error: Self.posixError(), into: &size), dir.carveRoot { size.carvedFolders += 1 }
                continue
            }
            guard info.st_dev == device else { continue }
            if dir.carveRoot { size.carvedFolders += 1 }
            batches: while true {
                if Task.isCancelled { return }
                let found = getattrlistbulk(fd, &list, buffer.baseAddress, buffer.count, 0)
                if found == 0 { break }
                guard found > 0 else {
                    markUnreadable(dir.path, error: Self.posixError(), into: &size)
                    break
                }
                var offset = 0
                let entries = UnsafeRawBufferPointer(buffer)
                for _ in 0..<found {
                    guard let entry = Self.entry(in: entries, at: offset) else {
                        markUnreadable(dir.path, error: NSError(domain: NSPOSIXErrorDomain, code: Int(EBADMSG)), into: &size)
                        break batches
                    }
                    offset += entry.length
                    if entry.error != 0 {
                        let path = Self.name(of: entry, in: entries).map { dir.path + "/" + $0 } ?? dir.path
                        markUnreadable(path, error: NSError(domain: NSPOSIXErrorDomain, code: Int(entry.error)), into: &size)
                        continue
                    }
                    switch entry.type {
                    case VDIR.rawValue:
                        guard let name = Self.name(of: entry, in: entries) else {
                            markUnreadable(dir.path, error: NSError(domain: NSPOSIXErrorDomain, code: Int(EILSEQ)), into: &size)
                            continue
                        }
                        if name == "." || name == ".." { continue }
                        let carves = !dir.carved && carving.contains(name)
                        pending.append(Pending(path: dir.path + "/" + name, carved: dir.carved || carves, carveRoot: carves))
                    case VREG.rawValue:
                        let bytes = count(device: device, file: entry.file, links: entry.links, bytes: entry.allocated)
                        if dir.carved { size.carved += bytes } else { size.bytes += bytes }
                    default:
                        break
                    }
                }
            }
        }
    }

    private struct Entry {
        var length = 0
        var error: UInt32 = 0
        var name: Range<Int>?
        var type: UInt32 = 0
        var file: UInt64 = 0
        var links: UInt32 = 1
        var allocated: UInt64 = 0
    }

    private static func entry(in buffer: UnsafeRawBufferPointer, at start: Int) -> Entry? {
        let header = MemoryLayout<UInt32>.size + MemoryLayout<attribute_set_t>.size
        guard start >= 0, start + header <= buffer.count else { return nil }
        var entry = Entry()
        entry.length = Int(buffer.loadUnaligned(fromByteOffset: start, as: UInt32.self))
        let end = start + entry.length
        guard entry.length >= header, end <= buffer.count else { return nil }
        var at = start + MemoryLayout<UInt32>.size
        func read<T>(_ type: T.Type) -> T? {
            guard at + MemoryLayout<T>.size <= end else { return nil }
            defer { at += MemoryLayout<T>.size }
            return buffer.loadUnaligned(fromByteOffset: at, as: type)
        }
        guard let returned = read(attribute_set_t.self) else { return nil }
        if returned.commonattr & attrgroup_t(ATTR_CMN_ERROR) != 0 {
            guard let error = read(UInt32.self) else { return nil }
            entry.error = error
        }
        if returned.commonattr & attrgroup_t(ATTR_CMN_NAME) != 0 {
            let base = at
            guard let reference = read(attrreference_t.self) else { return nil }
            let nameStart = base + Int(reference.attr_dataoffset)
            let nameLength = Int(reference.attr_length) - 1
            guard nameLength > 0, nameStart >= at, nameStart + nameLength < end,
                  buffer[nameStart + nameLength] == 0 else { return nil }
            entry.name = nameStart..<nameStart + nameLength
        }
        if returned.commonattr & attrgroup_t(ATTR_CMN_OBJTYPE) != 0 {
            guard let type = read(fsobj_type_t.self) else { return nil }
            entry.type = type
        }
        if returned.commonattr & attrgroup_t(ATTR_CMN_FILEID) != 0 {
            guard let file = read(UInt64.self) else { return nil }
            entry.file = file
        }
        if returned.fileattr & attrgroup_t(ATTR_FILE_LINKCOUNT) != 0 {
            guard let links = read(UInt32.self) else { return nil }
            entry.links = links
        }
        if returned.fileattr & attrgroup_t(ATTR_FILE_ALLOCSIZE) != 0 {
            guard let allocated = read(off_t.self) else { return nil }
            entry.allocated = UInt64(max(0, allocated))
        }
        return entry
    }

    private static func name(of entry: Entry, in buffer: UnsafeRawBufferPointer) -> String? {
        entry.name.flatMap { String(bytes: UnsafeRawBufferPointer(rebasing: buffer[$0]), encoding: .utf8) }
    }

    private func count(device: dev_t, file: UInt64, links: UInt32, bytes: UInt64) -> UInt64 {
        if links > 1, !counted.insert(FileKey(device: device, file: file)).inserted { return 0 }
        return bytes
    }

    @discardableResult
    private func markUnreadable(_ path: String, error: Error, into size: inout FolderSize) -> Bool {
        let url = URL(fileURLWithPath: path)
        guard Self.isUnreadable(error, at: url) else { return false }
        size.unreadable.append(url)
        return true
    }

    private static func posixError() -> NSError {
        NSError(domain: NSPOSIXErrorDomain, code: Int(errno))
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
