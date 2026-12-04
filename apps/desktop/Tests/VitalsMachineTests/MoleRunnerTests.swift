import Foundation
import Testing
@testable import VitalsMachine

/// The vendored copy in Resources/Mole.
private let vendored = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    .appendingPathComponent("Resources/Mole")

private func scratch() throws -> URL {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent("VitalsMoleTests-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
}

/// A private copy of the vendored Mole that a test may tamper with.
private func moleCopy() throws -> URL {
    let copy = try scratch().appendingPathComponent("Mole")
    try FileManager.default.copyItem(at: vendored, to: copy)
    return copy
}

@Suite struct Manifest {
    @Test func theVendoredCopyVerifies() throws {
        let mole = try MoleManifest.verify(vendored)
        #expect(mole.version == "V1.75.0")
        #expect(FileManager.default.isExecutableFile(atPath: mole.entryScript.path))
    }

    @Test func aChangedFileFails() throws {
        let copy = try moleCopy()
        let file = copy.appendingPathComponent("lib/core/base.sh")
        try (String(contentsOf: file, encoding: .utf8) + "\n# tampered\n").write(to: file, atomically: true, encoding: .utf8)
        #expect(throws: MoleError.manifestMismatch(missing: [], extra: [], changed: ["lib/core/base.sh"])) {
            try MoleManifest.verify(copy)
        }
    }

    @Test func aMissingFileFails() throws {
        let copy = try moleCopy()
        try FileManager.default.removeItem(at: copy.appendingPathComponent("bin/clean.sh"))
        #expect(throws: MoleError.manifestMismatch(missing: ["bin/clean.sh"], extra: [], changed: [])) {
            try MoleManifest.verify(copy)
        }
    }

    @Test func anExtraFileOrSymlinkFails() throws {
        let copy = try moleCopy()
        try Data("x".utf8).write(to: copy.appendingPathComponent("bin/.hidden"))
        try FileManager.default.createSymbolicLink(
            at: copy.appendingPathComponent("lib/link.sh"),
            withDestinationURL: copy.appendingPathComponent("lib/core/base.sh")
        )
        #expect(throws: MoleError.manifestMismatch(missing: [], extra: ["bin/.hidden", "lib/link.sh"], changed: [])) {
            try MoleManifest.verify(copy)
        }
    }

    @Test func aTamperedManifestFails() throws {
        let copy = try moleCopy()
        let manifest = copy.appendingPathComponent(MoleManifest.fileName)
        try (String(contentsOf: manifest, encoding: .utf8) + "not a hash line\n").write(to: manifest, atomically: true, encoding: .utf8)
        #expect { try MoleManifest.verify(copy) } throws: { error in
            if case MoleError.manifestMalformed = error { true } else { false }
        }
        let missing = try scratch()
        #expect(throws: MoleError.manifestUnreadable(path: missing.resolvingSymlinksInPath().appendingPathComponent(MoleManifest.fileName).path)) {
            try MoleManifest.verify(missing)
        }
    }

    @Test func manifestPathsCannotEscapeTheDirectory() {
        let hash = String(repeating: "a", count: 64)
        #expect(throws: MoleError.self) { try MoleManifest.parse("\(hash)  ../evil\n") }
        #expect(throws: MoleError.self) { try MoleManifest.parse("\(hash)  /etc/passwd\n") }
        #expect(throws: MoleError.self) { try MoleManifest.parse("\(hash)  a\n\(hash)  a\n") }
    }
}

@Suite struct ExitCodes {
    private let home = "/Users/test"

    @Test func dryRunPlanIsExitZero() throws {
        let output = MoleOutput(exitCode: 0, stdout: try fixture("uninstall-dry-run.txt"), stderr: "")
        #expect(try Mole.uninstallPlan(from: output, home: home).apps.count == 2)
    }

    @Test func noMatchIsExitOne() {
        let output = MoleOutput(
            exitCode: 1,
            stdout: "○ DRY RUN MODE, No app files or settings will be modified\n\nNo matching applications found.\n",
            stderr: ""
        )
        #expect(throws: MoleError.noMatchingApps) { try Mole.uninstallPlan(from: output, home: home) }
    }

    @Test func refusedIsExitOneWithTheTerminalError() {
        let output = MoleOutput(
            exitCode: 1, stdout: "",
            stderr: "\u{1B}[0;33m☻\u{1B}[0m Uninstall confirmation needs an interactive terminal; no apps were removed.\n"
        )
        #expect(throws: MoleError.uninstallRefused) { try Mole.uninstallPlan(from: output, home: home) }
    }

