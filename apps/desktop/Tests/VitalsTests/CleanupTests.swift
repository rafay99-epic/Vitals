import Testing
import Foundation
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

struct AppProtectionTests {
    @Test func appleBundlesAreProtected() {
        #expect(AppInventory.isProtected(
            bundleID: "com.apple.Safari",
            url: URL(fileURLWithPath: "/Applications/Safari.app")
        ))
    }

    @Test func systemPathsAreProtected() {
        #expect(AppInventory.isProtected(
            bundleID: "org.example.tool",
            url: URL(fileURLWithPath: "/System/Applications/Whatever.app")
        ))
    }

    @Test func vitalsItselfIsProtected() {
        #expect(AppInventory.isProtected(
            bundleID: "com.syntaxlabtechnology.vitals",
            url: URL(fileURLWithPath: "/Applications/Vitals.app")
        ))
    }

    @Test func everyVitalsChannelIsProtected() {
        #expect(AppInventory.isProtected(
            bundleID: "com.syntaxlabtechnology.vitals.dev",
            url: URL(fileURLWithPath: "/Applications/Vitals Dev.app")
        ))
    }

    @Test func ordinaryAppsAreNot() {
        #expect(!AppInventory.isProtected(
            bundleID: "com.spotify.client",
            url: URL(fileURLWithPath: "/Applications/Spotify.app")
        ))
    }
}

struct LeftoverScannerTests {
    @Test func bundleIDValidation() {
        #expect(LeftoverScanner.isValidBundleID("com.spotify.client"))
        #expect(LeftoverScanner.isValidBundleID("org.mozilla.firefox"))
        #expect(!LeftoverScanner.isValidBundleID("nodots"))
        #expect(!LeftoverScanner.isValidBundleID("../../etc"))
        #expect(!LeftoverScanner.isValidBundleID("com.evil/*"))
        #expect(!LeftoverScanner.isValidBundleID("com..double"))
    }
}

struct UninstallSystemTests {
    @Test func removalScriptIsBoundedAndSafe() throws {
        let script = try #require(AppUninstaller.systemRemovalScript(for: [
            URL(fileURLWithPath: "/Library/LaunchDaemons/com.example.app.plist"),
            URL(fileURLWithPath: "/Users/Shared/Example"),
            URL(fileURLWithPath: "/private/var/db/receipts/com.example.app.bom"),

            URL(fileURLWithPath: "/System/Library/LaunchDaemons/com.apple.x.plist"),
            URL(fileURLWithPath: "/Library/LaunchDaemons/com.apple.something.plist"),
            URL(fileURLWithPath: "/etc/passwd"),
            URL(fileURLWithPath: "/"),
        ]))
        #expect(!script.contains("/System"))
        #expect(!script.contains("com.apple."))
        #expect(!script.contains("/etc/passwd"))
        #expect(script.contains("/Library/LaunchDaemons/com.example.app.plist"))
        #expect(script.contains("/Users/Shared/Example"))
        #expect(script.contains("/private/var/db/receipts/com.example.app.bom"))
        for line in script.split(separator: "\n") where line.hasPrefix("rm ") {
            #expect(line.hasPrefix("rm -rf '/"), "unsafe rm line: \(line)")
        }
    }

    @Test func removalScriptNilWhenNothingValid() {
        #expect(AppUninstaller.systemRemovalScript(for: [
            URL(fileURLWithPath: "/System/x"),
            URL(fileURLWithPath: "/etc/x"),
        ]) == nil)
    }

    @Test func removalScriptAllowsConfirmedAppBundleOnly() throws {
        let script = try #require(AppUninstaller.systemRemovalScript(for: [
            URL(fileURLWithPath: "/Applications/AlDente.app"),
            URL(fileURLWithPath: "/Applications/loose-file.txt"),
            URL(fileURLWithPath: "/System/Applications/Mail.app"),
        ]))
        #expect(script.contains("rm -rf '/Applications/AlDente.app'"))
        #expect(!script.contains("loose-file.txt"))
        #expect(!script.contains("/System"))
    }
    @Test func homebrewCaskMatchesNormalizedName() {
        let casks = ["google-chrome", "visual-studio-code", "slack"]
        #expect(LeftoverScanner.homebrewCask(appName: "Google Chrome", installedCasks: casks) == "google-chrome")
        #expect(LeftoverScanner.homebrewCask(appName: "Slack", installedCasks: casks) == "slack")
        #expect(LeftoverScanner.homebrewCask(appName: "Some Unknown App", installedCasks: casks) == nil)
    }

    @Test func homebrewCaskOwnershipRequiresExactBundlePath() {
        let app = URL(fileURLWithPath: "/Applications/Docker.app")
        #expect(!LeftoverScanner.caskOwns(
            appURL: app,
            token: "docker",
            listOutput: "/Applications/Other.app\n"
        ))
        #expect(LeftoverScanner.caskOwns(
            appURL: app,
            token: "docker",
            listOutput: "/Applications/Docker.app\n"
        ))
    }
}
