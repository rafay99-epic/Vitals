import Foundation

@propertyWrapper
package struct Nullable<Value: Codable & Equatable & Sendable>: Codable, Equatable, Sendable {
    package var wrappedValue: Value?

    package init(wrappedValue: Value?) { self.wrappedValue = wrappedValue }

    package init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        wrappedValue = container.decodeNil() ? nil : try container.decode(Value.self)
    }

    package func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        if let wrappedValue { try container.encode(wrappedValue) } else { try container.encodeNil() }
    }
}

extension KeyedDecodingContainer {
    package func decode<Value>(_ type: Nullable<Value>.Type, forKey key: Key) throws -> Nullable<Value> {
        try decodeIfPresent(type, forKey: key) ?? Nullable(wrappedValue: nil)
    }
}

package struct ProcessRef: Codable, Equatable, Hashable, Sendable {
    package let pid: Int32
    package let startTimeMs: Int64

    package init(pid: Int32, startTimeMs: Int64) {
        self.pid = pid
        self.startTimeMs = startTimeMs
    }
}

package struct AppRef: Codable, Equatable, Sendable {
    package let pid: Int32
    @Nullable package var bundleId: String?

    package init(pid: Int32, bundleId: String? = nil) {
        self.pid = pid
        self.bundleId = bundleId
    }
}

package struct ProcessAction: Codable, Equatable, Sendable {
    package enum Kind: String, Codable, Sendable { case throttle, unthrottle, pause, resume, terminate, kill }
    package let target: ProcessRef
    package let action: Kind

    package init(target: ProcessRef, action: Kind) {
        self.target = target
        self.action = action
    }
}

package enum RemoteCommand: Equatable, Sendable {
    case keepAwake(until: Int64?, display: Bool, whileProcess: ProcessRef?)
    case allowSleep
    case displayOff
    case lock
    case sleep(grace: Int)
    case restart(grace: Int)
    case shutDown(grace: Int)
    case logOut(grace: Int)
    case processes([ProcessAction])
    case quitApp(AppRef)
    case hideApp(AppRef)
    case forceQuitApp(AppRef)
    case launchApp(bundleId: String)
    case stopEmulator(kind: String, id: String)
    case setVolume(Double)
    case setMuted(Bool)
    case clipboardSet(String)
    case openURL(String)
    case locate
    case calmDown(alertId: String?)
    case undoCalm

    package var tag: String {
        switch self {
        case .keepAwake: return "KeepAwake"
        case .allowSleep: return "AllowSleep"
        case .displayOff: return "DisplayOff"
        case .lock: return "Lock"
        case .sleep: return "Sleep"
        case .restart: return "Restart"
        case .shutDown: return "ShutDown"
        case .logOut: return "LogOut"
        case .processes: return "Processes"
        case .quitApp: return "QuitApp"
        case .hideApp: return "HideApp"
        case .forceQuitApp: return "ForceQuitApp"
        case .launchApp: return "LaunchApp"
        case .stopEmulator: return "StopEmulator"
        case .setVolume: return "SetVolume"
        case .setMuted: return "SetMuted"
        case .clipboardSet: return "ClipboardSet"
        case .openURL: return "OpenUrl"
        case .locate: return "Locate"
        case .calmDown: return "CalmDown"
        case .undoCalm: return "UndoCalm"
        }
    }

    package var graceSeconds: Int {
        switch self {
        case let .sleep(grace), let .restart(grace), let .shutDown(grace), let .logOut(grace): return grace
        default: return 0
        }
    }
}

extension RemoteCommand: Decodable {
    private enum Keys: String, CodingKey {
        case _tag, until, display, whileProcess, graceSeconds, actions, app, bundleId, kind, id, level, muted, text, url, alertId
    }

