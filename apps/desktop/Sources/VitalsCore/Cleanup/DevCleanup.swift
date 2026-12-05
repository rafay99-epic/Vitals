import Foundation
import VitalsMachine

package typealias DevDeleteResult = DevJunkScanner.DeleteResult

package enum DevCleanup {
    package enum Event: Sendable {
        case found([DevProject], roots: [URL])
        case measured([DevProject])
    }

    package static func scan(home: URL = FileManager.default.homeDirectoryForCurrentUser) -> AsyncStream<Event> {
        AsyncStream { continuation in
            let task = Task.detached(priority: .userInitiated) {
                let roots = DevJunkScanner.defaultRoots(home: home)
                var projects = DevJunkScanner.scan(roots: roots)
                guard !Task.isCancelled else { return continuation.finish() }
                continuation.yield(.found(projects, roots: roots))
                for index in projects.indices {
                    guard !Task.isCancelled else { return continuation.finish() }
                    projects[index] = DevJunkScanner.measured(projects[index])
                    continuation.yield(.measured(projects))
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    package static func delete(_ artifacts: [DevArtifact], roots: [URL]) async -> DevDeleteResult {
        await Task.detached(priority: .userInitiated) { DevJunkScanner.delete(artifacts, roots: roots) }.value
    }
}
