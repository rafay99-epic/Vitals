import Testing
import Foundation
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

struct DevJunkScannerTests {
    final class Tree {
        let root: URL
        private let fm = FileManager.default
        init() {
            root = fm.temporaryDirectory.appendingPathComponent("vitals-devjunk-\(UUID().uuidString)", isDirectory: true)
            try? fm.createDirectory(at: root, withIntermediateDirectories: true)
        }
        deinit { try? fm.removeItem(at: root) }

        @discardableResult
        func dir(_ relative: String) -> URL {
            let url = root.appendingPathComponent(relative, isDirectory: true)
            try? fm.createDirectory(at: url, withIntermediateDirectories: true)
            return url
        }
        func file(_ relative: String, _ contents: String = "x") {
            let url = root.appendingPathComponent(relative)
            try? fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? contents.write(to: url, atomically: true, encoding: .utf8)
        }
    }

    private func artifactURLs(_ projects: [DevJunkScanner.Project]) -> [URL] {
        projects.flatMap { $0.artifacts.map(\.url) }
    }
    private func containsArtifact(_ projects: [DevJunkScanner.Project], named name: String) -> Bool {
        artifactURLs(projects).contains { $0.lastPathComponent == name }
    }

    @Test func sourceDirectoriesAreNeverCandidates() {
        let tree = Tree()
        tree.file("proj/package.json")
        tree.dir("proj/src")
        tree.dir("proj/Sources")
        tree.file("proj/src/index.js")
        let projects = DevJunkScanner.scan(roots: [tree.root])
        #expect(!containsArtifact(projects, named: "src"))
        #expect(!containsArtifact(projects, named: "Sources"))
    }

    @Test func distRequiresProjectMarkerInParent() {
        let bare = Tree()
        bare.dir("randomFolder/dist/assets")
        #expect(!containsArtifact(DevJunkScanner.scan(roots: [bare.root]), named: "dist"))

        let real = Tree()
        real.file("proj/package.json")
        real.dir("proj/dist/assets")
        #expect(containsArtifact(DevJunkScanner.scan(roots: [real.root]), named: "dist"))
    }

    @Test func targetRequiresSiblingCargoToml() {
        let noCargo = Tree()
        noCargo.file("proj/package.json")
        noCargo.dir("proj/target/debug")
        #expect(!containsArtifact(DevJunkScanner.scan(roots: [noCargo.root]), named: "target"))

        let rust = Tree()
        rust.file("proj/Cargo.toml")
        rust.dir("proj/target/debug")
        #expect(containsArtifact(DevJunkScanner.scan(roots: [rust.root]), named: "target"))
    }

    @Test func podsRequiresSiblingPodfile() {
        let noPodfile = Tree()
        noPodfile.file("proj/package.json")
        noPodfile.dir("proj/Pods/Alamofire")
        #expect(!containsArtifact(DevJunkScanner.scan(roots: [noPodfile.root]), named: "Pods"))

        let withPodfile = Tree()
        withPodfile.file("proj/Podfile")
        withPodfile.dir("proj/Pods/Alamofire")
        #expect(containsArtifact(DevJunkScanner.scan(roots: [withPodfile.root]), named: "Pods"))
    }

    @Test func symlinkNamedNodeModulesIsSkipped() throws {
        let tree = Tree()
        tree.file("proj/package.json")
        let realTarget = tree.dir("elsewhere/actualdeps")
        try FileManager.default.createSymbolicLink(
            at: tree.root.appendingPathComponent("proj/node_modules"),
            withDestinationURL: realTarget)

        let projects = DevJunkScanner.scan(roots: [tree.root])

        #expect(!artifactURLs(projects).contains { $0.path.contains("proj/node_modules") })
    }

