import Foundation
import Testing
@testable import VitalsMachine

/// Fixtures are real Mole 1.75.0 output recorded on a Mac, with the home folder
/// renamed to /Users/test and personal rows dropped (see Fixtures/).
func fixture(_ name: String) throws -> String {
    let url = try #require(Bundle.module.url(forResource: name, withExtension: nil, subdirectory: "Fixtures"))
    return try String(contentsOf: url, encoding: .utf8)
}

private func item(_ path: String, _ size: String, countedUnder: String? = nil) -> CleanPlan.Item {
    .init(path: path, size: MoleSize(size), itemCount: 1, countedUnder: countedUnder)
}

private func sized(_ path: String, _ size: String? = nil) -> PlanPath {
    PlanPath(path: path, size: size.map(MoleSize.init))
}

@Suite struct CleanPlanParsing {
    @Test func realPreviewParsesToTheExactPlan() throws {
        let plan = try MoleParser.cleanPlan(fixture("clean-list.txt"))
        let home = "/Users/test"
        let swiftpm = "\(home)/Library/Caches/org.swift.swiftpm"
        #expect(plan == CleanPlan(
            sections: [
                .init(title: "User essentials", items: [
                    item("\(home)/Library/Caches/GeoServices", "8KB"),
                    item("\(home)/Library/Caches/bun", "102KB"),
                    item("\(home)/Library/Caches/flutter_engine", "0B"),
                    item(swiftpm, "854.4MB"),
                    item("\(home)/Library/Caches/swift-build", "82KB"),
                    item("\(home)/Library/Logs/Baseband", "0B"),
                    item("\(home)/Library/Logs/SiriTTSService", "0B"),
                ]),
                .init(title: "App caches", items: [
                    item("\(home)/Library/Suggestions/Harvesting", "512KB"),
                    item("\(home)/Library/Suggestions/Metrics", "0B"),
                    item("\(home)/Library/Containers/com.apple.geod/Data/tmp/TemporaryItems", "0B"),
                ]),
                .init(title: "Developer tools", items: [
                    item("\(home)/.npm/_cacache/content-v2", "25.6MB"),
                    item("\(home)/.npm/_cacache/tmp", "0B"),
                    item("\(swiftpm)/artifacts", "854.2MB", countedUnder: swiftpm),
                    item("\(swiftpm)/repositories", "0B", countedUnder: swiftpm),
                    item("\(home)/.dartServer/.analysis-driver/00", "3.0MB"),
                ]),
                .init(title: "Apps & utilities", items: [
                    item("\(home)/Library/Application Support/Figma/DesktopProfile/v44/GPUCache/index", "266KB"),
                    item("\(home)/.zcompdump", "53KB"),
                ]),
            ],
            // Mole's own totals for the full (untrimmed) run.
            summary: .init(potential: MoleSize("3.03GB"), items: 528, categories: 4)
        ))
        #expect(plan.sections[0].items[3].size.bytes == 854_400_000)
        #expect(plan.summary?.potential.bytes == 3_030_000_000)
    }

    @Test func itemNotesAndUnknownSizes() throws {
        let parsed = try #require(MoleParser.cleanItem("/a/b c  # size unknown, 3 items, counted under /a"))
        #expect(parsed == .init(path: "/a/b c", size: MoleSize("size unknown"), itemCount: 3, countedUnder: "/a"))
        #expect(parsed.size.bytes == nil)
    }

    @Test func anUnknownLineFailsTheWholeParse() throws {
        let text = try fixture("clean-list.txt")
            .replacingOccurrences(of: "=== App caches ===\n", with: "=== App caches ===\nsomething new\n")
        #expect(throws: MoleError.unrecognizedLine(line: 23, text: "something new")) {
            try MoleParser.cleanPlan(text)
        }
    }

    @Test func rowsOutsideASectionOrWithAnAmbiguousSplitFail() {
        let header = "# Mole Cleanup Preview - 2026-12-04 23:27:33\n"
        #expect(throws: MoleError.self) { try MoleParser.cleanPlan(header + "/x  # 1KB\n") }
        // Two splits both leave a valid comment: ambiguous, so no item.
        #expect(MoleParser.cleanItem("/x  # 1KB, counted under /y  # 2KB") == nil)
        // Only one split is valid: the path keeps its "  # ".
        #expect(MoleParser.cleanItem("/x  # 1KB  # 2KB")?.path == "/x  # 1KB")
        #expect(MoleParser.cleanItem("relative  # 1KB") == nil)
    }

    @Test func aFileThatIsNotAPreviewFails() {
        #expect(throws: MoleError.unrecognizedLine(line: 1, text: "hello")) { try MoleParser.cleanPlan("hello\n") }
    }

    @Test func aTruncatedSummaryFails() throws {
        let text = try fixture("clean-list.txt").replacingOccurrences(of: "# Categories: 4", with: "")
        #expect(throws: MoleError.self) { try MoleParser.cleanPlan(text) }
    }
}

