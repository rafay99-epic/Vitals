import Foundation

/// A size exactly as Mole printed it, plus the bytes it stands for when the
/// text is a plain `<number><B|KB|MB|GB>`. Mole's units are decimal (1 KB =
/// 1000 B) and rounded to the digits shown, so `bytes` carries that rounding.
/// Anything else ("size unknown", "3.03GB+", "N/A (Steam-managed)") has no bytes.
public struct MoleSize: Sendable, Equatable, CustomStringConvertible {
    public let text: String
    public let bytes: Int64?

    public init(_ text: String) {
        self.text = text
        bytes = Self.bytes(of: text)
    }

    public var description: String { text }

    static func bytes(of text: String) -> Int64? {
        guard let match = text.wholeMatch(of: /(\d+(?:\.\d+)?)(B|KB|MB|GB)/),
              let value = Decimal(string: String(match.1), locale: Locale(identifier: "en_US_POSIX"))
        else { return nil }
        let scale: Decimal = switch match.2 {
        case "KB": 1_000
        case "MB": 1_000_000
        case "GB": 1_000_000_000
        default: 1
        }
        return NSDecimalNumber(decimal: value * scale).int64Value
    }
}

/// `~/.config/mole/clean-list.txt` from `mole clean --dry-run`.
public struct CleanPlan: Sendable, Equatable {
    public struct Section: Sendable, Equatable {
        public let title: String
        public let items: [Item]
    }

    public struct Item: Sendable, Equatable {
        public let path: String
        public let size: MoleSize
        /// More than 1 when Mole folded several matches into this row.
        public let itemCount: Int
        /// Set when an ancestor row already holds this row's bytes and items:
        /// summing sizes must skip it.
        public let countedUnder: String?
    }

    /// The trailing `# Summary` block. Mole leaves it out when nothing was found.
    public struct Summary: Sendable, Equatable {
        public let potential: MoleSize
        public let items: Int
        public let categories: Int
    }

    public let sections: [Section]
    public let summary: Summary?
}

/// A path in an uninstall plan, with the size Mole showed beside it, if any.
public struct PlanPath: Sendable, Equatable {
    public let path: String
    public let size: MoleSize?
}

/// What `mole uninstall --dry-run <apps…>` says it would do.
public struct UninstallPlan: Sendable, Equatable {
    public struct App: Sendable, Equatable {
        public let name: String
        public let size: MoleSize
        /// Mole marks Homebrew casks `[Brew]`; the cask token is `MoleApp.homebrewCask`.
        public let isHomebrewCask: Bool
        public let appPath: PlanPath
        /// User-domain leftovers Mole removes with the app.
        public let userFiles: [PlanPath]
        /// System-domain leftovers. Mole 1.75.0 only lists these ("Review only")
        /// and never removes them.
        public let systemFiles: [PlanPath]
        /// Mole's per-app notes, e.g. "Shared leftovers kept (other copies unchecked)".
        public let notes: [String]
    }

    public let apps: [App]
    /// Personal data (preferences, containers…) across all apps. Mole prints it
    /// as one list, not per app. Removed only with `--with-data`.
    public let personalDataRemoved: [PlanPath]
    public let personalDataKept: [PlanPath]
    /// Names Mole found no app for (the rest of the plan still stands).
    public let unmatchedNames: [String]
    /// Apps Mole matched but refuses to remove, in its own words.
    public let warnings: [String]
}

/// One row of `mole uninstall --list` JSON.
public struct MoleApp: Sendable, Equatable, Decodable {
    public enum Source: String, Sendable, Decodable { case app = "App", homebrew = "Homebrew" }

    public let name: String
    /// nil where Mole printed "unknown".
    public let bundleID: String?
    public let source: Source
    /// The name to pass to `uninstall`; for Homebrew apps, the cask token.
    public let uninstallName: String
    public let path: String
    /// nil where Mole printed "--" (it does not size apps when piped).
    public let size: MoleSize?

    public var homebrewCask: String? { source == .homebrew ? uninstallName : nil }

    enum CodingKeys: String, CodingKey {
        case name, source, path, size
        case bundleID = "bundle_id"
        case uninstallName = "uninstall_name"
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        let bundle = try c.decode(String.self, forKey: .bundleID)
        bundleID = bundle == "unknown" ? nil : bundle
        source = try c.decode(Source.self, forKey: .source)
        uninstallName = try c.decode(String.self, forKey: .uninstallName)
        path = try c.decode(String.self, forKey: .path)
        let sizeText = try c.decode(String.self, forKey: .size)
        size = sizeText == "--" ? nil : MoleSize(sizeText)
    }
}

/// The parts of `mole history --json` Vitals needs to check what a run removed.
public struct MoleHistory: Sendable, Equatable, Decodable {
    public struct Session: Sendable, Equatable, Decodable {
        public struct Actions: Sendable, Equatable, Decodable {
            public let removed, trashed, skipped, failed, rebuilt, other: Int
        }

        /// "clean", "uninstall", "clean-dry-run"…
        public let command: String
        /// nil for old sessions logged without a run id.
        public let runID: String?
        /// Local time, "yyyy-MM-dd HH:mm:ss", as Mole logged it.
        public let startedAt: String
        public let endedAt: String
        public let items: Int
        public let size: MoleSize
        public let actions: Actions

        enum CodingKeys: String, CodingKey {
            case command, items, size, actions
            case runID = "run_id"
            case startedAt = "started_at"
            case endedAt = "ended_at"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            command = try c.decode(String.self, forKey: .command)
            let run = try c.decode(String.self, forKey: .runID)
            runID = run.isEmpty ? nil : run
            startedAt = try c.decode(String.self, forKey: .startedAt)
            endedAt = try c.decode(String.self, forKey: .endedAt)
            items = try c.decode(Int.self, forKey: .items)
            size = MoleSize(try c.decode(String.self, forKey: .size))
            actions = try c.decode(Actions.self, forKey: .actions)
        }
    }

    public struct Deletion: Sendable, Equatable, Decodable {
        /// nil where Mole could not read the clock and logged "unknown".
        public let date: Date?
        /// "trash" or "permanent".
        public let mode: String
        /// "ok" when the path is gone; anything else ("trash-failed",
        /// "identity-changed", "dry-run"…) means it was not removed.
        public let status: String
        public let sizeKB: Int?
        public let path: String

        public var removed: Bool { status == "ok" }

        enum CodingKeys: String, CodingKey {
            case mode, status, path
            case date = "timestamp"
            case sizeKB = "size_kb"
        }

        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            let stamp = try c.decode(String.self, forKey: .date)
            if stamp == "unknown" {
                date = nil
            } else if let parsed = Self.stampFormat.date(from: stamp) {
                date = parsed
            } else {
                throw DecodingError.dataCorruptedError(forKey: .date, in: c, debugDescription: "timestamp \(stamp)")
            }
            mode = try c.decode(String.self, forKey: .mode)
            status = try c.decode(String.self, forKey: .status)
            sizeKB = try c.decodeIfPresent(Int.self, forKey: .sizeKB)
            path = try c.decode(String.self, forKey: .path)
        }

        /// `date '+%Y-%m-%dT%H:%M:%S%z'`, e.g. 2026-12-04T11:00:02+0500.
        private static var stampFormat: DateFormatter {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.dateFormat = "yyyy-MM-dd'T'HH:mm:ssZ"
            return formatter
        }
    }

    public let sessions: [Session]
    public let deletions: [Deletion]
}