    @Test func nestedArtifactIsDedupedToOutermost() {
        let tree = Tree()
        tree.file("proj/package.json")
        tree.dir("proj/node_modules/somepkg/android/build")
        let projects = DevJunkScanner.scan(roots: [tree.root])
        let urls = artifactURLs(projects)
        #expect(urls.contains { $0.lastPathComponent == "node_modules" })

        #expect(!urls.contains { $0.path.contains("node_modules/somepkg/android/build") })
        #expect(urls.filter { $0.path.contains("proj/node_modules") }.count == 1)
    }

    @Test func monorepoAttributesToNearestProject() {
        let tree = Tree()
        tree.file("mono/package.json")
        tree.file("mono/apps/web/package.json")
        tree.dir("mono/apps/web/node_modules/react")

        let projects = DevJunkScanner.scan(roots: [tree.root])
        let owner = projects.first { project in
            project.artifacts.contains { $0.kindName == "node_modules" }
        }
        let web = tree.root.appendingPathComponent("mono/apps/web").standardizedFileURL
        #expect(owner?.root.standardizedFileURL == web)
    }

    @Test func cacheDirTagIsFoundOnlyWithCorrectSignature() {
        let good = Tree()
        good.file("proj/package.json")
        good.dir("proj/somecache")
        good.file("proj/somecache/CACHEDIR.TAG",
                  "Signature: 8a477f597d28d172789f06886806bc55\n# tagged cache")
        #expect(containsArtifact(DevJunkScanner.scan(roots: [good.root]), named: "somecache"))

        let bad = Tree()
        bad.file("proj/package.json")
        bad.dir("proj/somecache")
        bad.file("proj/somecache/CACHEDIR.TAG", "Signature: deadbeef not the real one")
        #expect(!containsArtifact(DevJunkScanner.scan(roots: [bad.root]), named: "somecache"))
    }

