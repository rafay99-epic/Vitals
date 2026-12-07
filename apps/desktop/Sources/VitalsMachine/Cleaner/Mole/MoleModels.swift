import Foundation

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

package struct CleanPlan: Sendable, Equatable {
    package struct Section: Sendable, Equatable {
        package let title: String
        package let items: [Item]
    }

    package struct Item: Sendable, Equatable {
        package let path: String
        package let size: MoleSize

        package let itemCount: Int

        package let countedUnder: String?
    }

    package struct Summary: Sendable, Equatable {
        package let potential: MoleSize
        package let items: Int
        package let categories: Int
    }

    package let sections: [Section]
    package let summary: Summary?
}

package struct PlanPath: Sendable, Equatable {
    package let path: String
    package let size: MoleSize?
}

package struct UninstallPlan: Sendable, Equatable {
    package struct App: Sendable, Equatable {
        package let name: String
        package let size: MoleSize

        package let isHomebrewCask: Bool
        package let appPath: PlanPath

        package let userFiles: [PlanPath]

        package let systemFiles: [PlanPath]

        package let notes: [String]
    }

    package let apps: [App]

    package let personalDataRemoved: [PlanPath]
    package let personalDataKept: [PlanPath]

    package let unmatchedNames: [String]

    package let warnings: [String]

    package init(apps: [App], personalDataRemoved: [PlanPath], personalDataKept: [PlanPath], unmatchedNames: [String], warnings: [String]) {
        self.apps = apps
        self.personalDataRemoved = personalDataRemoved
        self.personalDataKept = personalDataKept
        self.unmatchedNames = unmatchedNames
        self.warnings = warnings
    }
}

package struct MoleApp: Sendable, Equatable, Decodable {
    package enum Source: String, Sendable, Decodable { case app = "App", homebrew = "Homebrew" }

    package let name: String

    package let bundleID: String?
    package let source: Source

    package let uninstallName: String
    package let path: String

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

package struct MoleHistory: Sendable, Equatable, Decodable {
    package struct Session: Sendable, Equatable, Decodable {
        package struct Actions: Sendable, Equatable, Decodable {
            package let removed, trashed, skipped, failed, rebuilt, other: Int
        }

        package let command: String

        package let runID: String?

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
        package let date: Date?

        package let mode: String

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
