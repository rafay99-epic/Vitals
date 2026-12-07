import Foundation

package struct Mole: Sendable {
    package enum Command: Sendable, Equatable {
        case cleanPreview

        case clean

        case listApps

        case uninstallPreview([String])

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

    package var environment: [String: String] {
        ["HOME": home, "PATH": Self.path, "USER": user, "LOGNAME": user]
    }

    package var cleanPreviewFile: URL {
        URL(fileURLWithPath: home).appendingPathComponent(".config/mole/clean-list.txt")
    }

    package func run(_ command: Command) async throws(MoleError) -> MoleOutput {
        if case let .uninstallPreview(names) = command {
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

    package func shellCommand(for command: Command) -> String {
        let env = environment.sorted { $0.key < $1.key }.map { "\($0.key)=\(Self.quote($0.value))" }
        let argv = ["/bin/bash", mole.entryScript.path] + command.arguments
        return (["/usr/bin/env", "-i"] + env + argv.map(Self.quote)).joined(separator: " ")
    }

    package func cleanPlan() async throws(MoleError) -> CleanPlan {
        let started = Date()
        let output = try await run(.cleanPreview)
        guard output.exitCode == 0 else { throw .failed(exitCode: output.exitCode, stderr: output.stderr) }
        let file = cleanPreviewFile

        let modified = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        guard let modified, modified >= started.addingTimeInterval(-1),
              let text = try? String(contentsOf: file, encoding: .utf8)
        else { throw .previewMissing(path: file.path) }
        return try MoleParser.cleanPlan(text)
    }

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

    package func uninstallPlan(for names: [String]) async throws(MoleError) -> UninstallPlan {
        try Self.uninstallPlan(from: try await run(.uninstallPreview(names)), home: home)
    }

    package func history(limit: Int = 50) async throws(MoleError) -> MoleHistory {
        let output = try await run(.history(limit: limit))
        guard output.exitCode == 0 else { throw .failed(exitCode: output.exitCode, stderr: output.stderr) }
        return try MoleParser.history(output.stdout)
    }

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
