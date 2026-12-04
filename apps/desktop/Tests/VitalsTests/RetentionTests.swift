import Testing
import Foundation
@testable import VitalsCore

/// Every store keeps 30 days. The Mac's history database must agree with the
/// gateway's constant, and its sweep must drop exactly what's past it.
struct RetentionTests {
    private static let contractsFixture = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .deletingLastPathComponent()
        .appendingPathComponent("../../packages/contracts/fixtures/bridge/retention.json")
        .standardizedFileURL

    private func tempFile() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("vitals-retention-\(UUID().uuidString).sqlite3")
    }

    private func sample(at time: Date) -> HistorySample {
        HistorySample(time: time, avgTemp: 45, hottestTemp: 50, cpuUsage: 10, memoryGB: 8, thermalState: "Nominal")
    }

    @Test func matchesTheGatewayRetention() throws {
        let data = try Data(contentsOf: Self.contractsFixture)
        let json = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Int])
        #expect(json["retentionDays"] == HistoryDatabase.retentionDays)
    }

    @Test func sweepDropsReadingsAndAlertsPastThirtyDays() throws {
        let url = tempFile(); defer { try? FileManager.default.removeItem(at: url) }
        let db = HistoryDatabase(file: url)
        let now = Date()
        let old = now.addingTimeInterval(-31 * 86_400)
        let recent = now.addingTimeInterval(-29 * 86_400)
        db.insert(sample(at: old))
        db.insert(sample(at: recent))
        db.recordAlert(message: "old", at: old)
        db.recordAlert(message: "recent", at: recent)
        db.waitUntilReady()

        db.pruneNow(at: now)

        let times = db.samples(range: .all, now: now, maxPoints: 100).map(\.time.timeIntervalSince1970)
        #expect(times.count == 1)
        #expect(abs((times.first ?? 0) - recent.timeIntervalSince1970) < 1)
        #expect(db.recentAlerts(limit: 10).map(\.message) == ["recent"])
    }

    @Test func clearAllEmptiesTheDatabase() async throws {
        let url = tempFile(); defer { try? FileManager.default.removeItem(at: url) }
        let db = HistoryDatabase(file: url)
        db.insert(sample(at: Date()))
        db.recordAlert(message: "x", at: Date())
        await withCheckedContinuation { continuation in db.clearAll { continuation.resume() } }
        #expect(db.samples(range: .all, now: Date(), maxPoints: 100).isEmpty)
        #expect(db.recentAlerts(limit: 10).isEmpty)
    }
}
