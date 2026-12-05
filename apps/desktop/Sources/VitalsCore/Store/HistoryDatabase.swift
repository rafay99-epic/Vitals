import Foundation
import SQLite3
import VitalsContracts
import VitalsMachine

/// Logged readings and fired alerts in one SQLite database in the data home.
///
/// One connection on a serial queue: writes (`append`, `recordAlert`) are
/// fire-and-forget so the main-thread tick never blocks on disk; reads run `sync`
/// and must be called off the main thread.
package final class HistoryDatabase: @unchecked Sendable {
    package static let shared = HistoryDatabase(file: DataHome.historyDatabaseFile)

    /// One row of readings to log.
    package struct Entry {
        package let averageTemp: Double
        package let hottestTemp: Double
        package let gpuTemp: Double?
        package let fanRPM: Double?
        package let cpuUsage: Double
        package let memoryUsedGB: Double
        package let thermalState: String
        package let batteryPercent: Double?
        package let gpuUsage: Double?
        package let gpuMemoryGB: Double?
        package let netInBps: Double?
        package let netOutBps: Double?
        package let diskReadBps: Double?
        package let diskWriteBps: Double?
        package let socWatts: Double?
        package let batteryWatts: Double?

        package init(averageTemp: Double, hottestTemp: Double, gpuTemp: Double? = nil, fanRPM: Double? = nil, cpuUsage: Double, memoryUsedGB: Double, thermalState: String, batteryPercent: Double? = nil, gpuUsage: Double? = nil, gpuMemoryGB: Double? = nil, netInBps: Double? = nil, netOutBps: Double? = nil, diskReadBps: Double? = nil, diskWriteBps: Double? = nil, socWatts: Double? = nil, batteryWatts: Double? = nil) {
            self.averageTemp = averageTemp
            self.hottestTemp = hottestTemp
            self.gpuTemp = gpuTemp
            self.fanRPM = fanRPM
            self.cpuUsage = cpuUsage
            self.memoryUsedGB = memoryUsedGB
            self.thermalState = thermalState
            self.batteryPercent = batteryPercent
            self.gpuUsage = gpuUsage
            self.gpuMemoryGB = gpuMemoryGB
            self.netInBps = netInBps
            self.netOutBps = netOutBps
            self.diskReadBps = diskReadBps
            self.diskWriteBps = diskWriteBps
            self.socWatts = socWatts
            self.batteryWatts = batteryWatts
        }
    }

    private let queue = DispatchQueue(label: "com.vitals.history-db")
    private var db: OpaquePointer?
    private let dbFile: URL
    /// Every store keeps this many days, the same `RETENTION_DAYS` the gateway
    /// uses (`packages/contracts`, pinned by a fixture test). 30 days at one row
    /// per 10 s is about 260k rows.
    package static let retentionDays = 30

    /// Bytes on disk, counting the WAL and SHM sidecars (recent rows sit in
    /// `-wal` until a checkpoint). Zero when nothing has been logged yet.
    package static var fileBytes: UInt64 {
        let base = DataHome.historyDatabaseFile.path
        return [base, base + "-wal", base + "-shm"].reduce(0) { sum, path in
            sum + ((try? FileManager.default.attributesOfItem(atPath: path)[.size] as? UInt64) ?? 0)
        }
    }
    private static let retention = TimeInterval(retentionDays * 86_400)
    /// The sweep runs this long after launch, then every `sweepInterval`.
    private static let firstSweepDelay: TimeInterval = 60
    private static let sweepInterval: TimeInterval = 6 * 3_600
    private static let prunePage = 2_000

    package init(file: URL) {
        self.dbFile = file
        // Async: `shared` is first touched by the main-thread tick. Every later
        // operation queues behind this, so it always runs after `open`.
        queue.async { self.open() }
    }

    deinit {
        if let db { sqlite3_close(db) }
    }

    /// Blocks until `open` has finished, for tests.
    package func waitUntilReady() { queue.sync {} }

    // MARK: Setup

    private func open() {
        let fm = FileManager.default
        try? fm.createDirectory(at: dbFile.deletingLastPathComponent(), withIntermediateDirectories: true)

        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX
        guard sqlite3_open_v2(dbFile.path, &db, flags, nil) == SQLITE_OK else {
            Log.error(.history, "couldn't open history database: \(lastErrorMessage)")
            if let db { sqlite3_close(db) }
            db = nil
            return
        }

        // WAL keeps a reader (the History view) and the writer (the tick) from
        // blocking each other; NORMAL sync is the right durability/speed trade for
        // best-effort telemetry; busy_timeout avoids spurious "database is locked".
        exec("PRAGMA journal_mode=WAL;")
        exec("PRAGMA synchronous=NORMAL;")
        exec("PRAGMA busy_timeout=3000;")
        createSchema()
        scheduleSweep(after: Self.firstSweepDelay)
    }

    private func scheduleSweep(after delay: TimeInterval) {
        queue.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self else { return }
            self.prune(now: Date())
            self.scheduleSweep(after: Self.sweepInterval)
        }
    }

    private func createSchema() {
        // `ts` is epoch milliseconds. `id` is the implicit rowid (monotonic), used
        // for even down-sampling. `ts UNIQUE` dedups (INSERT OR IGNORE) and indexes
        // it for range scans.
        exec("""
        CREATE TABLE IF NOT EXISTS samples (
            id            INTEGER PRIMARY KEY,
            ts            INTEGER NOT NULL UNIQUE,
            avg_cpu       REAL NOT NULL,
            hottest_cpu   REAL NOT NULL,
            gpu_temp      REAL,
            fan_rpm       REAL,
            cpu_usage     REAL NOT NULL,
            memory_gb     REAL NOT NULL,
            thermal_state TEXT NOT NULL,
            battery_pct   REAL,
            gpu_usage     REAL,
            gpu_mem_gb    REAL,
            net_in_bps    REAL,
            net_out_bps   REAL,
            disk_read_bps  REAL,
            disk_write_bps REAL,
            soc_watts      REAL,
            battery_watts  REAL
        );
        """)
        // Older files lack newer columns and CREATE TABLE IF NOT EXISTS won't add
        // them. Column *presence* is the gate, not `user_version`, so a crash
        // mid-migration can't wedge the file and re-running is a no-op.
        addSampleColumnIfMissing("net_in_bps")
        addSampleColumnIfMissing("net_out_bps")
        addSampleColumnIfMissing("disk_read_bps")
        addSampleColumnIfMissing("disk_write_bps")
        addSampleColumnIfMissing("soc_watts")
        addSampleColumnIfMissing("battery_watts")
        // A fired alert is identified by when + what. Distinct alerts differ in ts
        // (the cooldown spaces repeats), so INSERT OR IGNORE loses none.
        exec("""
        CREATE TABLE IF NOT EXISTS alerts (
            id      INTEGER PRIMARY KEY,
            ts      INTEGER NOT NULL,
            message TEXT NOT NULL,
            UNIQUE(ts, message)
        );
        """)
        exec("CREATE INDEX IF NOT EXISTS idx_alerts_ts ON alerts(ts);")
        // v5: per-app energy logging was removed. Drop its table once and
        // VACUUM so the file actually shrinks (a DROP alone keeps the pages).
        if userVersion < 5 {
            exec("DROP TABLE IF EXISTS app_energy;")
            exec("VACUUM;")
        }
        // v6: 30-day retention and incremental auto-vacuum, so pruning gives
        // space back. Switching vacuum mode needs one full VACUUM; dropping the
        // rows past retention first makes it fast.
        if userVersion < 6 {
            prune(now: Date(), vacuum: false)
            exec("PRAGMA auto_vacuum=INCREMENTAL;")
            // Without a successful VACUUM the mode switch doesn't stick, so retry next launch.
            guard exec("VACUUM;") else { exec("PRAGMA user_version=5;"); return }
        }
        exec("PRAGMA user_version=6;")
    }

    /// Adds a `REAL` column to `samples` if missing. SQLite's ALTER TABLE has no
    /// IF NOT EXISTS, so existence comes from `table_info`. `column` is always a
    /// constant name, never input.
    private func addSampleColumnIfMissing(_ column: String) {
        guard let db else { return }
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, "PRAGMA table_info(samples);", -1, &stmt, nil) == SQLITE_OK else { return }
        var exists = false
        while sqlite3_step(stmt) == SQLITE_ROW {
            if text(stmt, 1) == column { exists = true; break }
        }
        sqlite3_finalize(stmt)
        guard !exists else { return }
        exec("ALTER TABLE samples ADD COLUMN \(column) REAL;")
        Log.notice(.history, "history db: added \(column) column")
    }

    // MARK: Writes

    /// Append one readings row. Fire-and-forget; the caller (the tick) throttles.
    package func append(_ entry: Entry, at now: Date = Date()) {
        queue.async { [weak self] in
            guard let self, let db = self.db else { return }

            let sql = """
            INSERT OR IGNORE INTO samples
              (ts, avg_cpu, hottest_cpu, gpu_temp, fan_rpm, cpu_usage, memory_gb, thermal_state, battery_pct, gpu_usage, gpu_mem_gb, net_in_bps, net_out_bps, disk_read_bps, disk_write_bps, soc_watts, battery_watts)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?);
            """
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else { return }
            defer { sqlite3_finalize(stmt) }
            sqlite3_bind_int64(stmt, 1, Self.millis(now))
            sqlite3_bind_double(stmt, 2, entry.averageTemp)
            sqlite3_bind_double(stmt, 3, entry.hottestTemp)
            self.bindOptional(stmt, 4, entry.gpuTemp)
            self.bindOptional(stmt, 5, entry.fanRPM)
            sqlite3_bind_double(stmt, 6, entry.cpuUsage)
            sqlite3_bind_double(stmt, 7, entry.memoryUsedGB)
            sqlite3_bind_text(stmt, 8, entry.thermalState, -1, Self.transient)
            self.bindOptional(stmt, 9, entry.batteryPercent)
            self.bindOptional(stmt, 10, entry.gpuUsage)
            self.bindOptional(stmt, 11, entry.gpuMemoryGB)
            self.bindOptional(stmt, 12, entry.netInBps)
            self.bindOptional(stmt, 13, entry.netOutBps)
            self.bindOptional(stmt, 14, entry.diskReadBps)
            self.bindOptional(stmt, 15, entry.diskWriteBps)
            self.bindOptional(stmt, 16, entry.socWatts)
            self.bindOptional(stmt, 17, entry.batteryWatts)
            sqlite3_step(stmt)
        }
    }

    /// Record a fired alert (best-effort, fire-and-forget).
    package func recordAlert(message: String, at time: Date) {
        queue.async { [weak self] in
            guard let self, let db = self.db else { return }
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, "INSERT OR IGNORE INTO alerts (ts, message) VALUES (?,?);", -1, &stmt, nil) == SQLITE_OK
            else { return }
            defer { sqlite3_finalize(stmt) }
            sqlite3_bind_int64(stmt, 1, Self.millis(time))
            sqlite3_bind_text(stmt, 2, message, -1, Self.transient)
            sqlite3_step(stmt)
        }
    }

    // MARK: Reads

    /// Readings within `range`, oldest→newest. Over `maxPoints` rows it thins in
    /// SQL (every Nth rowid) so "all" never loads the whole table.
    /// `HistoryReader.load` does the final exact down-sample.
    package func samples(range: HistoryRange, now: Date, maxPoints: Int) -> [HistorySample] {
        queue.sync {
            guard let db else { return [] }
            let cutoff: Int64 = range.seconds.map { Self.millis(now.addingTimeInterval(-$0)) } ?? 0

            let count = scalarCount("SELECT COUNT(*) FROM samples WHERE ts >= ?;", cutoff)
            guard count > 0 else { return [] }
            let stride = maxPoints > 0 ? max(1, count / Int64(maxPoints)) : 1

            // `cutoff` and `stride` are computed Int64s, never input, so inlining
            // is safe. The thinned query also pins the true first/last rows so the
            // chart's endpoints are real readings.
            var sql = "SELECT ts, avg_cpu, hottest_cpu, gpu_temp, fan_rpm, cpu_usage, memory_gb, thermal_state, battery_pct, gpu_usage, gpu_mem_gb, net_in_bps, net_out_bps, disk_read_bps, disk_write_bps, soc_watts, battery_watts FROM samples WHERE ts >= \(cutoff)"
            if stride > 1 {
                sql += " AND (id % \(stride) = 0"
                    + " OR id = (SELECT MIN(id) FROM samples WHERE ts >= \(cutoff))"
                    + " OR id = (SELECT MAX(id) FROM samples WHERE ts >= \(cutoff)))"
            }
            sql += " ORDER BY ts ASC;"

            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else { return [] }
            defer { sqlite3_finalize(stmt) }

            var out: [HistorySample] = []
            while sqlite3_step(stmt) == SQLITE_ROW {
                out.append(HistorySample(
                    time: Self.date(sqlite3_column_int64(stmt, 0)),
                    avgTemp: sqlite3_column_double(stmt, 1),
                    hottestTemp: sqlite3_column_double(stmt, 2),
                    gpuTemp: optionalDouble(stmt, 3),
                    fanRPM: optionalDouble(stmt, 4),
                    cpuUsage: sqlite3_column_double(stmt, 5),
                    memoryGB: sqlite3_column_double(stmt, 6),
                    thermalState: text(stmt, 7),
                    batteryPercent: optionalDouble(stmt, 8),
                    gpuUsage: optionalDouble(stmt, 9),
                    gpuMemoryGB: optionalDouble(stmt, 10),
                    netInBps: optionalDouble(stmt, 11),
                    netOutBps: optionalDouble(stmt, 12),
                    diskReadBps: optionalDouble(stmt, 13),
                    diskWriteBps: optionalDouble(stmt, 14),
                    socWatts: optionalDouble(stmt, 15),
                    batteryWatts: optionalDouble(stmt, 16)
                ))
            }
            return out
        }
    }

    /// The most recent fired alerts, newest first. `id DESC` breaks ts ties so the
    /// order is deterministic (insertion order) rather than arbitrary.
    package struct Bucket: Equatable, Sendable {
        package let time: Int64
        package let min: Double
        package let avg: Double
        package let max: Double

        package init(time: Int64, min: Double, avg: Double, max: Double) {
            self.time = time
            self.min = min
            self.avg = avg
            self.max = max
        }
    }

    package static let seriesColumns: [String: String] = [
        "cpu": "cpu_usage",
        "gpu": "gpu_usage",
        "cpuTemp": "avg_cpu",
        "gpuTemp": "gpu_temp",
        "fanRpm": "fan_rpm",
        "memoryUsedGb": "memory_gb",
        "battery": "battery_pct",
        "socWatts": "soc_watts",
        "batteryWatts": "battery_watts",
        "networkIn": "net_in_bps",
        "networkOut": "net_out_bps",
        "diskRead": "disk_read_bps",
        "diskWrite": "disk_write_bps"
    ]

    package func buckets(series: String, from: Int64, to: Int64, points: Int) -> [Bucket]? {
        guard let column = Self.seriesColumns[series], to > from, points > 0 else { return nil }
        let width = max(1, (to - from) / Int64(points))
        return queue.sync {
            guard let db else { return [] }
            let sql = """
            SELECT (ts - ?1) / ?3 AS bucket, min(\(column)), avg(\(column)), max(\(column))
            FROM samples WHERE ts >= ?1 AND ts < ?2 AND \(column) IS NOT NULL
            GROUP BY bucket ORDER BY bucket;
            """
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else { return [] }
            defer { sqlite3_finalize(stmt) }
            sqlite3_bind_int64(stmt, 1, from)
            sqlite3_bind_int64(stmt, 2, to)
            sqlite3_bind_int64(stmt, 3, width)
            var result: [Bucket] = []
            while sqlite3_step(stmt) == SQLITE_ROW {
                result.append(Bucket(
                    time: from + sqlite3_column_int64(stmt, 0) * width,
                    min: sqlite3_column_double(stmt, 1),
                    avg: sqlite3_column_double(stmt, 2),
                    max: sqlite3_column_double(stmt, 3)
                ))
            }
            return result
        }
    }

    package func recentAlerts(limit: Int) -> [AlertEvent] {
        queue.sync {
            guard let db else { return [] }
            var stmt: OpaquePointer?
            guard sqlite3_prepare_v2(db, "SELECT ts, message FROM alerts ORDER BY ts DESC, id DESC LIMIT ?;", -1, &stmt, nil) == SQLITE_OK
            else { return [] }
            defer { sqlite3_finalize(stmt) }
            sqlite3_bind_int64(stmt, 1, Int64(limit))
            var out: [AlertEvent] = []
            while sqlite3_step(stmt) == SQLITE_ROW {
                out.append(AlertEvent(time: Self.date(sqlite3_column_int64(stmt, 0)), message: text(stmt, 1)))
            }
            return out
        }
    }

    // MARK: Maintenance

    /// Drops readings and alerts older than `retentionDays`, in pages so a big
    /// backlog never holds the write lock for long, then returns the freed pages
    /// to the file system. Must run on `queue`.
    private func prune(now: Date, vacuum: Bool = true) {
        guard db != nil else { return }
        let cutoff = Self.millis(now.addingTimeInterval(-Self.retention))
        for table in ["samples", "alerts"] {
            while deletePage(from: table, olderThan: cutoff) == Self.prunePage {}
        }
        if vacuum { exec("PRAGMA incremental_vacuum;") }
    }

    /// Deletes up to one page of rows older than `cutoff`; returns how many went.
    /// `table` is always one of two constant names, never input.
    private func deletePage(from table: String, olderThan cutoff: Int64) -> Int {
        guard let db else { return 0 }
        var stmt: OpaquePointer?
        let sql = "DELETE FROM \(table) WHERE id IN (SELECT id FROM \(table) WHERE ts < ? LIMIT \(Self.prunePage));"
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else { return 0 }
        defer { sqlite3_finalize(stmt) }
        sqlite3_bind_int64(stmt, 1, cutoff)
        guard sqlite3_step(stmt) == SQLITE_DONE else { return 0 }
        return Int(sqlite3_changes(db))
    }

    /// Runs the retention sweep now and waits for it, for tests.
    package func pruneNow(at now: Date) { queue.sync { prune(now: now) } }

    /// Deletes every reading and alert and shrinks the file. Settings → Data.
    package func clearAll(completion: @escaping @Sendable () -> Void = {}) {
        queue.async { [weak self] in
            self?.exec("DELETE FROM samples;")
            self?.exec("DELETE FROM alerts;")
            self?.exec("VACUUM;")
            completion()
        }
    }

    /// Insert one sample synchronously. For tests.
    package func insert(_ sample: HistorySample) {
        queue.sync { _ = insertSampleUnsafe(sample) }
    }

    /// Insert one sample; must already be on `queue`. Returns whether a row was added.
    private func insertSampleUnsafe(_ s: HistorySample) -> Bool {
        guard let db else { return false }
        let sql = """
        INSERT OR IGNORE INTO samples
          (ts, avg_cpu, hottest_cpu, gpu_temp, fan_rpm, cpu_usage, memory_gb, thermal_state, battery_pct, gpu_usage, gpu_mem_gb, net_in_bps, net_out_bps, disk_read_bps, disk_write_bps, soc_watts, battery_watts)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?);
        """
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else { return false }
        defer { sqlite3_finalize(stmt) }
        sqlite3_bind_int64(stmt, 1, Self.millis(s.time))
        sqlite3_bind_double(stmt, 2, s.avgTemp)
        sqlite3_bind_double(stmt, 3, s.hottestTemp)
        bindOptional(stmt, 4, s.gpuTemp)
        bindOptional(stmt, 5, s.fanRPM)
        sqlite3_bind_double(stmt, 6, s.cpuUsage)
        sqlite3_bind_double(stmt, 7, s.memoryGB)
        sqlite3_bind_text(stmt, 8, s.thermalState, -1, Self.transient)
        bindOptional(stmt, 9, s.batteryPercent)
        bindOptional(stmt, 10, s.gpuUsage)
        bindOptional(stmt, 11, s.gpuMemoryGB)
        bindOptional(stmt, 12, s.netInBps)
        bindOptional(stmt, 13, s.netOutBps)
        bindOptional(stmt, 14, s.diskReadBps)
        bindOptional(stmt, 15, s.diskWriteBps)
        bindOptional(stmt, 16, s.socWatts)
        bindOptional(stmt, 17, s.batteryWatts)
        return sqlite3_step(stmt) == SQLITE_DONE && sqlite3_changes(db) > 0
    }

    // MARK: SQLite helpers

    private var userVersion: Int64 {
        guard let db else { return 0 }
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, "PRAGMA user_version;", -1, &stmt, nil) == SQLITE_OK else { return 0 }
        defer { sqlite3_finalize(stmt) }
        return sqlite3_step(stmt) == SQLITE_ROW ? sqlite3_column_int64(stmt, 0) : 0
    }

    /// SQLite wants to know whether a bound string outlives the bind; TRANSIENT
    /// tells it to copy, which is always correct here.
    private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    private static func millis(_ date: Date) -> Int64 { Int64((date.timeIntervalSince1970 * 1000).rounded()) }
    private static func date(_ millis: Int64) -> Date { Date(timeIntervalSince1970: Double(millis) / 1000) }

    @discardableResult
    private func exec(_ sql: String) -> Bool {
        guard let db else { return false }
        guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else {
            Log.notice(.history, "history db exec failed: \(lastErrorMessage)")
            return false
        }
        return true
    }

    private func scalarCount(_ sql: String, _ bind: Int64) -> Int64 {
        guard let db else { return 0 }
        var stmt: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else { return 0 }
        defer { sqlite3_finalize(stmt) }
        sqlite3_bind_int64(stmt, 1, bind)
        return sqlite3_step(stmt) == SQLITE_ROW ? sqlite3_column_int64(stmt, 0) : 0
    }

    private func bindOptional(_ stmt: OpaquePointer?, _ index: Int32, _ value: Double?) {
        if let value { sqlite3_bind_double(stmt, index, value) } else { sqlite3_bind_null(stmt, index) }
    }

    private func optionalDouble(_ stmt: OpaquePointer?, _ index: Int32) -> Double? {
        sqlite3_column_type(stmt, index) == SQLITE_NULL ? nil : sqlite3_column_double(stmt, index)
    }

    private func text(_ stmt: OpaquePointer?, _ index: Int32) -> String {
        sqlite3_column_text(stmt, index).map { String(cString: $0) } ?? ""
    }

    private var lastErrorMessage: String {
        db.flatMap { sqlite3_errmsg($0) }.map { String(cString: $0) } ?? "unknown error"
    }
}
