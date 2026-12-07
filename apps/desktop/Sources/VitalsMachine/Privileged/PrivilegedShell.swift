import Foundation

package enum PrivilegedShell {
    package struct AdminError: Error {
        package let message: String

        package let cancelled: Bool

        package init(message: String, cancelled: Bool) {
            self.message = message
            self.cancelled = cancelled
        }
    }

    package nonisolated static func runAsAdmin(_ shellScript: String, prompt: String) async throws {
        let scriptPath = NSTemporaryDirectory() + "vitals-priv-\(UUID().uuidString).sh"
        try shellScript.write(toFile: scriptPath, atomically: true, encoding: .utf8)
        defer { try? FileManager.default.removeItem(atPath: scriptPath) }

        let appleScript = "do shell script \"/bin/sh '\(scriptPath)'\" with administrator privileges with prompt \"\(prompt)\""

        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            DispatchQueue.global(qos: .userInitiated).async {
                let process = Process()
                process.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
                process.arguments = ["-e", appleScript]
                let stderr = Pipe()
                process.standardOutput = FileHandle.nullDevice
                process.standardError = stderr
                do {
                    try process.run()
                } catch {
                    continuation.resume(throwing: AdminError(message: error.localizedDescription, cancelled: false))
                    return
                }
                process.waitUntilExit()
                if process.terminationStatus == 0 {
                    continuation.resume()
                    return
                }
                let output = String(data: stderr.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
                let cancelled = output.contains("-128")
                let trimmed = output.trimmingCharacters(in: .whitespacesAndNewlines)
                continuation.resume(throwing: AdminError(
                    message: trimmed.isEmpty ? "Helper command failed." : trimmed,
                    cancelled: cancelled
                ))
            }
        }
    }
}