@Suite struct UninstallPlanParsing {
    @Test func twoAppsWithABrewCaskAndKeptPersonalData() throws {
        let plan = try MoleParser.uninstallPlan(fixture("uninstall-dry-run.txt"), home: "/Users/test")
        let tmp = "/var/folders/zz/test0000000000000000000000gn/C"
        #expect(plan == UninstallPlan(
            apps: [
                .init(name: "CleanMyKeyboard", size: MoleSize("3.7MB"), isHomebrewCask: false,
                      appPath: sized("/Applications/CleanMyKeyboard.app", "3.7MB"),
                      userFiles: [], systemFiles: [], notes: []),
                .init(name: "Hammerspoon", size: MoleSize("42.3MB"), isHomebrewCask: true,
                      appPath: sized("/Applications/Hammerspoon.app", "42.3MB"),
                      userFiles: [sized("/Users/test/Library/Caches/org.hammerspoon.Hammerspoon")],
                      systemFiles: [], notes: []),
            ],
            personalDataRemoved: [],
            personalDataKept: [
                sized("/Users/test/Library/Containers/app.chenyuhao.CleanMyKeyboard"),
                sized("/Users/test/Library/Application Scripts/app.chenyuhao.CleanMyKeyboard"),
                sized("\(tmp)/app.chenyuhao.CleanMyKeyboard"),
                sized("\(tmp)/org.hammerspoon.Hammerspoon"),
                sized("/Users/test/Library/Preferences/org.hammerspoon.Hammerspoon.plist"),
            ],
            unmatchedNames: [],
            warnings: []
        ))
    }

    @Test func reviewOnlySystemFilesAndPersonalDataRemoved() throws {
        let plan = try MoleParser.uninstallPlan(fixture("uninstall-dry-run-with-data.txt"), home: "/Users/test")
        #expect(plan == UninstallPlan(
            apps: [
                .init(name: "AnyDesk", size: MoleSize("64.8MB"), isHomebrewCask: false,
                      appPath: sized("/Applications/AnyDesk.app", "64.8MB"),
                      userFiles: [],
                      systemFiles: [
                          sized("/Library/LaunchAgents/com.philandro.anydesk.Frontend.plist", "4KB"),
                          sized("/Library/LaunchDaemons/com.philandro.anydesk.Helper.plist", "4KB"),
                          sized("/Library/LaunchDaemons/com.philandro.anydesk.service.plist", "4KB"),
                          sized("/Library/PrivilegedHelperTools/com.philandro.anydesk.Helper", "2.1MB"),
                      ],
                      notes: []),
            ],
            personalDataRemoved: [sized("/Users/test/Library/Preferences/com.philandro.anydesk.plist", "4KB")],
            personalDataKept: [],
            unmatchedNames: [],
            warnings: []
        ))
    }

    @Test func unmatchedNamesNotesAndBlockedApps() throws {
        let text = """
        ○ DRY RUN MODE, No app files or settings will be modified

        Warning: No application found matching 'Nope'
        \u{1B}[2J\u{1B}[H◎ Matched 2 app(s):
        1. Foo  1.0MB  |  Last: Never
        2. Bar  2.0MB  |  Last: Never
        Bar requires the official Acme uninstaller

        Files to be removed:
        ◎ Foo · 1.0MB
          ✓ ~/Applications/Foo.app · 1.0MB
          ◎ Leftovers kept (scan timed out)

        Dry run complete; the list above is the plan and no apps were removed.
        """
        let plan = try MoleParser.uninstallPlan(text, home: "/Users/test")
        #expect(plan.unmatchedNames == ["Nope"])
        #expect(plan.warnings == ["Bar requires the official Acme uninstaller"])
        #expect(plan.apps.map(\.appPath) == [sized("/Users/test/Applications/Foo.app", "1.0MB")])
        #expect(plan.apps.map(\.notes) == [["Leftovers kept (scan timed out)"]])
    }

    @Test func anUnknownLineFailsTheWholeParse() throws {
        let text = try fixture("uninstall-dry-run.txt")
            .replacingOccurrences(of: "Files to be removed:\n", with: "Files to be removed:\n  ◎ System: /Library/X\n")
        #expect(throws: MoleError.unrecognizedLine(line: 9, text: "  ◎ System: /Library/X")) {
            try MoleParser.uninstallPlan(text, home: "/Users/test")
        }
    }

    @Test func outputWithoutTheDryRunBannerOrClosingLineFails() throws {
        let full = try fixture("uninstall-dry-run.txt")
        let noBanner = full.replacingOccurrences(of: "○ DRY RUN MODE, No app files or settings will be modified", with: "")
        let noEnd = full.replacingOccurrences(of: "Dry run complete; the list above is the plan and no apps were removed.", with: "")
        #expect(throws: MoleError.self) { try MoleParser.uninstallPlan(noBanner, home: "/Users/test") }
        #expect(throws: MoleError.self) { try MoleParser.uninstallPlan(noEnd, home: "/Users/test") }
    }
}

