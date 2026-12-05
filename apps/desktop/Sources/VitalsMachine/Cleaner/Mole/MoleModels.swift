import Foundation

/// A size exactly as Mole printed it, plus the bytes it stands for when the
/// text is a plain `<number><B|KB|MB|GB>`. Mole's units are decimal (1 KB =
/// 1000 B) and rounded to the digits shown, so `bytes` carries that rounding.
/// Anything else ("size unknown", "3.03GB+", "N/A (Steam-managed)") has no bytes.
package struct MoleSize: Sendable, Equatable, CustomStringConvertible {
    package let text: String
    package let bytes: Int64?

    package init(_ text: String) {
        self.text = text
        bytes = Self.bytes(of: text)
    }

    package var description: String { text }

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
package struct CleanPlan: Sendable, Equatable {
    package struct Section: Sendable, Equatable {
        package let title: String
        package let items: [Item]
    }

    package struct Item: Sendable, Equatable {
        package let path: String
        package let size: MoleSize
        /// More than 1 when Mole folded several matches into this row.
        package let itemCount: Int
        /// Set when an ancestor row already holds this row's bytes and items:
        /// summing sizes must skip it.
        package let countedUnder: String?
    }

    /// The trailing `# Summary` block. Mole leaves it out when nothing was found.
    package struct Summary: Sendable, Equatable {
        package let potential: MoleSize
        package let items: Int
        package let categories: Int
    }

    package let sections: [Section]
    package let summary: Summary?
}

/// A path in an uninstall plan, with the size Mole showed beside it, if any.
package struct PlanPath: Sendable, Equatable {
    package let path: String
    package let size: MoleSize?
}

/// What `mole uninstall --dry-run <apps…>` says it would do.
package struct UninstallPlan: Sendable, Equatable {
    package struct App: Sendable, Equatable {
        package let name: String
        package let size: MoleSize
        /// Mole marks Homebrew casks `[Brew]`; the cask token is `MoleApp.homebrewCask`.
        package let isHomebrewCask: Bool
        package let appPath: PlanPath
        /// User-domain leftovers Mole removes with the app.
        package let userFiles: [PlanPath]
        /// System-domain leftovers. Mole 1.75.0 only lists these ("Review only")
        /// and never removes them.
        package let systemFiles: [PlanPath]
        /// Mole's per-app notes, e.g. "Shared leftovers kept (other copies unchecked)".
        package let notes: [String]
    }

    package let apps: [App]
    /// Personal data (preferences, containers…) across all apps. Mole prints it
    /// as one list, not per app. Removed only with `--with-data`.
    package let personalDataRemoved: [PlanPath]
    package let personalDataKept: [PlanPath]
    /// Names Mole found no app for (the rest of the plan still stands).
    package let unmatchedNames: [String]
    /// Apps Mole matched but refuses to remove, in its own words.
    package let warnings: [String]

    package init(apps: [App], personalDataRemoved: [PlanPath], personalDataKept: [PlanPath], unmatchedNames: [String], warnings: [String]) {
        self.apps = apps
        self.personalDataRemoved = personalDataRemoved
        self.personalDataKept = personalDataKept
        self.unmatchedNames = unmatchedNames
        self.warnings = warnings
    }
}

/// One row of `mole uninstall --list` JSON.
package struct MoleApp: Sendable, Equatable, Decodable {
    package enum Source: String, Sendable, Decodable { case app = "App", homebrew = "Homebrew" }

    package let name: String
    /// nil where Mole printed "unknown".
    package let bundleID: String?
    package let source: Source
    /// The name to pass to `uninstall`; for Homebrew apps, the cask token.
    package let uninstallName: String
    package let path: String
    /// nil where Mole printed "--" (it does not size apps when piped).
    package let size: MoleSize?

    package var homebrewCask: String? { source == .homebrew ? uninstallName : nil }

    enum CodingKeys: String, CodingKey {
        case name, source, path, size
        case bundleID = "bundle_id"
        case uninstallName = "uninstall_name"
    }

    package init(from decoder: any Decoder) throws {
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
package struct MoleHistory: Sendable, Equatable, Decodable {
    package struct Session: Sendable, Equatable, Decodable {
        package struct Actions: Sendable, Equatable, Decodable {
            package let removed, trashed, skipped, failed, rebuilt, other: Int
        }

        /// "clean", "uninstall", "clean-dry-run"…
        package let command: String
        /// nil for old sessions logged without a run id.
        package let runID: String?
        /// Local time, "yyyy-MM-dd HH:mm:ss", as Mole logged it.
        package let startedAt: String
        package let endedAt: String
        package let items: Int
        package let size: MoleSize
        package let actions: Actions

        enum CodingKeys: String, CodingKey {
            case command, items, size, actions
            case runID = "run_id"
            case startedAt = "started_at"
            case endedAt = "ended_at"
        }

        package init(from decoder: any Decoder) throws {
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

    package struct Deletion: Sendable, Equatable, Decodable {
        /// nil where Mole could not read the clock and logged "unknown".
        package let date: Date?
        /// "trash" or "permanent".
        package let mode: String
        /// "ok" when the path is gone; anything else ("trash-failed",
        /// "identity-changed", "dry-run"…) means it was not removed.
        package let status: String
        package let sizeKB: Int?
        package let path: String

        package var removed: Bool { status == "ok" }

        enum CodingKeys: String, CodingKey {
            case mode, status, path
            case date = "timestamp"
            case sizeKB = "size_kb"
        }

        package init(from decoder: any Decoder) throws {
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

    package let sessions: [Session]
    package let deletions: [Deletion]
}
