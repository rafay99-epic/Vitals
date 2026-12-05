import Foundation

/// Strict parsers for Mole 1.75.0 output. Every line must match a known shape;
/// one line that doesn't fails the whole parse with `unrecognizedLine`, so a
/// format change in a Mole bump stops the app instead of feeding it a wrong plan.
package enum MoleParser {
    /// Removes terminal escapes: CSI (colors, clear screen), OSC (hyperlinks) and two-byte ESC sequences.
    package static func stripANSI(_ text: String) -> String {
        text.replacing(/\u{1B}\[[0-?]*[ -\/]*[@-~]/, with: "")
            .replacing(/\u{1B}\][^\u{07}\u{1B}]*(?:\u{07}|\u{1B}\\)/, with: "")
            .replacing(/\u{1B}[@-Z\\-_]/, with: "")
    }

    // MARK: clean-list.txt

    package static func cleanPlan(_ text: String) throws(MoleError) -> CleanPlan {
        let lines = numberedLines(stripANSI(text))
        guard let first = lines.first, first.text.wholeMatch(of: /# Mole Cleanup Preview - .+/) != nil else {
            throw unrecognized(lines.first ?? (1, ""))
        }

        enum Part { case header, sections, summary }
        var part = Part.header
        var sections: [CleanPlan.Section] = []
        var title: String?
        var items: [CleanPlan.Item] = []
        var potential: MoleSize?
        var itemTotal: Int?
        var categories: Int?

        func closeSection() {
            if let title { sections.append(.init(title: title, items: items)) }
            title = nil
            items = []
        }

        for line in lines.dropFirst() {
            let text = line.text
            if text.isEmpty { continue }
            if let match = text.wholeMatch(of: /=== (.+) ===/), part != .summary {
                closeSection()
                part = .sections
                title = String(match.1)
                continue
            }
            switch part {
            case .header:
                guard text.hasPrefix("#") else { throw unrecognized(line) }
            case .sections:
                if text == "# ============================================" {
                    closeSection()
                    part = .summary
                } else if title != nil, let item = cleanItem(text) {
                    items.append(item)
                } else {
                    throw unrecognized(line)
                }
            case .summary:
                if text == "# ============================================" || text == "# Summary" { continue }
                if let match = text.wholeMatch(of: /# Potential cleanup: (.+)/), potential == nil {
                    potential = MoleSize(String(match.1))
                } else if let match = text.wholeMatch(of: /# Items: (\d+)/), itemTotal == nil {
                    itemTotal = Int(match.1)
                } else if let match = text.wholeMatch(of: /# Categories: (\d+)/), categories == nil {
                    categories = Int(match.1)
                } else {
                    throw unrecognized(line)
                }
            }
        }
        closeSection()

        let summary: CleanPlan.Summary?
        switch (potential, itemTotal, categories) {
        case let (potential?, items?, categories?):
            summary = .init(potential: potential, items: items, categories: categories)
        case (nil, nil, nil) where part != .summary:
            summary = nil
        default:
            throw unrecognized(lines.last ?? (1, ""))
        }
        return CleanPlan(sections: sections, summary: summary)
    }

    /// `<path>  # <size|size unknown>[, N items][, counted under <path>]`.
    /// Splits at the one "  # " that leaves a valid comment; zero or several candidates fail.
    static func cleanItem(_ text: String) -> CleanPlan.Item? {
        let candidates = text.ranges(of: "  # ").compactMap { range -> CleanPlan.Item? in
            let path = String(text[..<range.lowerBound])
            guard path.hasPrefix("/"),
                  let match = text[range.upperBound...].wholeMatch(
                      of: /(size unknown|\d+(?:\.\d+)?(?:B|KB|MB|GB))(?:, (\d+) items)?(?:, counted under (\/.+))?/
                  )
            else { return nil }
            return CleanPlan.Item(
                path: path,
                size: MoleSize(String(match.1)),
                itemCount: match.2.flatMap { Int($0) } ?? 1,
                countedUnder: match.3.map(String.init)
            )
        }
        return candidates.count == 1 ? candidates[0] : nil
    }

    // MARK: uninstall --dry-run

    /// Parses the stdout of `uninstall --dry-run`. Paths Mole shortened to `~`
    /// are expanded with `home`, which must be the HOME Mole ran with.
    package static func uninstallPlan(_ text: String, home: String) throws(MoleError) -> UninstallPlan {
        enum Part { case start, matched, files, removed, kept, done }
        var part = Part.start
        var sawDryRun = false
        var apps: [UninstallPlan.App] = []
        struct Open { var name: String, size: MoleSize, brew: Bool, appPath: PlanPath?, user: [PlanPath] = [], system: [PlanPath] = [], notes: [String] = [] }
        var current: Open?
        var removed: [PlanPath] = []
        var kept: [PlanPath] = []
        var unmatched: [String] = []
        var warnings: [String] = []

        func closeApp(_ line: (number: Int, text: String)) throws(MoleError) {
            guard let app = current else { return }
            guard let appPath = app.appPath else { throw unrecognized(line) }
            apps.append(.init(
                name: app.name, size: app.size, isHomebrewCask: app.brew, appPath: appPath,
                userFiles: app.user, systemFiles: app.system, notes: app.notes
            ))
            current = nil
        }

        func path(_ raw: Substring, sized: Bool) -> PlanPath {
            var path = String(raw)
            var size: MoleSize?
            if sized, let split = path.ranges(of: " · ").last {
                let candidate = MoleSize(String(path[split.upperBound...]))
                if candidate.bytes != nil {
                    size = candidate
                    path = String(path[..<split.lowerBound])
                }
            }
            if path == "~" {
                path = home
            } else if path.hasPrefix("~/") {
                path = home + path.dropFirst()
            }
            return PlanPath(path: path, size: size)
        }

        let lines = numberedLines(stripANSI(text))
        for line in lines {
            let text = line.text
            if text.isEmpty { continue }
            guard part != .done else { throw unrecognized(line) }

            if text == "○ DRY RUN MODE, No app files or settings will be modified", part == .start, !sawDryRun {
                sawDryRun = true
            } else if text.wholeMatch(of: /◎ Matched \d+ app\(s\):/) != nil, part == .start {
                part = .matched
            } else if part == .matched, text.wholeMatch(of: /\d+\. .+  \|  Last: .+/) != nil {
                continue
            } else if let match = text.wholeMatch(of: /Warning: No application found matching '(.+)'/), part == .start {
                unmatched.append(String(match.1))
            } else if part == .matched || part == .start,
                      text.wholeMatch(of: /.+ requires the official .+ uninstaller/) != nil
                      || text.wholeMatch(of: /.+ cannot be removed safely by Mole from this location/) != nil
                      || text == "Move it to Trash in Finder; Mole left protected containers and app data untouched" {
                warnings.append(text)
            } else if text == "Files to be removed:", part == .matched {
                part = .files
            } else if part == .files, let match = text.wholeMatch(of: /◎ (.+?)( \[Brew\])? · (.+)/) {
                try closeApp(line)
                current = Open(name: String(match.1), size: MoleSize(String(match.3)), brew: match.2 != nil, appPath: nil)
            } else if part == .files, current != nil, let match = text.wholeMatch(of: /\ \ ✓ (.+)/) {
                let entry = path(match.1, sized: true)
                if current?.appPath == nil { current?.appPath = entry } else { current?.user.append(entry) }
            } else if part == .files, current?.appPath != nil, let match = text.wholeMatch(of: /\ \ ◎ Review only: (.+)/) {
                current?.system.append(path(match.1, sized: true))
            } else if part == .files, current?.appPath != nil,
                      let match = text.wholeMatch(of: /\ \ ◎ ((?:Shared leftovers kept \(|Leftovers kept \(|Steam launcher only; ).+)/) {
                current?.notes.append(String(match.1))
            } else if text.wholeMatch(of: /Personal data to remove(?::|, press D to choose:)/) != nil,
                      part == .files, removed.isEmpty {
                try closeApp(line)
                part = .removed
            } else if text.wholeMatch(of: /Personal data kept(?::|, press D to choose:)/) != nil,
                      part == .files || part == .removed, kept.isEmpty {
                try closeApp(line)
                part = .kept
            } else if part == .removed, let match = text.wholeMatch(of: /\ \ ✓ (.+)/) {
                removed.append(path(match.1, sized: true))
            } else if part == .kept, let match = text.wholeMatch(of: /\ \ ⊙ (.+)/) {
                kept.append(path(match.1, sized: false))
            } else if text == "Dry run complete; the list above is the plan and no apps were removed.",
                      part == .files || part == .removed || part == .kept {
                try closeApp(line)
                part = .done
            } else {
                throw unrecognized(line)
            }
        }
        // A plan without the dry-run banner or the closing line is not a finished dry run.
        guard sawDryRun, part == .done, !apps.isEmpty else {
            throw unrecognized(lines.last ?? (1, ""))
        }
        return UninstallPlan(
            apps: apps, personalDataRemoved: removed, personalDataKept: kept,
            unmatchedNames: unmatched, warnings: warnings
        )
    }

    // MARK: JSON

    package static func apps(_ json: String) throws(MoleError) -> [MoleApp] {
        try decode([MoleApp].self, json)
    }

    package static func history(_ json: String) throws(MoleError) -> MoleHistory {
        try decode(MoleHistory.self, json)
    }

    private static func decode<T: Decodable>(_ type: T.Type, _ json: String) throws(MoleError) -> T {
        do {
            return try JSONDecoder().decode(type, from: Data(stripANSI(json).utf8))
        } catch {
            throw .malformedJSON(String(describing: error))
        }
    }

    // MARK: Helpers

    private static func numberedLines(_ text: String) -> [(number: Int, text: String)] {
        text.split(separator: "\n", omittingEmptySubsequences: false)
            .enumerated()
            .map { ($0.offset + 1, String($0.element)) }
    }

    private static func unrecognized(_ line: (number: Int, text: String)) -> MoleError {
        .unrecognizedLine(line: line.number, text: line.text)
    }
}
