import Testing
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

struct GPUSensorTests {
    @Test func liveReadingStaysInRange() {
        guard let snapshot = GPUSampler().sample() else { return }
        if let utilization = snapshot.utilization {
            #expect(utilization >= 0 && utilization <= 100)
        }
        if let total = snapshot.memoryTotal {
            #expect(total > 0)
        }
    }
}
