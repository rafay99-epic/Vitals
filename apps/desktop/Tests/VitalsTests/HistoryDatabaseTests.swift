import Testing
import Foundation
import SQLite3
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

struct HistoryDatabaseTests {
    private func tempFile() -> URL {
        FileManager.default.temporaryDirectory
            .appendingPathComponent("vitals-hdb-\(UUID().uuidString).sqlite3")
    }

    private func sample(_ secondsAgo: TimeInterval, now: Date, gpuTemp: Double? = nil,
                        fanRPM: Double? = nil, battery: Double? = nil,
                        netIn: Double? = nil, netOut: Double? = nil,
                        diskRead: Double? = nil, diskWrite: Double? = nil,
                        socWatts: Double? = nil, batteryWatts: Double? = nil) -> HistorySample {
        HistorySample(
            time: now.addingTimeInterval(-secondsAgo),
            avgTemp: 45.5, hottestTemp: 52.0, gpuTemp: gpuTemp, fanRPM: fanRPM,
            cpuUsage: 12.3, memoryGB: 10.4, thermalState: "Nominal",
            batteryPercent: battery, gpuUsage: nil, gpuMemoryGB: nil,
            netInBps: netIn, netOutBps: netOut,
            diskReadBps: diskRead, diskWriteBps: diskWrite,
            socWatts: socWatts, batteryWatts: batteryWatts)
    }

    @Test func roundTripsRowsAndOptionals() throws {
        let url = tempFile(); defer { try? FileManager.default.removeItem(at: url) }
        let db = HistoryDatabase(file: url)
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        db.insert(sample(20, now: now, gpuTemp: nil, fanRPM: 1200, battery: 87,
                         netIn: 125_000, netOut: 34_000, diskRead: 52_000_000, diskWrite: 9_500_000))

        let rows = db.samples(range: .all, now: now, maxPoints: 600)
        #expect(rows.count == 1)
        let r = try #require(rows.first)
        #expect(r.avgTemp == 45.5)
        #expect(r.gpuTemp == nil)
        #expect(r.fanRPM == 1200)
        #expect(r.batteryPercent == 87)
        #expect(r.thermalState == "Nominal")
        #expect(r.netInBps == 125_000)
        #expect(r.netOutBps == 34_000)
        #expect(r.diskReadBps == 52_000_000)
        #expect(r.diskWriteBps == 9_500_000)

        #expect(abs(r.time.timeIntervalSince1970 - now.addingTimeInterval(-20).timeIntervalSince1970) < 0.001)
    }

    @Test func rangeFiltersByTime() {
        let url = tempFile(); defer { try? FileManager.default.removeItem(at: url) }
        let db = HistoryDatabase(file: url)
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        db.insert(sample(30, now: now))
        db.insert(sample(7200, now: now))

        #expect(db.samples(range: .hour, now: now, maxPoints: 600).count == 1)
        #expect(db.samples(range: .all, now: now, maxPoints: 600).count == 2)
    }

    @Test func ignoresDuplicateTimestamps() {
        let url = tempFile(); defer { try? FileManager.default.removeItem(at: url) }
        let db = HistoryDatabase(file: url)
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        let s = sample(10, now: now)
        db.insert(s)
        db.insert(s)
        #expect(db.samples(range: .all, now: now, maxPoints: 600).count == 1)
    }

    @Test func recordsAndReadsAlerts() {
        let url = tempFile(); defer { try? FileManager.default.removeItem(at: url) }
        let db = HistoryDatabase(file: url)
        let t = Date(timeIntervalSince1970: 1_700_000_000)
        db.recordAlert(message: "CPU 92°C — above your 90°C alert.", at: t)

        let recent = db.recentAlerts(limit: 10)
        #expect(recent.count == 1)
        #expect(recent.first?.message == "CPU 92°C — above your 90°C alert.")
    }

    @Test func dedupsIdenticalAlerts() {
        let url = tempFile(); defer { try? FileManager.default.removeItem(at: url) }
        let db = HistoryDatabase(file: url)
        let t = Date(timeIntervalSince1970: 1_700_000_000)
        db.recordAlert(message: "same", at: t)
        db.recordAlert(message: "same", at: t)
        db.recordAlert(message: "different", at: t)
        #expect(db.recentAlerts(limit: 10).count == 2)
    }

    @Test func roundTripsPowerColumns() throws {
        let url = tempFile(); defer { try? FileManager.default.removeItem(at: url) }
        let db = HistoryDatabase(file: url)
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        db.insert(sample(20, now: now, socWatts: 14.2, batteryWatts: -8.5))

        let r = try #require(db.samples(range: .all, now: now, maxPoints: 600).first)
        #expect(r.socWatts == 14.2)
        #expect(r.batteryWatts == -8.5)
    }

