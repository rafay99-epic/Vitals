import Foundation
import NitroModules
import Photos
import UIKit
import UniformTypeIdentifiers

/// What this iPhone shares while Vitals is open: PhotoKit photos and screenshots, and folders the
/// person picked once in Files (kept as security-scoped bookmarks).
final class HybridVitalsShareIos: HybridVitalsShareIosSpec {
  private var picker: FolderPicker?

  func photosAccess() throws -> Promise<PhotosAccess> {
    Promise.resolved(withResult: SharedPhotos.access())
  }

  func askPhotos() throws -> Promise<PhotosAccess> {
    let promise = Promise<PhotosAccess>()
    PHPhotoLibrary.requestAuthorization(for: .readWrite) { _ in promise.resolve(withResult: SharedPhotos.access()) }
    return promise
  }

  func photos(kind: PhotosKind, offset: Double, limit: Double) throws -> Promise<PhotosPage> {
    Promise.async { SharedPhotos.page(kind: kind, offset: Int(offset), limit: Int(limit)) }
  }

  func thumbnail(path: String, px: Double) throws -> Promise<String?> {
    let promise = Promise<String?>()
    Thumbnails.make(path: path, px: CGFloat(px)) { promise.resolve(withResult: $0) }
    return promise
  }

  func exportPhoto(path: String) throws -> Promise<ExportedPhoto> {
    let promise = Promise<ExportedPhoto>()
    SharedPhotos.export(path: path) { result in
      switch result {
      case let .success(file): promise.resolve(withResult: file)
      case let .failure(error): promise.reject(withError: error)
      }
    }
    return promise
  }

  func folders() throws -> Promise<[SharedFolder]> {
    Promise.async { SharedFolders.all() }
  }

  func removeFolder(id: String) throws -> Promise<Void> {
    Promise.async { SharedFolders.remove(id: id) }
  }

  func pickFolder(role: FolderRole) throws -> Promise<SharedFolder?> {
    let promise = Promise<SharedFolder?>()
    DispatchQueue.main.async {
      guard let presenter = Self.topController() else {
        return promise.reject(withError: ShareError.noWindow)
      }
      let picker = FolderPicker { url in
        self.picker = nil
        guard let url else { return promise.resolve(withResult: nil) }
        do {
          promise.resolve(withResult: try SharedFolders.add(url: url, role: role))
        } catch {
          promise.reject(withError: error)
        }
      }
      self.picker = picker
      let controller = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
      controller.delegate = picker
      controller.allowsMultipleSelection = false
      presenter.present(controller, animated: true)
    }
    return promise
  }

  /// The controller on top of the key window, so the picker shows over whatever is presented.
  private static func topController() -> UIViewController? {
    let window = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).first(where: \.isKeyWindow)
    var top = window?.rootViewController
    while let presented = top?.presentedViewController { top = presented }
    return top
  }
}

private enum ShareError: LocalizedError {
  case noWindow

  var errorDescription: String? { "Nothing to show the folder picker over" }
}
