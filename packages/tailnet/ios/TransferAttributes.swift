import ActivityKit
import Foundation

// Shared by the app and the VitalsActivity widget extension; the config plugin copies this file into the extension.
enum TransferState: String, Codable, Hashable, Sendable {
  case moving, paused, offline, done, failed, cancelled
}

struct TransferAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable, Sendable {
    var title: String
    var files: Int
    var filesDone: Int
    var bytes: Int64
    var bytesDone: Int64
    var state: TransferState
    var updatedAt: Date
  }

  var dropId: String
}