    @Test func replacesAFileFromAnOlderSchema() throws {
        let url = tempFile(); defer { try? FileManager.default.removeItem(at: url) }
        var raw: OpaquePointer?
        #expect(sqlite3_open(url.path, &raw) == SQLITE_OK)
        #expect(sqlite3_exec(raw, "CREATE TABLE samples (id INTEGER PRIMARY KEY, ts INTEGER); PRAGMA user_version=6;", nil, nil, nil) == SQLITE_OK)
        sqlite3_close(raw)

        let now = Date()
        let db = HistoryDatabase(file: url)
        db.waitUntilReady()
        db.insert(sample(20, now: now, netIn: 125_000, netOut: 34_000))
        let rows = db.samples(range: .all, now: now, maxPoints: 600)
        #expect(rows.count == 1)
        #expect(rows.first?.netInBps == 125_000)
    }
}

struct HistoryDatabaseFileTests {
    private func tempFile() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("vitals-history-\(UUID().uuidString).sqlite3")
    }

    private func pragma(_ name: String, at url: URL) -> Int64 {
        var raw: OpaquePointer?
        guard sqlite3_open(url.path, &raw) == SQLITE_OK else { return -1 }
        defer { sqlite3_close(raw) }
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(raw, "PRAGMA \(name);", -1, &stmt, nil) == SQLITE_OK else { return -1 }
        defer { sqlite3_finalize(stmt) }
        return sqlite3_step(stmt) == SQLITE_ROW ? sqlite3_column_int64(stmt, 0) : -1
    }

    @Test func aNewFileVacuumsIncrementally() {
        let url = tempFile(); defer { try? FileManager.default.removeItem(at: url) }
        let db = HistoryDatabase(file: url)
        db.waitUntilReady()
        #expect(pragma("auto_vacuum", at: url) == 2)
    }

    @Test func anUnreadableFileIsReplaced() throws {
        let url = tempFile(); defer { try? FileManager.default.removeItem(at: url) }
        try Data("not a database".utf8).write(to: url)
        let db = HistoryDatabase(file: url)
        db.waitUntilReady()
        #expect(pragma("user_version", at: url) == 7)
    }

    @Test func aFileWithTablesButNoVersionIsReplaced() throws {
        let url = tempFile(); defer { try? FileManager.default.removeItem(at: url) }
        var raw: OpaquePointer?
        #expect(sqlite3_open(url.path, &raw) == SQLITE_OK)
        #expect(sqlite3_exec(raw, "CREATE TABLE samples (id INTEGER PRIMARY KEY, ts INTEGER);", nil, nil, nil) == SQLITE_OK)
        sqlite3_close(raw)

        let now = Date()
        let db = HistoryDatabase(file: url)
        db.waitUntilReady()
        db.insert(HistorySample(time: now, avgTemp: 40, hottestTemp: 50, gpuTemp: nil, fanRPM: nil,
                                cpuUsage: 10, memoryGB: 8, thermalState: "Nominal", batteryPercent: nil,
                                gpuUsage: nil, gpuMemoryGB: nil, netInBps: 1, netOutBps: nil,
                                diskReadBps: nil, diskWriteBps: nil, socWatts: nil, batteryWatts: nil))
        #expect(pragma("user_version", at: url) == 7)
        #expect(db.samples(range: .all, now: now, maxPoints: 600).first?.netInBps == 1)
    }

    @Test func anEmptyFileWithAVersionGetsTables() throws {
        let url = tempFile(); defer { try? FileManager.default.removeItem(at: url) }
        var raw: OpaquePointer?
        #expect(sqlite3_open(url.path, &raw) == SQLITE_OK)
        #expect(sqlite3_exec(raw, "PRAGMA user_version=7;", nil, nil, nil) == SQLITE_OK)
        sqlite3_close(raw)

        let now = Date()
        let db = HistoryDatabase(file: url)
        db.waitUntilReady()
        db.insert(HistorySample(time: now, avgTemp: 40, hottestTemp: 50, gpuTemp: nil, fanRPM: nil,
                                cpuUsage: 10, memoryGB: 8, thermalState: "Nominal", batteryPercent: nil,
                                gpuUsage: nil, gpuMemoryGB: nil, netInBps: 1, netOutBps: nil,
                                diskReadBps: nil, diskWriteBps: nil, socWatts: nil, batteryWatts: nil))
        #expect(db.samples(range: .all, now: now, maxPoints: 600).first?.netInBps == 1)
    }

    @Test func aLockedFileIsKept() throws {
        let url = tempFile(); defer { try? FileManager.default.removeItem(at: url) }
        var raw: OpaquePointer?
        #expect(sqlite3_open(url.path, &raw) == SQLITE_OK)
        #expect(sqlite3_exec(raw, "CREATE TABLE keep (id INTEGER); PRAGMA user_version=7; BEGIN EXCLUSIVE;", nil, nil, nil) == SQLITE_OK)

        let db = HistoryDatabase(file: url)
        db.waitUntilReady()
        #expect(sqlite3_exec(raw, "COMMIT;", nil, nil, nil) == SQLITE_OK)
        sqlite3_close(raw)
        #expect(sqlite3_open(url.path, &raw) == SQLITE_OK)
        defer { sqlite3_close(raw) }
        #expect(sqlite3_exec(raw, "SELECT count(*) FROM keep;", nil, nil, nil) == SQLITE_OK)
    }
}
