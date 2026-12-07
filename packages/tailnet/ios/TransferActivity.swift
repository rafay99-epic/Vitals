import ActivityKit
import Foundation

struct TransferSnapshot: Sendable {
  typealias State = TransferState

  let dropId: String
  let title: String
  let files: Int
  let filesDone: Int
  let bytes: Int64
  let bytesDone: Int64
  let state: State
  let updatedAt: Date

  fileprivate var content: ActivityContent<TransferAttributes.ContentState> {
    ActivityContent(
      state: .init(title: title, files: files, filesDone: filesDone, bytes: bytes, bytesDone: bytesDone, state: state, updatedAt: updatedAt),
      staleDate: updatedAt.addingTimeInterval(10 * 60)
    )
  }
}

/// The Lock Screen and Dynamic Island progress for each drop, one activity per dropId.
/// Callable from any thread: commands run one at a time, in the order they were sent.
enum TransferActivity {
  /// Hears each activity's push token (dropId, hex token), which the app hands to the Mac so it can push updates.
  static func onToken(_ listener: (@Sendable (String, String) -> Void)?) {
    tokens.set(listener)
    guard listener != nil else { return }
    // Activities from before a relaunch keep running; their token can still rotate.
    for activity in Activity<TransferAttributes>.activities where activity.activityState == .active || activity.activityState == .stale {
      watchTokens(activity)
    }
  }

  static func update(_ snapshot: TransferSnapshot) {
    commands.yield(.update(snapshot))
  }

  static func end(_ snapshot: TransferSnapshot) {
    commands.yield(.end(snapshot))
  }

  private enum Command: Sendable {
    case update(TransferSnapshot)
    case end(TransferSnapshot)
  }

  private static let commands: AsyncStream<Command>.Continuation = {
    var continuation: AsyncStream<Command>.Continuation!
    let stream = AsyncStream<Command> { continuation = $0 }
    Task.detached(priority: .utility) {
      for await command in stream { await apply(command) }
    }
    return continuation
  }()

  private final class Listener: @unchecked Sendable {
    private let lock = NSLock()
    private var listener: (@Sendable (String, String) -> Void)?

    func set(_ next: (@Sendable (String, String) -> Void)?) {
      lock.lock()
      listener = next
      lock.unlock()
    }

    func send(_ dropId: String, _ token: String) {
      lock.lock()
      let current = listener
      lock.unlock()
      current?(dropId, token)
    }
  }

  private static let tokens = Listener()

  private static func watchTokens(_ activity: Activity<TransferAttributes>) {
    let dropId = activity.attributes.dropId
    Task.detached(priority: .utility) {
      for await data in activity.pushTokenUpdates {
        tokens.send(dropId, data.map { String(format: "%02x", $0) }.joined())
      }
    }
  }

  private static func live(_ dropId: String) -> Activity<TransferAttributes>? {
    Activity<TransferAttributes>.activities.first {
      $0.attributes.dropId == dropId && ($0.activityState == .active || $0.activityState == .stale)
    }
  }

  private static func apply(_ command: Command) async {
    switch command {
    case .update(let snapshot):
      if let activity = live(snapshot.dropId) {
        await activity.update(snapshot.content)
      } else if ActivityAuthorizationInfo().areActivitiesEnabled {
        let attributes = TransferAttributes(dropId: snapshot.dropId)
        // A build without the push entitlement can't take a token; the activity still runs on local updates.
        if let activity = try? Activity.request(attributes: attributes, content: snapshot.content, pushType: .token) {
          watchTokens(activity)
        } else {
          _ = try? Activity.request(attributes: attributes, content: snapshot.content, pushType: nil)
        }
      }
    case .end(let snapshot):
      await live(snapshot.dropId)?.end(snapshot.content, dismissalPolicy: .after(.now.addingTimeInterval(5 * 60)))
    }
  }
}