    package init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let tag = try c.decode(String.self, forKey: ._tag)
        switch tag {
        case "KeepAwake":
            self = .keepAwake(
                until: try c.decodeIfPresent(Int64.self, forKey: .until),
                display: try c.decode(Bool.self, forKey: .display),
                whileProcess: try c.decodeIfPresent(ProcessRef.self, forKey: .whileProcess)
            )
        case "AllowSleep": self = .allowSleep
        case "DisplayOff": self = .displayOff
        case "Lock": self = .lock
        case "Sleep": self = .sleep(grace: try c.decode(Int.self, forKey: .graceSeconds))
        case "Restart": self = .restart(grace: try c.decode(Int.self, forKey: .graceSeconds))
        case "ShutDown": self = .shutDown(grace: try c.decode(Int.self, forKey: .graceSeconds))
        case "LogOut": self = .logOut(grace: try c.decode(Int.self, forKey: .graceSeconds))
        case "Processes": self = .processes(try c.decode([ProcessAction].self, forKey: .actions))
        case "QuitApp": self = .quitApp(try c.decode(AppRef.self, forKey: .app))
        case "HideApp": self = .hideApp(try c.decode(AppRef.self, forKey: .app))
        case "ForceQuitApp": self = .forceQuitApp(try c.decode(AppRef.self, forKey: .app))
        case "LaunchApp": self = .launchApp(bundleId: try c.decode(String.self, forKey: .bundleId))
        case "StopEmulator":
            self = .stopEmulator(kind: try c.decode(String.self, forKey: .kind), id: try c.decode(String.self, forKey: .id))
        case "SetVolume": self = .setVolume(try c.decode(Double.self, forKey: .level))
        case "SetMuted": self = .setMuted(try c.decode(Bool.self, forKey: .muted))
        case "ClipboardSet": self = .clipboardSet(try c.decode(String.self, forKey: .text))
        case "OpenUrl": self = .openURL(try c.decode(String.self, forKey: .url))
        case "Locate": self = .locate
        case "CalmDown": self = .calmDown(alertId: try c.decodeIfPresent(String.self, forKey: .alertId))
        case "UndoCalm": self = .undoCalm
        default:
            throw DecodingError.dataCorruptedError(forKey: ._tag, in: c, debugDescription: "unknown command \(tag)")
        }
    }
}

package struct HistoryInput: Codable, Equatable, Sendable {
    package let series: [String]
    package let from: Int64
    package let to: Int64
    package let points: Int

    package init(series: [String], from: Int64, to: Int64, points: Int) {
        self.series = series
        self.from = from
        self.to = to
        self.points = points
    }
}

package struct GuardRule: Codable, Equatable, Sendable {
    package let kind: String
    package let enabled: Bool
    package let threshold: Double
    package let holdSeconds: Int

    package init(kind: String, enabled: Bool, threshold: Double, holdSeconds: Int) {
        self.kind = kind
        self.enabled = enabled
        self.threshold = threshold
        self.holdSeconds = holdSeconds
    }
}

package struct GuardSettings: Codable, Equatable, Sendable {
    package let enabled: Bool
    package let cooldownSeconds: Int
    package let rules: [GuardRule]

    package init(enabled: Bool, cooldownSeconds: Int, rules: [GuardRule]) {
        self.enabled = enabled
        self.cooldownSeconds = cooldownSeconds
        self.rules = rules
    }
}

/// One clip the gateway already resolved for the Mac to place (`ClipPlacement` in clips.ts).
package struct ClipPlacement: Codable, Equatable, Sendable {
    package let kind: ClipKind
    @Nullable package var stored: String?
    @Nullable package var text: String?
    @Nullable package var name: String?
    @Nullable package var mime: String?

    package init(kind: ClipKind, stored: String? = nil, text: String? = nil, name: String? = nil, mime: String? = nil) {
        self.kind = kind
        self.stored = stored
        self.text = text
        self.name = name
        self.mime = mime
    }
}

package enum ClipDestination: String, Codable, Sendable { case clipboard, downloads }

package enum BridgeQuery: Equatable, Sendable {
    case history(HistoryInput)
    case apps
    case clipboard
    case setGuard(GuardSettings)
    /// Clone a copied file, or zip a copied folder, into `clips/`.
    case clipMaterialize(id: String, kind: ClipKind, origin: String)
    /// Put phone clips on the Mac clipboard or into Downloads.
    case clipPut(items: [ClipPlacement], to: ClipDestination, folder: String?, deviceName: String)
    case fsThumbs(paths: [String], pixels: Int)
    case fsOpen(path: String)
}

