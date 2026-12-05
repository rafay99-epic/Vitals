import Testing
import Foundation
import Synchronization
@testable import VitalsCore
import VitalsSnapshot

/// widget.json: the app's snapshot survives the trip to the extension, goes
/// stale after 30 minutes, and the writer keeps to its 10 s write and 60 s
/// reload limits, writing nothing while no widget is placed.
struct WidgetSnapshotTests {
    private static let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    private func snapshot(at time: Date = t0) -> WidgetSnapshot {
        WidgetSnapshot(
            takenAt: time, channel: "dev", temperatureUnit: .fahrenheit,
            cpu: .init(temperature: 52.5, usage: 31, coreCount: 10, thermal: .fair,
                       temperatureHistory: [50, 51, 52.5], usageHistory: [20, 31]),
            memory: .init(used: 12_000_000_000, total: 16_000_000_000, pressure: .warning, usedHistory: [11e9, 12e9]),
            gpu: .init(utilization: nil, memoryUsed: 2_000_000_000),
            fans: .init(fans: []),
            battery: nil,
            network: .init(downPerSec: 1200, upPerSec: 0, downHistory: [1000, 1200], interface: "Wi-Fi"),
            disk: .init(readPerSec: 5e6, writePerSec: 1e6),
            storage: .init(free: 100, total: 400)
        )
    }

    @Test func roundTripsThroughJSON() throws {
        let original = snapshot()
        #expect(try WidgetSnapshot.decode(original.encoded()) == original)
    }

    @Test func missingReadingsStayMissing() throws {
        let decoded = try WidgetSnapshot.decode(snapshot().encoded())
        #expect(decoded.battery == nil)
        #expect(decoded.gpu?.utilization == nil)
        #expect(decoded.fans?.fans.isEmpty == true)
    }

    @Test func goesStaleAfterThirtyMinutes() {
        let s = snapshot()
        #expect(WidgetState(snapshot: s, at: Self.t0.addingTimeInterval(30 * 60)) == .live(s))
        #expect(WidgetState(snapshot: s, at: Self.t0.addingTimeInterval(30 * 60 + 1)) == .stale(since: Self.t0))
        #expect(s.staleAt == Self.t0.addingTimeInterval(30 * 60))
        #expect(WidgetState(snapshot: nil, at: Self.t0) == .waiting)
    }

    // MARK: Writer

    private final class FakeCenter: Sendable {
        let placed: Mutex<Set<String>>
        let reloads = Mutex<[Set<String>]>([])

        init(placed: Set<String>) { self.placed = Mutex(placed) }

        var center: WidgetSnapshotWriter.Center {
            WidgetSnapshotWriter.Center(
                placedKinds: { self.placed.withLock { $0 } },
                reload: { kinds in self.reloads.withLock { $0.append(kinds) } }
            )
        }
    }

    private func tempFile() -> URL {
        FileManager.default.temporaryDirectory
            .appendingPathComponent("vitals-widget-\(UUID().uuidString)")
            .appendingPathComponent(WidgetSnapshot.fileName)
    }

    @MainActor @Test func writesNothingWithoutAPlacedWidget() async {
        let url = tempFile()
        let fake = FakeCenter(placed: [])
        let writer = WidgetSnapshotWriter(fileURL: url, center: fake.center) { $0() }
        await writer.refreshPlacedKinds()
        #expect(!writer.isDue(at: Self.t0))
        writer.write(snapshot(), at: Self.t0)
        #expect(!FileManager.default.fileExists(atPath: url.path))
        #expect(fake.reloads.withLock { $0 }.isEmpty)
    }

    @MainActor @Test func throttlesWritesAndReloads() async throws {
        let url = tempFile()
        let fake = FakeCenter(placed: ["cpu"])
        let writer = WidgetSnapshotWriter(fileURL: url, center: fake.center) { $0() }
        await writer.refreshPlacedKinds()

        #expect(writer.isDue(at: Self.t0))
        writer.write(snapshot(), at: Self.t0)
        #expect(WidgetSnapshot.read(from: url) == snapshot())
        #expect(fake.reloads.withLock { $0 } == [["cpu"]])

        // Within 10 s: not due.
        #expect(!writer.isDue(at: Self.t0.addingTimeInterval(9)))
        // At 10 s: due and written, but no reload until 60 s have passed.
        let t10 = Self.t0.addingTimeInterval(10)
        #expect(writer.isDue(at: t10))
        writer.write(snapshot(at: t10), at: t10)
        #expect(WidgetSnapshot.read(from: url)?.takenAt == t10)
        #expect(fake.reloads.withLock { $0 }.count == 1)

        let t60 = Self.t0.addingTimeInterval(60)
        writer.write(snapshot(at: t60), at: t60)
        #expect(fake.reloads.withLock { $0 }.count == 2)
    }

    @MainActor @Test func samplesTheGPUOnlyForWidgetsThatShowIt() async {
        let fake = FakeCenter(placed: ["memory"])
        let writer = WidgetSnapshotWriter(fileURL: tempFile(), center: fake.center) { $0() }
        await writer.refreshPlacedKinds()
        #expect(!writer.wantsGPU)
        fake.placed.withLock { $0 = ["memory", "combined"] }
        await writer.refreshPlacedKinds()
        #expect(writer.wantsGPU)
    }

    @MainActor @Test func isOffWithoutAnAppGroup() {
        let writer = WidgetSnapshotWriter(appGroup: nil)
        #expect(!writer.isDue(at: Self.t0))
    }
}