@Suite struct JSONParsing {
    @Test func appList() throws {
        let apps = try MoleParser.apps(fixture("uninstall-list.json"))
        #expect(apps.map(\.name) == [
            "Hammerspoon", "Google Chrome", "Claude Code URL Handler", "Runner", "\u{200E}WhatsApp", "Spotify",
        ])
        let brew = apps[0]
        #expect(brew.source == .homebrew)
        #expect(brew.homebrewCask == "hammerspoon")
        #expect(brew.bundleID == "org.hammerspoon.Hammerspoon")
        #expect(brew.path == "/Applications/Hammerspoon.app")
        #expect(apps[1].homebrewCask == nil)
        #expect(apps[2].path == "/Users/test/Applications/Claude Code URL Handler.app")
        #expect(apps[3].bundleID == nil) // Mole printed "unknown"
        #expect(apps[4].uninstallName == "\u{200E}WhatsApp") // Mole keeps the invisible mark
        #expect(apps.allSatisfy { $0.size == nil }) // "--" when piped
    }

    @Test func history() throws {
        let history = try MoleParser.history(fixture("history.json"))
        #expect(history.sessions.map(\.command) == ["uninstall", "clean"])
        let clean = history.sessions[1]
        #expect(clean.runID == "20261204100000-111-1-1")
        #expect(clean.startedAt == "2026-12-04 10:00:00")
        #expect(clean.items == 2)
        #expect(clean.size.bytes == 854_500_000)
        #expect(clean.actions == .init(removed: 2, trashed: 0, skipped: 1, failed: 0, rebuilt: 0, other: 0))

        #expect(history.deletions.map(\.path) == [
            "/Users/test/Library/Caches/app.chenyuhao.CleanMyKeyboard",
            "/Applications/CleanMyKeyboard.app",
            "/Users/test/Library/Caches/org.swift.swiftpm",
            "/Users/test/Library/Caches/bun",
        ])
        #expect(history.deletions.map(\.removed) == [false, true, true, true])
        #expect(history.deletions.map(\.sizeKB) == [nil, 3700, 854_400, 102])
        #expect(history.deletions[1].date == Date(timeIntervalSince1970: 1_796_364_001)) // 11:00:01 +0500
    }

    @Test func malformedJSONIsATypedError() {
        #expect {
            try MoleParser.apps("[{\"name\": \"x\"}]")
        } throws: { error in
            if case MoleError.malformedJSON = error { true } else { false }
        }
    }
}

@Suite struct ANSI {
    @Test func stripsColorsClearScreenAndHyperlinks() {
        let raw = "\u{1B}[2J\u{1B}[H\u{1B}[1;35mClean\u{1B}[0m \u{1B}[0;38;5;244mgray\u{1B}[0m "
            + "\u{1B}]8;;file:///x\u{1B}\\~/x\u{1B}]8;;\u{1B}\\ \u{1B}[?25l"
        #expect(MoleParser.stripANSI(raw) == "Clean gray ~/x ")
    }

    @Test func realColoredOutputParsesTheSame() throws {
        let colored = try fixture("clean-list.txt")
            .replacingOccurrences(of: "=== User essentials ===", with: "\u{1B}[1;35m=== User essentials ===\u{1B}[0m")
        #expect(try MoleParser.cleanPlan(colored) == MoleParser.cleanPlan(fixture("clean-list.txt")))
    }
}

@Suite struct Sizes {
    @Test func onlyPlainSizesHaveBytes() {
        #expect(MoleSize("0B").bytes == 0)
        #expect(MoleSize("512KB").bytes == 512_000)
        #expect(MoleSize("25.6MB").bytes == 25_600_000)
        #expect(MoleSize("3.03GB").bytes == 3_030_000_000)
        #expect(MoleSize("3.03GB+").bytes == nil)
        #expect(MoleSize("size unknown").bytes == nil)
        #expect(MoleSize("N/A (Steam-managed)").bytes == nil)
    }
}