    @Test func anythingElseIsAFailure() {
        let output = MoleOutput(exitCode: 4, stdout: "", stderr: "boom")
        #expect(throws: MoleError.failed(exitCode: 4, stderr: "boom")) { try Mole.uninstallPlan(from: output, home: home) }
    }
}

@Suite struct Running {
    @Test func stdinIsDevNullAndTheEnvironmentIsExactlyWhatWasGiven() async throws {
        let env = try await GroupProcess.run(
            executable: "/usr/bin/env", arguments: [],
            environment: ["HOME": "/Users/test", "PATH": Mole.path],
            timeout: .seconds(10)
        )
        #expect(env == MoleOutput(exitCode: 0, stdout: "HOME=/Users/test\nPATH=\(Mole.path)\n", stderr: ""))

        // No TTY, and `cat` returns at once because stdin is /dev/null.
        let shell = try await GroupProcess.run(
            executable: "/bin/sh",
            arguments: ["-c", "[ -t 0 ] && echo tty; cat; pwd; echo err >&2; exit 3"],
            environment: ["PATH": Mole.path],
            timeout: .seconds(10)
        )
        #expect(shell == MoleOutput(exitCode: 3, stdout: "/\n", stderr: "err\n"))
    }

    @Test func timeoutKillsTheWholeProcessGroup() async throws {
        let marker = try scratch().appendingPathComponent("child.pid")
        let started = Date()
        await #expect(throws: MoleError.timedOut(seconds: 1)) {
            try await GroupProcess.run(
                executable: "/bin/sh",
                arguments: ["-c", "/bin/sleep 60 & echo $! > '\(marker.path)'; wait"],
                environment: ["PATH": Mole.path],
                timeout: .seconds(1)
            )
        }
        #expect(Date().timeIntervalSince(started) < 10)
        let child = try #require(pid_t(String(contentsOf: marker, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)))
        #expect(kill(child, 0) == -1 && errno == ESRCH)
    }

    @Test func cancellationKillsTheWholeProcessGroup() async throws {
        let marker = try scratch().appendingPathComponent("child.pid")
        let task = Task {
            try await GroupProcess.run(
                executable: "/bin/sh",
                arguments: ["-c", "/bin/sleep 60 & echo $! > '\(marker.path)'; wait"],
                environment: ["PATH": Mole.path],
                timeout: .seconds(60)
            )
        }
        while !FileManager.default.fileExists(atPath: marker.path) { try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(100))
        task.cancel()
        await #expect(throws: MoleError.cancelled) { try await task.value }
        let child = try #require(pid_t(String(contentsOf: marker, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)))
        #expect(kill(child, 0) == -1 && errno == ESRCH)
    }

    @Test func commandsAndTheirExactCommandLine() throws {
        let mole = Mole(try MoleManifest.verify(vendored), home: "/Users/test", user: "test")
        #expect(Mole.Command.uninstallPreview(["A B", "C"]).arguments == ["uninstall", "--dry-run", "A B", "C"])
        #expect(mole.shellCommand(for: .cleanPreview) == "/usr/bin/env -i HOME='/Users/test' LOGNAME='test' PATH='\(Mole.path)' USER='test' "
            + "'/bin/bash' '\(mole.mole.entryScript.path)' 'clean' '--dry-run'")
        #expect(Mole.quote("it's") == "'it'\\''s'")
    }

    @Test func appNamesThatLookLikeFlagsAreRefused() async throws {
        let mole = Mole(try MoleManifest.verify(vendored), home: "/Users/test", user: "test")
        await #expect(throws: MoleError.invalidAppName("--permanent")) {
            try await mole.uninstallPlan(for: ["Safe", "--permanent"])
        }
        await #expect(throws: MoleError.invalidAppName("")) { try await mole.uninstallPlan(for: []) }
    }

    /// End to end through the real vendored Mole, read-only: `history --json`
    /// over an empty home has no logs to read and writes nothing.
    @Test func realMoleHistoryOverAnEmptyHome() async throws {
        let home = try scratch()
        let mole = Mole(try MoleManifest.verify(vendored), home: home.path, user: NSUserName(), timeout: .seconds(60))
        let history = try await mole.history(limit: 5)
        #expect(history == MoleHistory(sessions: [], deletions: []))
    }
}
