import Foundation
import NitroModules
import QuickLook
import Tailnet
import UIKit

/// File transfers: uploads go to iOS's background uploader (or the Go engine), downloads to the Go engine.
final class HybridVitalsDrop: HybridVitalsDropSpec {
  private var preview: DropPreview?

  var canInstallApps: Bool { false }

  var uploadSlots: Double { 32 }

  func listen(
    onProgress: @escaping (String, Double, Double, TransferRoute) -> Void,
    onDone: @escaping (String, String, String?) -> Void,
    onError: @escaping (String, String, Bool) -> Void,
    onActivityToken: @escaping (String, String) -> Void
  ) throws {
    // DropCenter and BackgroundUploads report as dictionaries; this is the one place they become typed calls.
    let emit: ([String: Any?]) -> Void = { body in
      guard let job = body["job"] as? String else { return }
      switch body["type"] as? String {
      case "progress":
        let route: TransferRoute = body["route"] as? String == "lan" ? .lan : .tailnet
        onProgress(job, Self.number(body["done"]), Self.number(body["total"]), route)
      case "done":
        onDone(job, body["sha256"] as? String ?? "", body["uri"] as? String)
      case "error":
        onError(job, body["message"] as? String ?? "Transfer failed", body["retryable"] as? Bool ?? false)
      default:
        break
      }
    }
    DropCenter.shared.emit = emit
    BackgroundUploads.shared.attach(emit)
    TransferActivity.onToken { dropId, token in onActivityToken(dropId, token) }
  }

  func summarize(summary: DropSummary) throws {
    BackgroundUploads.shared.summarize(summary)
  }

  func upload(job: String) throws -> Promise<Void> {
    Promise.async { try BackgroundUploads.shared.upload(job) }
  }

  func download(job: String) throws -> Promise<Void> {
    Promise.async { try DropCenter.shared.download(job) }
  }

  func cancel(job: String) throws -> Promise<Void> {
    Promise.async {
      BackgroundUploads.shared.cancel(job)
      TailnetDropCancel(job)
    }
  }

  func installApk(uri: String) throws -> Promise<Void> {
    Promise.rejected(withError: RuntimeError.error(withMessage: "Apps can't be installed on iOS"))
  }

  func openFile(uri: String, mime: String?) throws -> Promise<Void> {
    guard let url = URL(string: uri), url.isFileURL else {
      return Promise.rejected(withError: RuntimeError.error(withMessage: "Not a file"))
    }
    let promise = Promise<Void>()
    DispatchQueue.main.async {
      guard let presenter = Self.topController() else {
        return promise.reject(withError: RuntimeError.error(withMessage: "Nothing to show the file over"))
      }
      let preview = DropPreview(url: url)
      self.preview = preview
      let controller = QLPreviewController()
      controller.dataSource = preview
      presenter.present(controller, animated: true)
      promise.resolve(withResult: ())
    }
    return promise
  }

  private static func number(_ value: Any?) -> Double {
    (value as? NSNumber)?.doubleValue ?? 0
  }

  /// The controller on top of the key window, so the preview shows over whatever is presented.
  private static func topController() -> UIViewController? {
    let window = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).first(where: \.isKeyWindow)
    var top = window?.rootViewController
    while let presented = top?.presentedViewController { top = presented }
    return top
  }
}
