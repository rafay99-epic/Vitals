import Testing
import Foundation
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

struct LaunchOverridesTests {
    @Test func readsTheTokenAfterTheFlag() {
        #expect(LaunchOverrides.value(for: "--section", in: ["app", "--section", "history"]) == "history")
    }

    @Test func absentFlagIsNil() {
        #expect(LaunchOverrides.value(for: "--section", in: ["app"]) == nil)
    }

    @Test func trailingFlagWithoutValueIsNil() {
        #expect(LaunchOverrides.value(for: "--section", in: ["app", "--section"]) == nil)
    }

    @Test func sectionAndMetricIdsMatchTheEnums() {
        #expect(NavSection(rawValue: "history") == .history)
        #expect(NavSection(rawValue: "network") == .network)
        #expect(HistoryView.Metric(rawValue: "network") == .network)
        #expect(NavSection(rawValue: "bogus") == nil)
    }
}