extension BridgeQuery: Decodable {
    private enum Keys: String, CodingKey { case _tag, input, settings, id, kind, origin, items, to, folder, deviceName, paths, pixels, path }

    package init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        switch try c.decode(String.self, forKey: ._tag) {
        case "History": self = .history(try c.decode(HistoryInput.self, forKey: .input))
        case "Apps": self = .apps
        case "Clipboard": self = .clipboard
        case "SetGuard": self = .setGuard(try c.decode(GuardSettings.self, forKey: .settings))
        case "ClipMaterialize":
            self = .clipMaterialize(
                id: try c.decode(String.self, forKey: .id),
                kind: try c.decode(ClipKind.self, forKey: .kind),
                origin: try c.decode(String.self, forKey: .origin)
            )
        case "ClipPut":
            self = .clipPut(
                items: try c.decode([ClipPlacement].self, forKey: .items),
                to: try c.decode(ClipDestination.self, forKey: .to),
                folder: try c.decodeIfPresent(String.self, forKey: .folder),
                deviceName: try c.decode(String.self, forKey: .deviceName)
            )
        case "FsThumbs":
            self = .fsThumbs(paths: try c.decode([String].self, forKey: .paths), pixels: try c.decode(Int.self, forKey: .pixels))
        case "FsOpen":
            self = .fsOpen(path: try c.decode(String.self, forKey: .path))
        case let other:
            throw DecodingError.dataCorruptedError(forKey: ._tag, in: c, debugDescription: "unknown query \(other)")
        }
    }
}

package struct GatewayStatus: Codable, Equatable, Sendable {
    package enum Serve: String, Codable, Sendable { case off, starting, serving, degraded }

    /// The gateway's Wi-Fi listener: what Bonjour advertises.
    package struct Lan: Codable, Equatable, Sendable {
        package let port: Int
        /// The Mac's base64url X25519 public key; phones pin it.
        package let key: String
        /// The gateway reached its own Wi-Fi address. False while macOS's firewall or
        /// Local Network prompt is unanswered or denied. nil from an older gateway.
        package let reachable: Bool?

        package init(port: Int, key: String, reachable: Bool? = nil) {
            self.port = port
            self.key = key
            self.reachable = reachable
        }
    }

    package let serve: Serve
    @Nullable package var url: String?
    @Nullable package var detail: String?
    @Nullable package var ownerLogin: String?
    package let clients: Int
    @Nullable package var lan: Lan?
    /// Optional so an older gateway that omits it still decodes.
    package var setup: TailscaleSetup?
}

