import Testing
import Foundation
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

struct ChannelTests {
    @Test func rawValuesRoundTrip() {
        #expect(Channel(rawValue: "stable") == .stable)
        #expect(Channel(rawValue: "nightly") == .nightly)
        #expect(Channel(rawValue: "dev") == .dev)
        #expect(Channel(rawValue: "bogus") == nil)
    }

    @Test func displayNamesMatchBundles() {
        #expect(Channel.stable.displayName == "Vitals")
        #expect(Channel.nightly.displayName == "Vitals Nightly")
        #expect(Channel.dev.displayName == "Vitals Dev")
    }

    @Test func badges() {
        #expect(Channel.stable.badge == nil)
        #expect(Channel.nightly.badge == "NIGHTLY")
        #expect(Channel.dev.badge == "DEV")
    }

    @Test func dataDirSuffixesAreIsolated() {
        #expect(Channel.stable.dataDirSuffix == ".vitals")
        #expect(Channel.nightly.dataDirSuffix == ".vitals-nightly")
        #expect(Channel.dev.dataDirSuffix == ".vitals-dev")
    }

    @Test func assetNames() {
        #expect(Channel.stable.assetName == "Vitals.dmg")
        #expect(Channel.nightly.assetName == "Vitals-Nightly.dmg")
        #expect(Channel.dev.assetName == nil)
    }

    @Test func feedFlags() {
        #expect(Channel.stable.isPrerelease == false)
        #expect(Channel.nightly.isPrerelease == true)
        #expect(Channel.dev.isPrerelease == false)

        #expect(Channel.stable.updatesEnabled == true)
        #expect(Channel.nightly.updatesEnabled == true)
        #expect(Channel.dev.updatesEnabled == false)
    }
}

struct BuildNumberParseTests {
    @Test func parsesNightlyTitle() {
        #expect(Updater.buildNumber(in: "Vitals Nightly · build 42") == 42)
    }

    @Test func parsesLegacyDevTitle() {
        #expect(Updater.buildNumber(in: "Vitals Dev (latest) · build 7") == 7)
        #expect(Updater.buildNumber(in: "Vitals Dev · feature/x · build 128") == 128)
    }

    @Test func absentBuildNumberIsZero() {
        #expect(Updater.buildNumber(in: "Vitals 0.123") == 0)
        #expect(Updater.buildNumber(in: nil) == 0)
    }
}

struct DataHomeIsolationTests {
    @Test func unbundledProcessesStayOutOfTheRealDataHome() {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        #expect(!DataHome.directory.path.hasPrefix(home + "/.vitals"))
    }
}