    @Test func isDeletableArtifactRejectsUnsafeInputs() {
        let tree = Tree()
        tree.file("proj/package.json")
        let nodeModules = tree.dir("proj/node_modules")
        tree.dir("proj/src")
        tree.file("proj/loose.txt")
        let roots = [tree.root]

        #expect(DevJunkScanner.isDeletableArtifact(nodeModules, roots: roots))

        #expect(!DevJunkScanner.isDeletableArtifact(
            URL(fileURLWithPath: "/tmp/other/node_modules"), roots: roots))

        #expect(!DevJunkScanner.isDeletableArtifact(
            URL(fileURLWithPath: "/System/Library/node_modules"), roots: roots))

        #expect(!DevJunkScanner.isDeletableArtifact(
            tree.root.appendingPathComponent("proj/../../etc/node_modules"), roots: roots))

        #expect(!DevJunkScanner.isDeletableArtifact(
            tree.root.appendingPathComponent("proj/loose.txt"), roots: roots))

        #expect(!DevJunkScanner.isDeletableArtifact(tree.root, roots: roots))

        #expect(!DevJunkScanner.isDeletableArtifact(
            tree.root.appendingPathComponent("proj/src"), roots: roots))
    }

    @Test func isDeletableArtifactRequiresProjectAncestorForNameAllowlist() {
        let noIndicator = Tree()
        let orphan = noIndicator.dir("misc/node_modules")
        #expect(!DevJunkScanner.isDeletableArtifact(orphan, roots: [noIndicator.root]))

        let withIndicator = Tree()
        withIndicator.file("proj/package.json")
        let owned = withIndicator.dir("proj/node_modules")
        #expect(DevJunkScanner.isDeletableArtifact(owned, roots: [withIndicator.root]))

        let nested = Tree()
        nested.dir("repo/.git")
        nested.dir("repo/sub/dist")
        #expect(!DevJunkScanner.isDeletableArtifact(
            nested.root.appendingPathComponent("repo/sub/dist"), roots: [nested.root]))
    }

    @Test func rejectsArtifactThroughSymlinkedIntermediate() throws {
        let fm = FileManager.default
        let tree = Tree()

        tree.file("proj/package.json")
        let real = tree.dir("proj/node_modules")
        #expect(DevJunkScanner.isDeletableArtifact(real, roots: [tree.root]))

        let outside = fm.temporaryDirectory
            .appendingPathComponent("vitals-devjunk-outside-\(UUID().uuidString)", isDirectory: true)
        try fm.createDirectory(at: outside.appendingPathComponent("node_modules"),
                               withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: outside) }

        let link = tree.root.appendingPathComponent("link")
        try fm.createSymbolicLink(at: link, withDestinationURL: outside)
        let smuggled = link.appendingPathComponent("node_modules")
        #expect(!DevJunkScanner.isDeletableArtifact(smuggled, roots: [tree.root]))
    }

    @Test func deleteRemovesArtifactAndCreditsMeasuredBytes() {
        let tree = Tree()
        tree.file("proj/package.json")
        tree.file("proj/node_modules/pkg/a.js", String(repeating: "x", count: 500))
        tree.file("proj/node_modules/pkg/b.js", String(repeating: "y", count: 300))

        var projects = DevJunkScanner.scan(roots: [tree.root])
        projects = projects.map(DevJunkScanner.measured)
        let artifacts = projects.flatMap(\.artifacts)
        #expect(artifacts.count == 1)
        let expectedBytes = artifacts[0].sizeBytes
        #expect(expectedBytes > 0)

        let result = DevJunkScanner.delete(artifacts, roots: [tree.root])
        #expect(result.failures.isEmpty)
        #expect(result.freedBytes == expectedBytes)
        #expect(!FileManager.default.fileExists(atPath: artifacts[0].url.path))
    }

    @Test func deleteRefusesSmuggledNonAllowlistedPath() {
        let tree = Tree()
        tree.file("proj/package.json")
        let source = tree.dir("proj/src")
        tree.file("proj/src/index.js")

        let smuggled = DevJunkScanner.Artifact(
            url: source, kindName: "src", sizeBytes: 999, modified: nil)
        let result = DevJunkScanner.delete([smuggled], roots: [tree.root])
        #expect(result.freedBytes == 0)
        #expect(result.failures.count == 1)
        #expect(FileManager.default.fileExists(atPath: source.path))
    }

    @Test func hiddenDirsAreSkippedExceptAllowlistedCaches() {
        let tree = Tree()
        tree.file("proj/package.json")
        tree.dir("proj/.cache/blobs")
        tree.dir("proj/.next/server")
        let projects = DevJunkScanner.scan(roots: [tree.root])
        #expect(!containsArtifact(projects, named: ".cache"))
        #expect(containsArtifact(projects, named: ".next"))
    }

    @Test func artifactBeyondDepthLimitIsNotFound() {
        let tree = Tree()
        tree.file("package.json")

        tree.dir("l1/l2/l3/l4/l5/l6/l7/node_modules")
        let projects = DevJunkScanner.scan(roots: [tree.root])
        #expect(!containsArtifact(projects, named: "node_modules"))
    }

    @Test func defaultRootsReturnsExistingNonSymlinkDirs() throws {
        let fm = FileManager.default
        let home = fm.temporaryDirectory.appendingPathComponent("vitals-home-\(UUID().uuidString)", isDirectory: true)
        defer { try? fm.removeItem(at: home) }
        try fm.createDirectory(at: home.appendingPathComponent("Code"), withIntermediateDirectories: true)
        try fm.createDirectory(at: home.appendingPathComponent("Documents"), withIntermediateDirectories: true)

        try fm.createSymbolicLink(at: home.appendingPathComponent("Developer"),
                                  withDestinationURL: home.appendingPathComponent("Code"))

        let roots = DevJunkScanner.defaultRoots(home: home).map(\.lastPathComponent)
        #expect(roots.contains("Code"))
        #expect(roots.contains("Documents"))
        #expect(!roots.contains("Developer"))
        #expect(!roots.contains("Projects"))
    }
}