/// The next thing the user has to do for away access, as the gateway sees it.
package struct TailscaleSetup: Codable, Equatable, Sendable {
    package enum Step: String, Codable, Sendable {
        case install, start, signin, magicdns, https, ready, external

        /// Unknown steps from a newer gateway read as `external` (shows the detail) instead of failing the whole status.
        package init(from decoder: Decoder) throws {
            self = Step(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .external
        }

        /// The "step N of 4" position. nil when Tailscale is managed elsewhere.
        package var number: Int? {
            switch self {
            case .install: return 1
            case .start, .signin: return 2
            case .magicdns, .https: return 3
            case .ready: return 4
            case .external: return nil
            }
        }
    }

    package let step: Step
    /// A page to open for this step, such as Tailscale's one-time HTTPS consent link.
    @Nullable package var url: String?
}

package struct DeviceInfo: Codable, Equatable, Sendable {
    package let name: String
    package let platform: String
    package let model: String
    package let appVersion: String

    package init(name: String, platform: String, model: String, appVersion: String) {
        self.name = name
        self.platform = platform
        self.model = model
        self.appVersion = appVersion
    }
}

/// A phone on the Wi-Fi asking to pair. The user allows or denies it on the Mac.
package struct PairPrompt: Codable, Equatable, Identifiable, Sendable {
    package let id: String
    package let device: DeviceInfo
    /// Four digits the phone also shows, so the user can match them.
    package let code: String
    package let address: String
    package let expiresAt: Int64

    package var expiry: Date { Date(timeIntervalSince1970: TimeInterval(expiresAt) / 1000) }

    package init(id: String, device: DeviceInfo, code: String, address: String, expiresAt: Int64) {
        self.id = id
        self.device = device
        self.code = code
        self.address = address
        self.expiresAt = expiresAt
    }
}

package struct RemoteDevice: Codable, Equatable, Identifiable, Sendable {
    package let id: String
    package let name: String
    package let platform: String
    package let model: String
    package let appVersion: String
    package var scopes: [String]
    package let createdAt: Int64
    @Nullable package var lastSeenAt: Int64?
    @Nullable package var revokedAt: Int64?
    package let connected: Bool

    package init(id: String, name: String, platform: String, model: String, appVersion: String, scopes: [String], createdAt: Int64, lastSeenAt: Int64? = nil, revokedAt: Int64? = nil, connected: Bool) {
        self.id = id
        self.name = name
        self.platform = platform
        self.model = model
        self.appVersion = appVersion
        self.scopes = scopes
        self.createdAt = createdAt
        self.lastSeenAt = lastSeenAt
        self.revokedAt = revokedAt
        self.connected = connected
    }
}

package enum AdminResult: Equatable, Sendable {
    case createPairing(code: String, url: String?, expiresAt: Int64)
    case listDevices([RemoteDevice])
    case revokeDevice
    case setScopes
    case resolvePairPrompt
    case fsDevices([PhoneDevice])
    case fsRoots([PhoneRoot])
    case fsList(PhoneListing)
    case fsThumbs([WireThumb])
    case fsPull(files: Int)
    case fsRecent(RecentFiles)
    /// Where the gateway put its copy of the phone's file.
    case fsPreview(path: String)
    case clipsFrom([PhoneClip])
    case clearPhoneLogs(removed: Int)
}

package struct PhoneDevice: Codable, Equatable, Identifiable, Sendable {
    package let deviceId: String
    package let name: String
    package let platform: String
    /// Serving its files right now.
    package let online: Bool
    /// Connected to this Mac, whether or not it shares its files. Older gateways leave it out.
    package var connected: Bool?
    /// Android without All files access: only Downloads › Vitals is shared until it's allowed.
    package var limited: Bool?
    package var id: String { deviceId }

    /// Connected, but its "Let your Mac and other phones browse" switch is off.
    package var notSharing: Bool { !online && connected == true }

    package init(deviceId: String, name: String, platform: String, online: Bool, connected: Bool? = nil, limited: Bool? = nil) {
        self.deviceId = deviceId
        self.name = name
        self.platform = platform
        self.online = online
        self.connected = connected
        self.limited = limited
    }
}

package struct PhoneRoot: Codable, Equatable, Identifiable, Sendable {
    package let label: String
    package let path: String
    package let place: String
    package var id: String { path }

    package init(label: String, path: String, place: String) {
        self.label = label
        self.path = path
        self.place = place
    }
}

package struct PhoneEntry: Codable, Equatable, Identifiable, Sendable {
    package let name: String
    package let path: String
    package let kind: String
    package let size: Int64
    package let modifiedAt: Int64
    package var id: String { path }

    package init(name: String, path: String, kind: String, size: Int64, modifiedAt: Int64) {
        self.name = name
        self.path = path
        self.kind = kind
        self.size = size
        self.modifiedAt = modifiedAt
    }
}

package struct PhoneListing: Codable, Equatable, Sendable {
    package let path: String
    @Nullable package var parent: String?
    package let entries: [PhoneEntry]
    package let total: Int

    package init(path: String, parent: String? = nil, entries: [PhoneEntry], total: Int) {
        self.path = path
        self.parent = parent
        self.entries = entries
        self.total = total
    }
}

/// One page of a device's newest files of a kind (`FsRecentResult` in fs.ts).
package struct RecentFiles: Codable, Equatable, Sendable {
    package let kind: RecentKind
    package let entries: [PhoneEntry]
    /// True when a bigger offset finds older items.
    package let more: Bool

    package init(kind: RecentKind, entries: [PhoneEntry], more: Bool) {
        self.kind = kind
        self.entries = entries
        self.more = more
    }
}

/// One clip in the gateway's history (`Clip` in clips.ts).
package struct WireClip: Codable, Equatable, Sendable {
    package let id: String
    package let kind: ClipKind
    package let at: Int64
    @Nullable package var deviceId: String?
    @Nullable package var source: String?
    /// Text and links; a preview when `truncated`, with the whole text in the stored file.
    @Nullable package var text: String?
    package let truncated: Bool
    @Nullable package var name: String?
    @Nullable package var mime: String?
    package let bytes: Int
    @Nullable package var files: Int?
    /// Base64 JPEG thumbnail for images.
    @Nullable package var thumb: String?
    package let pinned: Bool

    package init(id: String, kind: ClipKind, at: Int64, deviceId: String? = nil, source: String? = nil, text: String? = nil, truncated: Bool, name: String? = nil, mime: String? = nil, bytes: Int, files: Int? = nil, thumb: String? = nil, pinned: Bool) {
        self.id = id
        self.kind = kind
        self.at = at
        self.deviceId = deviceId
        self.source = source
        self.text = text
        self.truncated = truncated
        self.name = name
        self.mime = mime
        self.bytes = bytes
        self.files = files
        self.thumb = thumb
        self.pinned = pinned
    }
}

/// A clip one phone sent, and the file inside `clips/` holding its bytes.
package struct PhoneClip: Codable, Equatable, Identifiable, Sendable {
    package let clip: WireClip
    @Nullable package var stored: String?
    package var id: String { clip.id }

    package init(clip: WireClip, stored: String? = nil) {
        self.clip = clip
        self.stored = stored
    }
}

extension AdminResult: Decodable {
    private enum Keys: String, CodingKey { case _tag, code, url, expiresAt, devices, roots, result, thumbs, files, clips, path, removed }

    package init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        switch try c.decode(String.self, forKey: ._tag) {
        case "CreatePairing":
            self = .createPairing(
                code: try c.decode(String.self, forKey: .code),
                url: try c.decodeIfPresent(String.self, forKey: .url),
                expiresAt: try c.decode(Int64.self, forKey: .expiresAt)
            )
        case "ListDevices": self = .listDevices(try c.decode([RemoteDevice].self, forKey: .devices))
        case "RevokeDevice": self = .revokeDevice
        case "SetScopes": self = .setScopes
        case "ResolvePairPrompt": self = .resolvePairPrompt
        case "FsDevices": self = .fsDevices(try c.decode([PhoneDevice].self, forKey: .devices))
        case "FsRoots": self = .fsRoots(try c.decode([PhoneRoot].self, forKey: .roots))
        case "FsList": self = .fsList(try c.decode(PhoneListing.self, forKey: .result))
        case "FsThumbs": self = .fsThumbs(try c.decode([WireThumb].self, forKey: .thumbs))
        case "FsPull": self = .fsPull(files: try c.decode(Int.self, forKey: .files))
        case "FsRecent": self = .fsRecent(try c.decode(RecentFiles.self, forKey: .result))
        case "FsPreview": self = .fsPreview(path: try c.decode(String.self, forKey: .path))
        case "ClipsFrom": self = .clipsFrom(try c.decode([PhoneClip].self, forKey: .clips))
        case "ClearPhoneLogs": self = .clearPhoneLogs(removed: try c.decode(Int.self, forKey: .removed))
        case let other:
            throw DecodingError.dataCorruptedError(forKey: ._tag, in: c, debugDescription: "unknown admin result \(other)")
        }
    }
}

