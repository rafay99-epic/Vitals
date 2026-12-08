import Foundation
import VitalsContracts
import VitalsMachine

package struct DiskLayout: Sendable {
    package let home: URL
    package let applications: [URL]

    package init(home: URL, applications: [URL]) {
        self.home = home
        self.applications = applications
    }

    package static var current: DiskLayout {
        let home = FileManager.default.homeDirectoryForCurrentUser
        return DiskLayout(home: home, applications: [URL(fileURLWithPath: "/Applications"), home.appendingPathComponent("Applications")])
    }
}

package enum DiskSizing {
    package static let order: [DiskCategoryID] = [.applications, .documents, .developer, .downloads, .photos, .mail, .caches, .system, .other]
    package static let walked: [DiskCategoryID] = [.applications, .documents, .developer, .downloads, .photos, .mail, .caches]
    package static let codeRoots = ["Code", "Developer", "Projects", "dev", "work"]
    package static let carved: Set<String> = ["node_modules"]
    package static let shownItems = 7

    package struct Unit: Equatable, Sendable {
        package let name: String
        package let urls: [URL]
        package let note: String?

        package init(_ name: String, _ urls: [URL], note: String? = nil) {
            self.name = name
            self.urls = urls
            self.note = note
        }
    }

    package struct Measured: Equatable, Sendable {
        package let name: String
        package let note: String?
        package let size: FolderSize

        package init(name: String, note: String? = nil, size: FolderSize) {
            self.name = name
            self.note = note
            self.size = size
        }
    }

    package final class Pass {
        private let layout: DiskLayout
        private let sizer = FolderSizer()
        private var modules = FolderSize()

        package init(layout: DiskLayout) {
            self.layout = layout
        }

        package func size(_ id: DiskCategoryID) -> WireDiskCategory {
            let carving = id == .documents ? DiskSizing.carved : []
            var measured = DiskSizing.units(for: id, layout: layout).map { unit in
                Measured(name: unit.name, note: unit.note, size: measure(unit.urls, carving: carving))
            }
            if id == .developer, modules.carvedFolders > 0 {
                var size = FolderSize()
                size.bytes = modules.carved
                let count = modules.carvedFolders
                measured.append(Measured(name: "node_modules", note: "Installed packages in \(count) \(count == 1 ? "project" : "projects")", size: size))
            }
            return DiskSizing.category(id, measured)
        }

        private func measure(_ urls: [URL], carving: Set<String>) -> FolderSize {
            var total = FolderSize()
            total.exists = false
            for url in urls {
                let size = sizer.measure(url, carving: carving)
                guard size.exists else { continue }
                total.exists = true
                total.bytes += size.bytes
                total.unreadable += size.unreadable
                modules.carved += size.carved
                modules.carvedFolders += size.carvedFolders
            }
            return total
        }
    }

    package static func units(for id: DiskCategoryID, layout: DiskLayout) -> [Unit] {
        let home = layout.home
        let library = home.appendingPathComponent("Library")
        let developer = library.appendingPathComponent("Developer")
        let xcode = developer.appendingPathComponent("Xcode")
        func at(_ path: String) -> URL { home.appendingPathComponent(path) }
        switch id {
        case .applications:
            return layout.applications.flatMap { children(of: $0) }
        case .documents:
            return children(of: at("Documents")) + [Unit("Desktop", [at("Desktop")])] + codeRoots.map { Unit($0, [at($0)]) }
        case .developer:
            let named: Set<String> = ["CoreSimulator", "Xcode", "DerivedData", "Archives", "iOS DeviceSupport"]
            let rest = (children(of: developer) + children(of: xcode)).filter { !named.contains($0.urls[0].lastPathComponent) }
            return [
                Unit("iOS simulators", [developer.appendingPathComponent("CoreSimulator")]),
                Unit("Xcode DerivedData", [xcode.appendingPathComponent("DerivedData")], note: "Build output, rebuilt when needed"),
                Unit("Xcode archives", [xcode.appendingPathComponent("Archives")]),
                Unit("iOS device support", [xcode.appendingPathComponent("iOS DeviceSupport")], note: "Debug files for connected devices"),
                Unit("Android SDK and emulators", [library.appendingPathComponent("Android"), at(".android")]),
                Unit("Gradle", [at(".gradle")], note: "Build cache"),
                Unit("Docker", [library.appendingPathComponent("Containers/com.docker.docker"), at(".docker"), at(".orbstack"), at(".colima")], note: "Images and volumes"),
                Unit("Package caches", [at(".npm"), library.appendingPathComponent("pnpm"), at(".bun"), at(".cargo"), at(".rustup"), at(".cocoapods")]),
                Unit("Other developer files", rest.flatMap(\.urls))
            ]
        case .downloads:
            return children(of: at("Downloads"))
        case .photos:
            return children(of: at("Pictures")) + [Unit("Movies", [at("Movies")])]
        case .mail:
            return [Unit("Mail", [library.appendingPathComponent("Mail")]), Unit("Messages", [library.appendingPathComponent("Messages")])]
        case .caches:
            return children(of: library.appendingPathComponent("Caches")) + [Unit("Logs", [library.appendingPathComponent("Logs")])]
        case .system, .other:
            return []
        }
    }

    package static func children(of dir: URL) -> [Unit] {
        let name = FileManager.default.displayName(atPath: dir.path)
        guard let entries = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isSymbolicLinkKey], options: []) else {
            return [Unit(name, [dir])]
        }
        return entries
            .filter { (try? $0.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink) != true }
            .map { Unit(FileManager.default.displayName(atPath: $0.path), [$0]) }
    }

    package static func category(_ id: DiskCategoryID, _ measured: [Measured]) -> WireDiskCategory {
        let present = measured.filter(\.size.exists)
        let unreadable = unique(present.filter { !$0.size.unreadable.isEmpty }.map(\.name))
        let readable = present.filter { $0.size.bytes > 0 }
        let total = readable.reduce(UInt64(0)) { $0 + $1.size.bytes }
        let nothingRead = readable.isEmpty && !unreadable.isEmpty
        return WireDiskCategory(id: id, bytes: nothingRead ? nil : Double(total), items: top(readable), unreadable: unreadable)
    }

    package static func system(volume: StartupVolume?) -> WireDiskCategory {
        WireDiskCategory(id: .system, bytes: volume?.systemBytes)
    }

    package static func other(volume: StartupVolume?, categories: [WireDiskCategory]) -> WireDiskCategory {
        let unreadable = unique(categories.flatMap(\.unreadable))
        guard let data = volume?.dataBytes else { return WireDiskCategory(id: .other, unreadable: unreadable) }
        let named = categories.filter { $0.id != .other && $0.id != .system }.compactMap(\.bytes).reduce(0, +)
        let rest = data - named
        return WireDiskCategory(id: .other, bytes: rest >= 0 ? rest : nil, unreadable: unreadable)
    }

    private static func top(_ readable: [Measured]) -> [WireDiskItem] {
        let sorted = readable.sorted { $0.size.bytes > $1.size.bytes }
        let items = sorted.map { WireDiskItem(name: $0.name, bytes: Double($0.size.bytes), note: $0.note) }
        guard items.count > shownItems else { return items }
        let shown = items.prefix(shownItems - 1)
        let rest = items.dropFirst(shownItems - 1).reduce(0) { $0 + $1.bytes }
        return Array(shown) + [WireDiskItem(name: "Everything else", bytes: rest, note: "Smaller folders")]
    }

    private static func unique(_ names: [String]) -> [String] {
        var seen = Set<String>()
        return names.filter { seen.insert($0).inserted }
    }
}
