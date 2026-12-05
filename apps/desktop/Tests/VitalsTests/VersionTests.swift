import Testing
import Foundation
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

/// `Updater.isVersion(_:newerThan:)` decides whether the auto-updater
/// offers a release — a wrong answer here means missed updates or an
/// update loop.
struct VersionTests {
    @Test func newerMinorIsNewer() {
        #expect(Updater.isVersion("0.11", newerThan: "0.10"))
    }

    @Test func equalIsNotNewer() {
        #expect(!Updater.isVersion("0.10", newerThan: "0.10"))
    }

    @Test func olderIsNotNewer() {
        #expect(!Updater.isVersion("0.9", newerThan: "0.10"))
    }

    @Test func comparesNumericallyNotLexicographically() {
        // "0.10" > "0.9" numerically, but "0.10" < "0.9" as strings.
        #expect(Updater.isVersion("0.10", newerThan: "0.9"))
    }

    @Test func missingComponentsCountAsZero() {
        #expect(Updater.isVersion("1.0.1", newerThan: "1.0"))
        #expect(!Updater.isVersion("1.0", newerThan: "1.0.0"))
    }

    @Test func nonNumericSuffixesAreIgnored() {
        #expect(Updater.isVersion("1.2-beta", newerThan: "1.1"))
    }
}