package struct NeedsMessage: Decodable, Equatable, Sendable {
    package struct Processes: Decodable, Equatable, Sendable {
        package let sortBy: String
        package let limit: Int

        package init(sortBy: String, limit: Int) {
            self.sortBy = sortBy
            self.limit = limit
        }
    }
    package let topics: [String]
    package let intervalMs: Int
    package let processes: Processes?
    package let guardState: Bool

    private enum Keys: String, CodingKey { case topics, intervalMs, processes, guardState = "guard" }

    package init(topics: [String], intervalMs: Int, processes: Processes?, guardState: Bool) {
        self.topics = topics
        self.intervalMs = intervalMs
        self.processes = processes
        self.guardState = guardState
    }

    package init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        topics = try c.decode([String].self, forKey: .topics)
        intervalMs = try c.decode(Int.self, forKey: .intervalMs)
        processes = try c.decodeIfPresent(Processes.self, forKey: .processes)
        guardState = try c.decode(Bool.self, forKey: .guardState)
    }

    package static let none = NeedsMessage(topics: [], intervalMs: 2000, processes: nil, guardState: false)
}

package enum ToApp: Equatable, Sendable {
    case hello(version: Int)
    case need(NeedsMessage)
    case command(id: String, deviceId: String, deviceName: String, command: RemoteCommand)
    case cancel(id: String)
    case query(id: String, query: BridgeQuery)
    case adminResult(id: String, result: AdminResult?, error: String?)
    case status(GatewayStatus)
    case pairPrompt(PairPrompt)
    case pairPromptEnded(id: String)
    case clipStats(ClipStats)
    case drop(Drop)
    case dropRemoved(id: String)
    case dropReceived(id: String, from: DropPeer, files: [ReceivedDropFile], dest: String?)
    case terminals([MacTerminal])
}

