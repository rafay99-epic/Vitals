import Foundation
import IOKit
import PrivateSensors

/// Read-only client for the System Management Controller (fan state).
package final class SMC {
    package struct Fan: Identifiable, Equatable {
        package let id: Int
        package let rpm: Double
        package let minRPM: Double
        package let maxRPM: Double
        package let targetRPM: Double
        /// nil when the mode key is unavailable on this machine.
        package let isManual: Bool?

        package init(id: Int, rpm: Double, minRPM: Double, maxRPM: Double, targetRPM: Double, isManual: Bool? = nil) {
            self.id = id
            self.rpm = rpm
            self.minRPM = minRPM
            self.maxRPM = maxRPM
            self.targetRPM = targetRPM
            self.isManual = isManual
        }
    }

    package struct SMCError: LocalizedError {
        package let message: String
        package var errorDescription: String? { message }

        package init(message: String) {
            self.message = message
        }
    }

    private let connection: io_connect_t

    /// A key's type and size never change but cost a kernel round-trip to fetch.
    /// Missing keys (no F0Md on some machines) are cached too so they aren't
    /// re-queried every tick.
    private var keyInfoCache: [UInt32: SMCKeyInfoData] = [:]
    private var missingKeys: Set<UInt32> = []

    package init?() {
        let service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("AppleSMC"))
        guard service != 0 else {
            Log.noticeOnce(.smc, key: "smc-no-service", "AppleSMC service not found — fan readings are unavailable")
            return nil
        }
        defer { IOObjectRelease(service) }

        var conn: io_connect_t = 0
        let result = IOServiceOpen(service, mach_task_self_, 0, &conn)
        guard result == kIOReturnSuccess else {
            Log.noticeOnce(.smc, key: "smc-open-failed", "couldn't open the AppleSMC connection (IOServiceOpen \(result)) — no fan readings")
            return nil
        }
        connection = conn
    }

    deinit {
        IOServiceClose(connection)
    }

    // MARK: - Fans

    /// Fan count straight from the SMC, readable before the first sample.
    package var fanCount: Int { read("FNum").map { max(0, Int($0)) } ?? 0 }

    /// Fan count and rated limits are fixed by the hardware, so they're read
    /// once; each tick then reads only the live keys.
    private lazy var fanLimits: [(min: Double, max: Double)] = {
        guard let count = read("FNum").map({ Int($0) }), count > 0 else { return [] }
        return (0..<min(count, 10)).map { (min: read("F\($0)Mn") ?? 0, max: read("F\($0)Mx") ?? 0) }
    }()

    package func fans() -> [Fan] {
        fanLimits.enumerated().compactMap { i, limits in
            guard let rpm = read("F\(i)Ac") else { return nil }
            return Fan(
                id: i,
                rpm: rpm,
                minRPM: limits.min,
                maxRPM: limits.max,
                targetRPM: read("F\(i)Tg") ?? 0,
                isManual: read("F\(i)Md").map { $0 > 0.5 }
            )
        }
    }

    // MARK: - Key access

    /// Nil if the key is missing or its type isn't decoded.
    package func read(_ key: String) -> Double? {
        guard let keyCode = Self.fourCC(key), let info = keyInfo(for: keyCode) else { return nil }

        var readInput = SMCParamStruct()
        readInput.key = keyCode
        readInput.keyInfo.dataSize = info.dataSize
        readInput.data8 = UInt8(VITALS_SMC_CMD_READ_KEY)
        guard let output = call(&readInput).output, output.result == 0 else { return nil }

        let bytes = withUnsafeBytes(of: output.bytes) { Array($0.prefix(Int(info.dataSize))) }
        return Self.decode(bytes, type: info.dataType)
    }

    private func keyInfo(for keyCode: UInt32) -> SMCKeyInfoData? {
        if let cached = keyInfoCache[keyCode] { return cached }
        guard !missingKeys.contains(keyCode) else { return nil }

        var input = SMCParamStruct()
        input.key = keyCode
        input.data8 = UInt8(VITALS_SMC_CMD_GET_KEY_INFO)
        guard let info = call(&input).output, info.result == 0, info.keyInfo.dataSize > 0 else {
            missingKeys.insert(keyCode)
            return nil
        }
        keyInfoCache[keyCode] = info.keyInfo
        return info.keyInfo
    }

    private func call(_ input: inout SMCParamStruct) -> (status: kern_return_t, output: SMCParamStruct?) {
        var output = SMCParamStruct()
        var outputSize = MemoryLayout<SMCParamStruct>.stride
        let status = IOConnectCallStructMethod(
            connection,
            UInt32(VITALS_SMC_SELECTOR_YPC_EVENT),
            &input,
            MemoryLayout<SMCParamStruct>.stride,
            &output,
            &outputSize
        )
        return (status, status == kIOReturnSuccess ? output : nil)
    }

    // MARK: - Codecs

    // `flt ` is native byte order; the integer and fixed-point types are big-endian.
    private static func decode(_ bytes: [UInt8], type: UInt32) -> Double? {
        switch string(fromFourCC: type) {
        case "flt ":
            guard bytes.count >= 4 else { return nil }
            return Double(bytes.withUnsafeBytes { $0.load(as: Float32.self) })
        case "ui8 ":
            return bytes.first.map(Double.init)
        case "ui16":
            guard bytes.count >= 2 else { return nil }
            return Double(UInt16(bytes[0]) << 8 | UInt16(bytes[1]))
        case "ui32":
            guard bytes.count >= 4 else { return nil }
            return Double(bytes.prefix(4).reduce(UInt32(0)) { $0 << 8 | UInt32($1) })
        case "sp78":
            guard bytes.count >= 2 else { return nil }
            return Double(Int16(bitPattern: UInt16(bytes[0]) << 8 | UInt16(bytes[1]))) / 256.0
        case "fpe2":
            guard bytes.count >= 2 else { return nil }
            return Double(UInt16(bytes[0]) << 8 | UInt16(bytes[1])) / 4.0
        default:
            return nil
        }
    }

    private static func fourCC(_ key: String) -> UInt32? {
        let scalars = Array(key.unicodeScalars)
        guard scalars.count == 4, scalars.allSatisfy({ $0.isASCII }) else { return nil }
        return scalars.reduce(UInt32(0)) { $0 << 8 | UInt32($1.value) }
    }

    private static func string(fromFourCC code: UInt32) -> String {
        let chars = (0..<4).reversed().map { Character(UnicodeScalar(UInt8(code >> ($0 * 8) & 0xff))) }
        return String(chars)
    }
}
