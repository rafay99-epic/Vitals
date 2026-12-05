import Foundation

package enum DropPeer: Equatable, Hashable, Sendable {
    case mac(name: String)
    case device(id: String, name: String)

    package var name: String {
        switch self {
        case let .mac(name), let .device(_, name): return name
        }
    }

    package var deviceId: String? {
        if case let .device(id, _) = self { return id }
        return nil
    }
}

extension DropPeer: Codable {
    private enum Keys: String, CodingKey { case _tag, name, deviceId }

    package init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let name = try c.decode(String.self, forKey: .name)
        switch try c.decode(String.self, forKey: ._tag) {
        case "Mac": self = .mac(name: name)
        case "Device": self = .device(id: try c.decode(String.self, forKey: .deviceId), name: name)
        case let other: throw DecodingError.dataCorruptedError(forKey: ._tag, in: c, debugDescription: "unknown peer \(other)")
        }
    }

    package func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        switch self {
        case let .mac(name):
            try c.encode("Mac", forKey: ._tag)
            try c.encode(name, forKey: .name)
        case let .device(id, name):
            try c.encode("Device", forKey: ._tag)
            try c.encode(id, forKey: .deviceId)
            try c.encode(name, forKey: .name)
        }
    }
}

package enum DropState: String, Codable, Sendable, CaseIterable {
    case asking, waiting, running, paused, done, failed, cancelled, declined

    package var isActive: Bool { self == .running || self == .paused }
    package var isFinished: Bool { [.done, .failed, .cancelled, .declined].contains(self) }
}

package enum DropRoute: String, Codable, Sendable {
    case lan, tailnet

    package var label: String { self == .lan ? "Wi-Fi" : "Tailscale" }
}

package struct DropFile: Codable, Equatable, Sendable {
    package let id: String
    package let name: String
    @Nullable package var path: String?
    package let size: Int
    @Nullable package var mime: String?
    @Nullable package var sha256: String?
    package let done: Int

    package init(id: String, name: String, path: String? = nil, size: Int, mime: String? = nil, sha256: String? = nil, done: Int) {
        self.id = id
        self.name = name
        self.path = path
        self.size = size
        self.mime = mime
        self.sha256 = sha256
        self.done = done
    }
}

package struct Drop: Codable, Equatable, Identifiable, Sendable {
    package let id: String
    package let from: DropPeer
    package let to: DropPeer
    package let files: [DropFile]
    package let bytes: Int
    package let done: Int
    package let state: DropState
    @Nullable package var route: DropRoute?
    package let createdAt: Int64
    package let updatedAt: Int64
    @Nullable package var error: String?

    package var isOutgoing: Bool { if case .mac = from { return true } else { return false } }
    package var phone: DropPeer { isOutgoing ? to : from }
    package var fraction: Double { bytes > 0 ? min(1, Double(done) / Double(bytes)) : (state == .done ? 1 : 0) }
    package var percent: Int { Int((fraction * 100).rounded(.down)) }
    package var updated: Date { Date(timeIntervalSince1970: TimeInterval(updatedAt) / 1000) }

    package init(id: String, from: DropPeer, to: DropPeer, files: [DropFile], bytes: Int, done: Int, state: DropState, route: DropRoute? = nil, createdAt: Int64, updatedAt: Int64, error: String? = nil) {
        self.id = id
        self.from = from
        self.to = to
        self.files = files
        self.bytes = bytes
        self.done = done
        self.state = state
        self.route = route
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.error = error
    }
}

package struct DropPolicy: Codable, Equatable, Sendable {
    package let autoAccept: Bool
    package let askWeb: Bool
    package let maxBytes: Int

    package init(autoAccept: Bool, askWeb: Bool, maxBytes: Int) {
        self.autoAccept = autoAccept
        self.askWeb = askWeb
        self.maxBytes = maxBytes
    }
}

package struct MacDropFile: Codable, Equatable, Sendable {
    package let name: String
    @Nullable package var path: String?
    package let size: Int
    @Nullable package var mime: String?
    package let origin: String

    package init(name: String, path: String? = nil, size: Int, mime: String? = nil, origin: String) {
        self.name = name
        self.path = path
        self.size = size
        self.mime = mime
        self.origin = origin
    }
}

package struct ReceivedDropFile: Codable, Equatable, Sendable {
    package let stored: String
    package let name: String
    @Nullable package var path: String?
    package let size: Int

    package init(stored: String, name: String, path: String? = nil, size: Int) {
        self.stored = stored
        self.name = name
        self.path = path
        self.size = size
    }
}
