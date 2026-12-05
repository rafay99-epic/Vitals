import Foundation
import AppKit

package struct InstalledApp: Identifiable, Hashable {
    package let id: URL
    package let name: String
    package let bundleID: String?
    package let version: String?
    package var sizeBytes: UInt64?
    package var isRunning = false

    package let protectedReason: String?

    package let requiresAdmin: Bool

    package init(id: URL, name: String, bundleID: String? = nil, version: String? = nil, sizeBytes: UInt64? = nil, protectedReason: String? = nil, requiresAdmin: Bool) {
        self.id = id
        self.name = name
        self.bundleID = bundleID
        self.version = version
        self.sizeBytes = sizeBytes
        self.protectedReason = protectedReason
        self.requiresAdmin = requiresAdmin
    }
}

package actor SizingGate {
    private let width: Int
    private var inUse = 0
    private var waiters: [CheckedContinuation<Void, Never>] = []

    package init(width: Int) { self.width = width }

    package func acquire() async {
        if inUse < width {
            inUse += 1
            return
        }
        await withCheckedContinuation { waiters.append($0) }
    }

    package func release() {
        if waiters.isEmpty {
            inUse -= 1
        } else {
            waiters.removeFirst().resume()
        }
    }
}

package actor AppInventory {
    package let gate = SizingGate(width: 6)
    package nonisolated static let searchDirectories: [URL] = [
        URL(fileURLWithPath: "/Applications", isDirectory: true),
        URL(fileURLWithPath: "/Applications/Utilities", isDirectory: true),
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications", isDirectory: true),
    ]

    package nonisolated static func protectionReason(bundleID: String?, url: URL) -> String? {
        if url.path.hasPrefix("/System") { return "System app" }
        if url.lastPathComponent == "Vitals.app" { return "Vitals" }
        if let bundleID, bundleID.hasPrefix("com.syntaxlabtechnology.vitals") {
            return "Vitals channel"
        }
        if let bundleID, bundleID.hasPrefix("com.apple.") { return "Apple app" }
        if let own = Bundle.main.bundleIdentifier, bundleID == own { return "Vitals" }
        return nil
    }

    package nonisolated static func isProtected(bundleID: String?, url: URL) -> Bool {
        protectionReason(bundleID: bundleID, url: url) != nil
    }

    package func scan() -> [InstalledApp] {
        let fm = FileManager.default
        var seen = Set<URL>()
        var apps: [InstalledApp] = []

        for directory in Self.searchDirectories {
            guard let entries = try? fm.contentsOfDirectory(
                at: directory,
                includingPropertiesForKeys: [.isDirectoryKey],
                options: [.skipsHiddenFiles]
            ) else { continue }

            let parentWritable = fm.isWritableFile(atPath: directory.path)
            for url in entries where url.pathExtension == "app" {
                let resolved = url.resolvingSymlinksInPath()
                guard seen.insert(resolved).inserted else { continue }
                guard let bundle = Bundle(url: url) else { continue }
                let bundleID = bundle.bundleIdentifier
                let protectedReason = Self.protectionReason(bundleID: bundleID, url: url)

                let info = bundle.infoDictionary
                let name = (info?["CFBundleDisplayName"] as? String)
                    ?? (info?["CFBundleName"] as? String)
                    ?? url.deletingPathExtension().lastPathComponent
                apps.append(InstalledApp(
                    id: url,
                    name: name,
                    bundleID: bundleID,
                    version: info?["CFBundleShortVersionString"] as? String,
                    protectedReason: protectedReason,
                    requiresAdmin: !parentWritable
                ))
            }
        }
        return apps.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    package nonisolated func sizes(for urls: [URL], concurrency: Int = 6) -> AsyncStream<(URL, UInt64)> {
        AsyncStream { continuation in
            let worker = Task.detached(priority: .utility) { [gate] in
                await withTaskGroup(of: (URL, UInt64).self) { group in
                    var pending = urls[...]
                    func addNext() {
                        guard !Task.isCancelled, let url = pending.popFirst() else { return }
                        group.addTask {
                            await gate.acquire()
                            let size = Self.directorySize(url)
                            await gate.release()
                            return (url, size)
                        }
                    }
                    for _ in 0..<concurrency { addNext() }
                    for await pair in group {
                        continuation.yield(pair)
                        addNext()
                    }
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in worker.cancel() }
        }
    }

    package nonisolated static func directorySize(_ url: URL) -> UInt64 {
        let keys: Set<URLResourceKey> = [.totalFileAllocatedSizeKey, .isRegularFileKey]
        var total: UInt64 = 0
        if let enumerator = FileManager.default.enumerator(
            at: url, includingPropertiesForKeys: Array(keys), options: [], errorHandler: { _, _ in true }
        ) {
            for case let file as URL in enumerator {
                if Task.isCancelled { return total }
                guard let values = try? file.resourceValues(forKeys: keys), values.isRegularFile == true else { continue }
                total += UInt64(values.totalFileAllocatedSize ?? 0)
            }
        }
        if total == 0 {
            total = UInt64((try? url.resourceValues(forKeys: keys).totalFileAllocatedSize) ?? 0)
        }
        return total
    }

    package init() {}
}
