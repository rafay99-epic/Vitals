import Foundation

package enum DiskCategoryID: String, Codable, CaseIterable, Sendable {
    case applications, documents, developer, downloads, photos, mail, caches, system, other
}

package struct WireDiskItem: Codable, Equatable, Sendable {
    package let name: String
    package let bytes: Double
    @Nullable package var note: String?

    package init(name: String, bytes: Double, note: String? = nil) {
        self.name = name
        self.bytes = bytes
        self.note = note
    }
}

package struct WireDiskCategory: Codable, Equatable, Sendable {
    package let id: DiskCategoryID
    @Nullable package var bytes: Double?
    package var items: [WireDiskItem]
    package var unreadable: [String]

    package init(id: DiskCategoryID, bytes: Double? = nil, items: [WireDiskItem] = [], unreadable: [String] = []) {
        self.id = id
        self.bytes = bytes
        self.items = items
        self.unreadable = unreadable
    }
}

package struct WireDiskSizing: Codable, Equatable, Sendable {
    package let startedAt: Int64
    package var done: Int
    package let total: Int

    package init(startedAt: Int64, done: Int, total: Int) {
        self.startedAt = startedAt
        self.done = done
        self.total = total
    }
}

package struct WireDiskReport: Codable, Equatable, Sendable {
    @Nullable package var sizedAt: Int64?
    @Nullable package var sizing: WireDiskSizing?
    @Nullable package var freeBytes: Double?
    @Nullable package var totalBytes: Double?
    package var categories: [WireDiskCategory]

    package init(sizedAt: Int64? = nil, sizing: WireDiskSizing? = nil, freeBytes: Double? = nil, totalBytes: Double? = nil, categories: [WireDiskCategory]) {
        self.sizedAt = sizedAt
        self.sizing = sizing
        self.freeBytes = freeBytes
        self.totalBytes = totalBytes
        self.categories = categories
    }
}
