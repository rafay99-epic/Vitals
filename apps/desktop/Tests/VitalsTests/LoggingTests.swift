import Testing
import Foundation
@testable import Vitals
@testable import VitalsBridge
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

struct LoggingTests {
    @Test func levelsOrderBySeverity() {
        #expect(LogLevel.debug < LogLevel.notice)
        #expect(LogLevel.notice < LogLevel.error)
        #expect(LogLevel.error < LogLevel.fault)

        #expect(LogLevel.fault < LogLevel.off)
    }

    @Test func settingChoicesAreTheFourStops() {
        #expect(LogLevel.settingChoices == [.off, .error, .notice, .debug])
    }

    @Test func errorInfoCapturesDomainCodeAndUnderlying() {
        let underlying = NSError(domain: "POSIXErrorDomain", code: 2,
                                 userInfo: [NSLocalizedDescriptionKey: "No such file"])
        let error = NSError(domain: "NSCocoaErrorDomain", code: 260,
                            userInfo: [
                                NSLocalizedDescriptionKey: "The file couldn't be opened.",
                                NSUnderlyingErrorKey: underlying,
                            ])
        let info = Log.ErrorInfo(error)

        #expect(info.domain == "NSCocoaErrorDomain")
        #expect(info.code == 260)
        #expect(info.description == "The file couldn't be opened.")
        #expect(info.underlying?.contains("No such file") == true)
        #expect(info.underlying?.contains("POSIXErrorDomain") == true)

        #expect(info.inline.contains("NSCocoaErrorDomain 260"))
    }

    @Test func errorInfoWithoutUnderlyingIsNil() {
        let info = Log.ErrorInfo(URLError(.notConnectedToInternet))
        #expect(info.domain == NSURLErrorDomain)
        #expect(info.code == URLError.notConnectedToInternet.rawValue)
        #expect(info.underlying == nil)
    }

    @Test func entryRoundTripsThroughJSON() throws {
        let entry = Log.Entry(
            id: UUID(), time: Date(timeIntervalSince1970: 1_700_000_000), session: "abcd1234",
            level: .error, category: .updater, message: "boom",
            source: Log.Source(file: "Updater.swift", function: "check()", line: 42),
            error: Log.ErrorInfo(URLError(.timedOut))
        )
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let decoded = try decoder.decode(Log.Entry.self, from: encoder.encode(entry))
        #expect(decoded == entry)
    }
}
