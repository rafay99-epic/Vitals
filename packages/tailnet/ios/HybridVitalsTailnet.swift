import Foundation
import NitroModules
import Tailnet

// gomobile exports Go errors as a trailing `NSError` out-parameter. Swift only turns that into `throws`
// for Objective-C methods, not these free functions, so each call checks the pointer itself.
/// Embedded Tailscale node (tsnet) that tunnels the app's Wi-Fi route to the Mac from anywhere.
final class HybridVitalsTailnet: HybridVitalsTailnetSpec {
  /// The node's state folder in Application Support. Its keys belong to this phone, so it stays out of iCloud backups.
  private func stateDir() throws -> URL {
    let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    var dir = support.appendingPathComponent("tailnet", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try dir.setResourceValues(values)
    return dir
  }

  func start(hostname: String) throws -> Promise<Void> {
    Promise.async {
      let dir = try self.stateDir()
      var error: NSError?
      TailnetStart(dir.path, hostname, &error)
      if let error { throw error }
    }
  }

  func state() throws -> Promise<String> {
    Promise.async { TailnetState() }
  }

  func login() throws -> Promise<Void> {
    Promise.async {
      var error: NSError?
      TailnetLogin(&error)
      if let error { throw error }
    }
  }

  // iOS netmon follows the routing socket itself; the event only makes it re-check now.
  func networkChanged() throws -> Promise<Void> {
    Promise.async { TailnetNetworkChanged("") }
  }

  func forward(target: String) throws -> Promise<Double> {
    Promise.async {
      var port = 0
      var error: NSError?
      TailnetForward(target, &port, &error)
      if let error { throw error }
      return Double(port)
    }
  }

  func stop() throws -> Promise<Void> {
    Promise.async { TailnetStop() }
  }

  func signOut() throws -> Promise<Void> {
    Promise.async {
      let dir = try self.stateDir()
      var error: NSError?
      TailnetSignOut(dir.path, &error)
      if let error { throw error }
    }
  }
}
