import Foundation

package enum DevJunkScanner {
    package struct Artifact: Identifiable, Hashable {
        package let url: URL
        package let kindName: String
        package var sizeBytes: UInt64
        package let modified: Date?
        package var id: URL { url }

        package init(url: URL, kindName: String, sizeBytes: UInt64, modified: Date? = nil) {
            self.url = url
            self.kindName = kindName
            self.sizeBytes = sizeBytes
            self.modified = modified
        }
    }

    package struct Project: Identifiable {
        package let root: URL
        package let name: String
        package let lastActive: Date?
        package var artifacts: [Artifact]
        package var id: URL { root }
        package var totalBytes: UInt64 { artifacts.reduce(0) { $0 + $1.sizeBytes } }

        package init(root: URL, name: String, lastActive: Date? = nil, artifacts: [Artifact]) {
            self.root = root
            self.name = name
            self.lastActive = lastActive
            self.artifacts = artifacts
        }
    }

    package struct DeleteResult {
        package var freedBytes: UInt64
        package var failures: [(url: URL, reason: String)]

        package init(freedBytes: UInt64, failures: [(url: URL, reason: String)]) {
            self.freedBytes = freedBytes
            self.failures = failures
        }
    }

    package static let maxDepth = 6

    package static let projectIndicators = [
        "package.json", "Cargo.toml", "go.mod", "pyproject.toml", "requirements.txt",
        "Podfile", "build.gradle", "settings.gradle", "build.gradle.kts",
        "settings.gradle.kts", "Package.swift", ".git",
    ]

    package static let artifactNames: Set<String> = [
        "node_modules", ".next", ".nuxt", "dist", "build", "out", "target",
        ".venv", "venv", "Pods", "Carthage", ".gradle", ".turbo",
        ".parcel-cache", "DerivedData",
    ]

    private static let ungatedArtifactNames: Set<String> = [
        "node_modules", ".next", ".nuxt", ".venv", "venv",
        ".turbo", ".parcel-cache", ".gradle", "DerivedData",
    ]

    package static let hiddenArtifactNames: Set<String> = [
        ".next", ".nuxt", ".venv", ".turbo", ".parcel-cache", ".gradle",
    ]

    private static let cacheDirSignature = "Signature: 8a477f597d28d172789f06886806bc55"

    package static func defaultRoots(home: URL) -> [URL] {
        let names = ["Code", "Developer", "Projects", "dev", "work", "Documents", "Desktop"]
        return names.compactMap { name in
            let url = home.appendingPathComponent(name, isDirectory: true)
            guard let vals = try? url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey]),
                  vals.isDirectory == true, vals.isSymbolicLink != true else { return nil }
            return url
        }
    }

    package static func scan(roots: [URL]) -> [Project] {
        let fm = FileManager.default
        var collected: [(project: URL, artifact: Artifact)] = []
        var order: [URL] = []
        var seenProject = Set<URL>()

        func noteOrder(_ project: URL) {
            if seenProject.insert(project).inserted { order.append(project) }
        }

        func walk(_ dir: URL, depth: Int, inheritedProject: URL?) {
            if Task.isCancelled { return }
            if isVitalsPath(dir) { return }
            let project = hasProjectIndicator(dir) ? dir : inheritedProject

            let keys: Set<URLResourceKey> = [.isDirectoryKey, .isSymbolicLinkKey, .contentModificationDateKey]
            guard let entries = try? fm.contentsOfDirectory(
                at: dir, includingPropertiesForKeys: Array(keys), options: []) else { return }

            for child in entries {
                let vals = try? child.resourceValues(forKeys: keys)
                if vals?.isSymbolicLink == true { continue }
                guard vals?.isDirectory == true else { continue }
                let name = child.lastPathComponent
                if name.hasPrefix(".") && !hiddenArtifactNames.contains(name) { continue }
                if isVitalsPath(child) { continue }
                let childDepth = depth + 1
                if childDepth > maxDepth { continue }

                if let artifactURL = candidateArtifactURL(child: child, parentDir: dir) {
                    record(project, artifactURL, into: &collected, noteOrder: noteOrder)
                    continue
                }
                if hasValidCacheDirTag(child) {
                    record(project, child, into: &collected, noteOrder: noteOrder)
                    continue
                }
                walk(child, depth: childDepth, inheritedProject: project)
            }
        }

        for root in roots {
            guard let vals = try? root.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey]),
                  vals.isDirectory == true, vals.isSymbolicLink != true else { continue }
            walk(root.standardizedFileURL, depth: 0, inheritedProject: nil)
        }

        let survivors = dropNested(collected)

        var byProject: [URL: [Artifact]] = [:]
        for item in survivors { byProject[item.project, default: []].append(item.artifact) }

        var projects: [Project] = []
        for root in order {
            guard let artifacts = byProject[root], !artifacts.isEmpty else { continue }
            projects.append(Project(
                root: root, name: root.lastPathComponent,
                lastActive: lastActive(root: root, artifacts: artifacts),
                artifacts: artifacts))
        }
        return projects
    }

    private static func record(
        _ project: URL?, _ url: URL,
        into collected: inout [(project: URL, artifact: Artifact)],
        noteOrder: (URL) -> Void
    ) {
        guard let project else { return }
        let key = project.standardizedFileURL
        let std = url.standardizedFileURL
        let modified = try? std.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
        noteOrder(key)
        collected.append((key, Artifact(url: std, kindName: std.lastPathComponent,
                                        sizeBytes: 0, modified: modified ?? nil)))
    }

    private static func candidateArtifactURL(child: URL, parentDir: URL) -> URL? {
        let fm = FileManager.default
        let name = child.lastPathComponent
        switch name {
        case let name where Self.ungatedArtifactNames.contains(name):
            return child
        case "target":
            return fm.fileExists(atPath: parentDir.appendingPathComponent("Cargo.toml").path) ? child : nil
        case "Pods":
            return fm.fileExists(atPath: parentDir.appendingPathComponent("Podfile").path) ? child : nil
        case "dist", "build", "out":
            return hasProjectIndicator(parentDir) ? child : nil
        case "Carthage":
            let build = child.appendingPathComponent("Build")
            let vals = try? build.resourceValues(forKeys: [.isDirectoryKey])
            return vals?.isDirectory == true ? build : nil
        default:
            return nil
        }
    }

    private static func dropNested(
        _ items: [(project: URL, artifact: Artifact)]
    ) -> [(project: URL, artifact: Artifact)] {
        let sorted = items.sorted { $0.artifact.url.path < $1.artifact.url.path }
        var kept: [(project: URL, artifact: Artifact)] = []
        var keptPaths: [String] = []
        for item in sorted {
            let path = item.artifact.url.path
            if keptPaths.contains(where: { path == $0 || path.hasPrefix($0 + "/") }) { continue }
            kept.append(item)
            keptPaths.append(path)
        }
        return kept
    }

    private static func lastActive(root: URL, artifacts: [Artifact]) -> Date? {
        let fm = FileManager.default
        let artifactPaths = Set(artifacts.map { $0.url.path })
        guard let children = try? fm.contentsOfDirectory(
            at: root, includingPropertiesForKeys: [.contentModificationDateKey], options: []) else { return nil }
        var newest: Date?
        for child in children where !artifactPaths.contains(child.standardizedFileURL.path) {
            guard let date = try? child.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
            else { continue }
            if newest == nil || date > newest! { newest = date }
        }
        return newest
    }

    package static func measured(_ project: Project) -> Project {
        var project = project
        project.artifacts = project.artifacts.map { artifact in
            var artifact = artifact
            artifact.sizeBytes = AppInventory.directorySize(artifact.url)
            return artifact
        }
        return project
    }

    package static func isDeletableArtifact(_ url: URL, roots: [URL]) -> Bool {
        guard !url.pathComponents.contains("..") else { return false }

        let std = url.standardizedFileURL
        let path = std.path

        guard !path.hasPrefix("/System") else { return false }
        guard !isVitalsPath(std) else { return false }
        guard roots.contains(where: { atLeastTwoBelow(path, root: $0) }) else { return false }

        let resolved = url.resolvingSymlinksInPath().path
        guard roots.contains(where: { atLeastTwoBelow(resolved, root: $0.resolvingSymlinksInPath()) }) else { return false }

        guard let vals = try? std.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey]),
              vals.isDirectory == true, vals.isSymbolicLink != true else { return false }

        return (isNameAllowlisted(std) && hasProjectAncestor(std, roots: roots)) || hasValidCacheDirTag(std)
    }

    package static func delete(_ artifacts: [Artifact], roots: [URL]) -> DeleteResult {
        let fm = FileManager.default
        var result = DeleteResult(freedBytes: 0, failures: [])
        for artifact in artifacts {
            guard isDeletableArtifact(artifact.url, roots: roots) else {
                result.failures.append((artifact.url, "failed safety validation"))
                continue
            }
            do {
                try fm.removeItem(at: artifact.url)
            } catch {
                result.failures.append((artifact.url, error.localizedDescription))
                continue
            }
            if fm.fileExists(atPath: artifact.url.path) {
                result.failures.append((artifact.url, "path still present after removal"))
            } else {
                result.freedBytes += artifact.sizeBytes
            }
        }
        return result
    }

    package static func hasProjectIndicator(_ dir: URL) -> Bool {
        let fm = FileManager.default
        return projectIndicators.contains { fm.fileExists(atPath: dir.appendingPathComponent($0).path) }
    }

    private static func isVitalsPath(_ url: URL) -> Bool {
        let components = url.standardizedFileURL.pathComponents
        if components.contains(where: { $0.hasPrefix(".vitals") }) { return true }
        for index in components.indices.dropLast() where components[index] == "Application Support" {
            let next = components[index + 1]
            if next == "Vitals" || next.hasPrefix("Vitals ") { return true }
        }
        return false
    }

    private static func hasProjectAncestor(_ url: URL, roots: [URL]) -> Bool {
        guard let root = roots.first(where: { atLeastTwoBelow(url.path, root: $0) }) else { return false }
        let rootPath = root.standardizedFileURL.path
        var dir = url.deletingLastPathComponent().standardizedFileURL
        while true {
            if hasProjectIndicator(dir) { return true }
            let parent = dir.deletingLastPathComponent()
            if parent.path == rootPath { return false }
            dir = parent
        }
    }

    private static func atLeastTwoBelow(_ path: String, root: URL) -> Bool {
        let rootPath = root.standardizedFileURL.path
        guard path.hasPrefix(rootPath + "/") else { return false }
        let rest = path.dropFirst(rootPath.count + 1)
        return rest.split(separator: "/", omittingEmptySubsequences: true).count >= 2
    }

    private static func isNameAllowlisted(_ url: URL) -> Bool {
        let fm = FileManager.default
        let name = url.lastPathComponent
        let parent = url.deletingLastPathComponent()
        switch name {
        case let name where Self.ungatedArtifactNames.contains(name):
            return true
        case "target":
            return fm.fileExists(atPath: parent.appendingPathComponent("Cargo.toml").path)
        case "Pods":
            return fm.fileExists(atPath: parent.appendingPathComponent("Podfile").path)
        case "dist", "build", "out":
            return hasProjectIndicator(parent)
        case "Build":
            return parent.lastPathComponent == "Carthage"
        default:
            return false
        }
    }

    private static func hasValidCacheDirTag(_ dir: URL) -> Bool {
        let tag = dir.appendingPathComponent("CACHEDIR.TAG")
        guard let handle = try? FileHandle(forReadingFrom: tag) else { return false }
        defer { try? handle.close() }
        let signature = Data(cacheDirSignature.utf8)
        guard let data = try? handle.read(upToCount: signature.count) else { return false }
        return data == signature
    }
}
