import Foundation
import NitroModules

/// Folder listings, file reads and PDF pages, each on a background task.
final class HybridVitalsFiles: HybridVitalsFilesSpec {
  func list(path: String) throws -> Promise<NativeListing> {
    Promise.async { try LocalFiles.list(path: path) }
  }

  func readChunk(path: String, offset: Double, length: Double) throws -> Promise<NativeChunk> {
    Promise.async { try LocalFiles.readChunk(path: path, offset: offset, length: Int(length)) }
  }

  func pdfPages(path: String) throws -> Promise<[Double]> {
    Promise.async { try PdfPages.pages(path: path) }
  }

  func pdfPage(path: String, index: Double, width: Double) throws -> Promise<String> {
    Promise.async { try PdfPages.page(path: path, index: Int(index), width: Int(width)) }
  }

  func pdfClose() throws -> Promise<Void> {
    Promise.async { PdfPages.close() }
  }
}