package struct MacTerminal: Codable, Equatable, Identifiable, Sendable {
    package let id: String
    package let title: String
    package let deviceId: String
    package let deviceName: String
    package let startedAt: Int64
    package let attached: Int

    package init(id: String, title: String, deviceId: String, deviceName: String, startedAt: Int64, attached: Int) {
        self.id = id
        self.title = title
        self.deviceId = deviceId
        self.deviceName = deviceName
        self.startedAt = startedAt
        self.attached = attached
    }
}

/// What the gateway's clip history holds right now, for Settings.
package struct ClipStats: Codable, Equatable, Sendable {
    package let clips: Int
    package let pinned: Int
    package let bytes: Int

    package init(clips: Int, pinned: Int, bytes: Int) {
        self.clips = clips
        self.pinned = pinned
        self.bytes = bytes
    }
}

extension ToApp: Decodable {
    private enum Keys: String, CodingKey { case t, v, id, deviceId, deviceName, command, q, ok, error, status, prompt, stats, drop, from, files, dest, sessions }

    package init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        switch try c.decode(String.self, forKey: .t) {
        case "hello": self = .hello(version: try c.decode(Int.self, forKey: .v))
        case "need": self = .need(try NeedsMessage(from: decoder))
        case "cmd":
            self = .command(
                id: try c.decode(String.self, forKey: .id),
                deviceId: try c.decode(String.self, forKey: .deviceId),
                deviceName: try c.decode(String.self, forKey: .deviceName),
                command: try c.decode(RemoteCommand.self, forKey: .command)
            )
        case "cancel": self = .cancel(id: try c.decode(String.self, forKey: .id))
        case "query": self = .query(id: try c.decode(String.self, forKey: .id), query: try c.decode(BridgeQuery.self, forKey: .q))
        case "adminResult":
            self = .adminResult(
                id: try c.decode(String.self, forKey: .id),
                result: try c.decodeIfPresent(AdminResult.self, forKey: .ok),
                error: try c.decodeIfPresent(String.self, forKey: .error)
            )
        case "status": self = .status(try c.decode(GatewayStatus.self, forKey: .status))
        case "pairPrompt": self = .pairPrompt(try c.decode(PairPrompt.self, forKey: .prompt))
        case "pairPromptEnded": self = .pairPromptEnded(id: try c.decode(String.self, forKey: .id))
        case "clipStats": self = .clipStats(try c.decode(ClipStats.self, forKey: .stats))
        case "drop": self = .drop(try c.decode(Drop.self, forKey: .drop))
        case "dropRemoved": self = .dropRemoved(id: try c.decode(String.self, forKey: .id))
        case "dropReceived":
            self = .dropReceived(
                id: try c.decode(String.self, forKey: .id),
                from: try c.decode(DropPeer.self, forKey: .from),
                files: try c.decode([ReceivedDropFile].self, forKey: .files),
                dest: try c.decodeIfPresent(String.self, forKey: .dest)
            )
        case "terminals": self = .terminals(try c.decode([MacTerminal].self, forKey: .sessions))
        case let other:
            throw DecodingError.dataCorruptedError(forKey: .t, in: c, debugDescription: "unknown message \(other)")
        }
    }
}
