import Foundation

/// Runs the vendored Mole as the current user, never as root and never with a
/// terminal. Only the commands in `Command` exist, so `update`, `remove` and
/// every interactive flow are unreachable from here.
///
/// Root: Mole 1.75.0 refuses EUID 0 (`mole` and every `bin/*.sh` exit 1 with
/// "Run Mole without sudo"). Its system-level clean runs only when `sudo -n`
/// already works for the invoking user. So there is no root command line to
/// hand to an admin prompt; `shellCommand(for:)` gives the exact user-level one.
package struct Mole: Sendable {
    package enum Command: Sendable, Equatable {
        /// `clean --dry-run`: writes `~/.config/mole/clean-list.txt`, deletes nothing.
        case cleanPreview
        /// `clean`: the real thing. User level only; Mole skips the system level
        /// without a sudo session, which this runner never provides.
        case clean
        /// `uninstall --list`: JSON of installed apps.
        case listApps
        /// `uninstall --dry-run <names…>`: prints the removal plan, removes nothing.
        case uninstallPreview([String])
        /// `history --json --limit <n>` (Mole clamps n to 1…200).
        case history(limit: Int)

        package var arguments: [String] {
            switch self {
            case .cleanPreview: ["clean", "--dry-run"]
            case .clean: ["clean"]
            case .listApps: ["uninstall", "--list"]
            case let .uninstallPreview(names): ["uninstall", "--dry-run"] + names
            case let .history(limit): ["history", "--json", "--limit", String(limit)]
            }
        }
    }

    /// System directories only. Tool caches whose owner command lives elsewhere
    /// (brew, npm, docker…) are then skipped by preview and real run alike, so
    /// the preview stays the whole story.
    package static let path = "/usr/bin:/bin:/usr/sbin:/sbin"

    package let mole: VerifiedMole
    package let home: String
    package let user: String
    package let timeout: Duration

    package init(
        _ mole: VerifiedMole,
        home: String = NSHomeDirectory(),
        user: String = NSUserName(),
        timeout: Duration = .seconds(900)
    ) {
        self.mole = mole
        self.home = home
        self.user = user
        self.timeout = timeout
    }

    /// The whole environment Mole sees. Nothing is inherited, so no `MOLE_*`,
    /// `SUDO_*` or `MO_DEBUG` from the app's own environment can change its behavior.
    package var environment: [String: String] {
        ["HOME": home, "PATH": Self.path, "USER": user, "LOGNAME": user]
    }

    /// Where `clean --dry-run` writes its item list.
    package var cleanPreviewFile: URL {
        URL(fileURLWithPath: home).appendingPathComponent(".config/mole/clean-list.txt")
    }

    /// Runs one command and returns whatever it printed, whatever the exit code.
    package func run(_ command: Command) async throws(MoleError) -> MoleOutput {
        if case let .uninstallPreview(names) = command {
            // Mole reads anything starting with "-" as a flag (and has no "--").
            if names.isEmpty { throw .invalidAppName("") }
            if let bad = names.first(where: { $0.isEmpty || $0.hasPrefix("-") }) { throw .invalidAppName(bad) }
        }
        return try await GroupProcess.run(
            executable: "/bin/bash",
            arguments: [mole.entryScript.path] + command.arguments,
            environment: environment,
            timeout: timeout
        )
    }

    /// The exact command line `run` executes, shell-quoted, with its environment.
    package func shellCommand(for command: Command) -> String {
        let env = environment.sorted { $0.key < $1.key }.map { "\($0.key)=\(Self.quote($0.value))" }
        let argv = ["/bin/bash", mole.entryScript.path] + command.arguments
        return (["/usr/bin/env", "-i"] + env + argv.map(Self.quote)).joined(separator: " ")
    }

    // MARK: Typed commands

    /// Runs `clean --dry-run` and parses the item list it wrote.
    package func cleanPlan() async throws(MoleError) -> CleanPlan {
        let started = Date()
        let output = try await run(.cleanPreview)
        guard output.exitCode == 0 else { throw .failed(exitCode: output.exitCode, stderr: output.stderr) }
        let file = cleanPreviewFile
        // A file from an earlier run is not this run's plan.
        let modified = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        guard let modified, modified >= started.addingTimeInterval(-1),
              let text = try? String(contentsOf: file, encoding: .utf8)
        else { throw .previewMissing(path: file.path) }
        return try MoleParser.cleanPlan(text)
    }

    /// Runs the real user-level clean. Check `history` afterwards for what went.
    package func clean() async throws(MoleError) -> MoleOutput {
        let output = try await run(.clean)
        guard output.exitCode == 0 else { throw .failed(exitCode: output.exitCode, stderr: output.stderr) }
        return output
    }

    package func installedApps() async throws(MoleError) -> [MoleApp] {
        let output = try await run(.listApps)
        guard output.exitCode == 0 else { throw .failed(exitCode: output.exitCode, stderr: output.stderr) }
        return try MoleParser.apps(output.stdout)
    }

    /// Asks Mole what uninstalling `names` would remove. Removes nothing.
    package func uninstallPlan(for names: [String]) async throws(MoleError) -> UninstallPlan {
        try Self.uninstallPlan(from: try await run(.uninstallPreview(names)), home: home)
    }

    package func history(limit: Int = 50) async throws(MoleError) -> MoleHistory {
        let output = try await run(.history(limit: limit))
        guard output.exitCode == 0 else { throw .failed(exitCode: output.exitCode, stderr: output.stderr) }
        return try MoleParser.history(output.stdout)
    }

    /// Maps an `uninstall --dry-run` result. Without a TTY Mole 1.75.0 exits 0
    /// after printing the plan and "Dry run complete…", and 1 for both "no
    /// matching applications" and a refused (non-dry-run) uninstall; its
    /// internal 4 and 3 never reach the exit code.
    package static func uninstallPlan(from output: MoleOutput, home: String) throws(MoleError) -> UninstallPlan {
        let stdout = MoleParser.stripANSI(output.stdout)
        let stderr = MoleParser.stripANSI(output.stderr)
        switch output.exitCode {
        case 0:
            return try MoleParser.uninstallPlan(output.stdout, home: home)
        case 1 where stdout.contains("No matching applications found."):
            throw .noMatchingApps
        case 1 where stderr.contains("Uninstall confirmation needs an interactive terminal"):
            throw .uninstallRefused
        default:
            throw .failed(exitCode: output.exitCode, stderr: output.stderr)
        }
    }

    static func quote(_ value: String) -> String {
        "'" + value.replacingOccurrences(of: "'", with: "'\\''") + "'"
    }
}
