import Foundation
import Darwin
import CoreWLAN
import SystemConfiguration

/// One physical interface: identity, per-second throughput, totals since boot,
/// and link state. Rates are 0 on the first sample (no previous reading).
package struct NetworkLink: Equatable, Sendable {
    package enum Kind: Sendable { case wifi, ethernet, other }
    package var name: String          // BSD name, "en0"
    package var kind: Kind
    package var displayName: String   // "Wi-Fi" / "Ethernet" / name
    package var bytesInPerSec: Double
    package var bytesOutPerSec: Double
    package var totalBytesIn: UInt64   // since boot, from the kernel counters
    package var totalBytesOut: UInt64
    package var isActive: Bool         // IFF_UP && IFF_RUNNING

    package init(name: String, kind: Kind, displayName: String, bytesInPerSec: Double, bytesOutPerSec: Double, totalBytesIn: UInt64, totalBytesOut: UInt64, isActive: Bool) {
        self.name = name
        self.kind = kind
        self.displayName = displayName
        self.bytesInPerSec = bytesInPerSec
        self.bytesOutPerSec = bytesOutPerSec
        self.totalBytesIn = totalBytesIn
        self.totalBytesOut = totalBytesOut
        self.isActive = isActive
    }
}

/// Wi-Fi association details from CoreWLAN. Fields are optional because macOS
/// withholds some: `ssid` is nil without Location permission, and an
/// unassociated radio reports no signal.
package struct WiFiInfo: Equatable, Sendable {
    package var ssid: String?          // nil when macOS withholds it (needs Location permission)
    package var rssi: Int?             // dBm
    package var noise: Int?            // dBm
    package var txRateMbps: Double?
    package var channelNumber: Int?
    package var channelBand: String?   // "2.4 GHz" / "5 GHz" / "6 GHz"

    package init(ssid: String? = nil, rssi: Int? = nil, noise: Int? = nil, txRateMbps: Double? = nil, channelNumber: Int? = nil, channelBand: String? = nil) {
        self.ssid = ssid
        self.rssi = rssi
        self.noise = noise
        self.txRateMbps = txRateMbps
        self.channelNumber = channelNumber
        self.channelBand = channelBand
    }
}

/// One tick's network reading across all counted physical interfaces.
package struct NetworkSnapshot: Equatable, Sendable {
    package var links: [NetworkLink]          // physical interfaces, active ones first
    package var totalInPerSec: Double         // sum over counted interfaces
    package var totalOutPerSec: Double
    package var totalBytesIn: UInt64
    package var totalBytesOut: UInt64
    package var wifi: WiFiInfo?               // nil when no Wi-Fi interface is powered on
    package var primaryInterfaceName: String? // default-route interface if determinable, else nil

    package init(links: [NetworkLink], totalInPerSec: Double, totalOutPerSec: Double, totalBytesIn: UInt64, totalBytesOut: UInt64, wifi: WiFiInfo? = nil, primaryInterfaceName: String? = nil) {
        self.links = links
        self.totalInPerSec = totalInPerSec
        self.totalOutPerSec = totalOutPerSec
        self.totalBytesIn = totalBytesIn
        self.totalBytesOut = totalBytesOut
        self.wifi = wifi
        self.primaryInterfaceName = primaryInterfaceName
    }
}

/// Per-interface throughput from the kernel's byte counters. Sampled off the
/// main thread by the sampler; not `@MainActor`. Rates are deltas between
/// consecutive `sample()` calls.
///
/// Counters come from `sysctl(NET_RT_IFLIST2)` → `if_data64` (true 64-bit).
/// `getifaddrs`' `if_data` counters wrap at 32 bits, so they aren't used.
package final class NetworkStats {
    private var previousCounters: [String: (bytesIn: UInt64, bytesOut: UInt64)] = [:]
    private var previousTimestamp: UInt64?  // CLOCK_UPTIME_RAW nanoseconds

    /// BSD names CoreWLAN considers Wi-Fi radios. Resolved once.
    private lazy var wifiInterfaceNames: Set<String> = Set(CWWiFiClient.shared().interfaceNames() ?? [])

    /// Loopback and virtual interfaces (VPN tunnels, AWDL, bridges, Apple helper
    /// interfaces) re-carry bytes that already crossed a physical `enX` link.
    /// Counting them would double-count traffic.
    package static let excludedPrefixes = ["lo", "utun", "awdl", "llw", "bridge", "gif", "stf", "ap", "anpi", "XHC"]

    package static func isCountedInterface(_ name: String) -> Bool {
        !excludedPrefixes.contains { name.hasPrefix($0) }
    }

    /// Wi-Fi details and default route from the last detailed read.
    private var wifi: WiFiInfo?
    private var primaryInterface: String?
    private lazy var store = SCDynamicStoreCreate(nil, "Vitals.NetworkStats" as CFString, nil, nil)

    /// `if_indextoname` walks the interface list on every call. Names are cached
    /// by index and dropped every minute, since a detached interface's index
    /// can be handed to a new one.
    private var interfaceNames: [UInt16: String] = [:]
    private var interfaceNamesAt = Date.distantPast
    private static let interfaceNamesLifetime: TimeInterval = 60

    /// One reading. Returns empty links on total failure, never nil.
    /// `includeDetails` gates the CoreWLAN and default-route reads; when false the
    /// previous details are held. Byte counters are read every call.
    package func sample(includeDetails: Bool) -> NetworkSnapshot {
        let counters = readInterfaceCounters().filter { Self.isCountedInterface($0.name) }
        let now = clock_gettime_nsec_np(CLOCK_UPTIME_RAW)
        // 0 on the first call, which makes every rate 0.
        let elapsed: TimeInterval = previousTimestamp.map { Double(now - $0) / 1_000_000_000 } ?? 0

        var links: [NetworkLink] = []
        for counter in counters {
            let previous = previousCounters[counter.name]
            let inRate = previous.map {
                CounterRate.perSecond(previous: $0.bytesIn, current: counter.bytesIn, elapsed: elapsed)
            } ?? 0
            let outRate = previous.map {
                CounterRate.perSecond(previous: $0.bytesOut, current: counter.bytesOut, elapsed: elapsed)
            } ?? 0
            let kind = classify(counter)
            links.append(NetworkLink(
                name: counter.name,
                kind: kind,
                displayName: displayName(for: counter.name, kind: kind),
                bytesInPerSec: inRate,
                bytesOutPerSec: outRate,
                totalBytesIn: counter.bytesIn,
                totalBytesOut: counter.bytesOut,
                isActive: counter.isActive
            ))
        }

        // `uniquingKeysWith`, not `uniqueKeysWithValues`: a duplicate BSD name in
        // the routing dump must not crash the app.
        previousCounters = Dictionary(counters.map {
            ($0.name, (bytesIn: $0.bytesIn, bytesOut: $0.bytesOut))
        }, uniquingKeysWith: { first, _ in first })
        previousTimestamp = now

        // Active links first, then a stable name order so the list doesn't churn.
        links.sort { a, b in
            a.isActive == b.isActive ? a.name < b.name : a.isActive
        }

        if includeDetails {
            wifi = readWiFi()
            primaryInterface = readPrimaryInterface()
        }

        let totalInPerSec = links.reduce(0) { $0 + $1.bytesInPerSec }
        let totalOutPerSec = links.reduce(0) { $0 + $1.bytesOutPerSec }
        let totalBytesIn = links.reduce(UInt64(0)) { $0 + $1.totalBytesIn }
        let totalBytesOut = links.reduce(UInt64(0)) { $0 + $1.totalBytesOut }

        return NetworkSnapshot(
            links: links,
            totalInPerSec: totalInPerSec,
            totalOutPerSec: totalOutPerSec,
            totalBytesIn: totalBytesIn,
            totalBytesOut: totalBytesOut,
            wifi: wifi,
            primaryInterfaceName: primaryInterface
        )
    }

    // MARK: - Classification

    private func classify(_ counter: InterfaceCounter) -> NetworkLink.Kind {
        if wifiInterfaceNames.contains(counter.name) { return .wifi }
        if counter.ifType == UInt8(IFT_ETHER) && counter.name.hasPrefix("en") { return .ethernet }
        return .other
    }

    private func displayName(for name: String, kind: NetworkLink.Kind) -> String {
        switch kind {
        case .wifi:     return "Wi-Fi"
        case .ethernet: return "Ethernet"
        case .other:    return name
        }
    }

    // MARK: - Kernel byte counters (sysctl NET_RT_IFLIST2 → if_data64)

    /// One `if_msghdr2` record.
    private struct InterfaceCounter {
        let name: String
        let ifType: UInt8
        let flags: Int32
        let bytesIn: UInt64
        let bytesOut: UInt64
        var isActive: Bool { (flags & IFF_UP) != 0 && (flags & IFF_RUNNING) != 0 }
    }

    /// The buffer is a packed sequence of variable-length messages: advance by
    /// each record's `ifm_msglen` and decode only `RTM_IFINFO2` records.
    private func interfaceName(_ index: UInt16) -> String? {
        if let cached = interfaceNames[index] { return cached }
        var nameBuffer = [CChar](repeating: 0, count: Int(IFNAMSIZ))
        guard if_indextoname(UInt32(index), &nameBuffer) != nil else { return nil }
        let name = String(cString: nameBuffer)
        interfaceNames[index] = name
        return name
    }

    private func readInterfaceCounters() -> [InterfaceCounter] {
        if Date().timeIntervalSince(interfaceNamesAt) >= Self.interfaceNamesLifetime {
            interfaceNames.removeAll(keepingCapacity: true)
            interfaceNamesAt = Date()
        }
        var mib: [Int32] = [CTL_NET, PF_ROUTE, 0, 0, NET_RT_IFLIST2, 0]
        var length = 0
        guard sysctl(&mib, u_int(mib.count), nil, &length, nil, 0) == 0, length > 0 else {
            Log.errorOnce(.net, key: "iflist2-size", "sysctl NET_RT_IFLIST2 sizing failed")
            return []
        }
        var buffer = [UInt8](repeating: 0, count: length)
        guard sysctl(&mib, u_int(mib.count), &buffer, &length, nil, 0) == 0 else {
            Log.errorOnce(.net, key: "iflist2-read", "sysctl NET_RT_IFLIST2 read failed")
            return []
        }

        var result: [InterfaceCounter] = []
        buffer.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return }
            var offset = 0
            while offset + MemoryLayout<UInt16>.size <= length {
                let record = base + offset
                // if_msghdr2: ifm_msglen (u_short) @0, ifm_type (u_char) @3.
                let msglen = Int(record.loadUnaligned(as: UInt16.self))
                if msglen <= 0 || offset + msglen > length { break }
                let type = record.load(fromByteOffset: 3, as: UInt8.self)
                if Int32(type) == RTM_IFINFO2 {
                    let header = record.loadUnaligned(as: if_msghdr2.self)
                    if let name = interfaceName(header.ifm_index) {
                        result.append(InterfaceCounter(
                            name: name,
                            ifType: header.ifm_data.ifi_type,
                            flags: header.ifm_flags,
                            bytesIn: header.ifm_data.ifi_ibytes,
                            bytesOut: header.ifm_data.ifi_obytes
                        ))
                    }
                }
                offset += msglen
            }
        }
        return result
    }

    // MARK: - Wi-Fi (CoreWLAN)

    /// Nil when the radio is powered off. CoreWLAN reports 0 for missing
    /// signal values, mapped to nil here.
    private func readWiFi() -> WiFiInfo? {
        guard let interface = CWWiFiClient.shared().interface(), interface.powerOn() else { return nil }
        let channel = interface.wlanChannel()
        let rssi = interface.rssiValue()
        let noise = interface.noiseMeasurement()
        let txRate = interface.transmitRate()
        return WiFiInfo(
            ssid: interface.ssid(),
            rssi: rssi != 0 ? rssi : nil,
            noise: noise != 0 ? noise : nil,
            txRateMbps: txRate > 0 ? txRate : nil,
            channelNumber: channel?.channelNumber,
            channelBand: channel.flatMap { Self.bandString($0.channelBand) }
        )
    }

    private static func bandString(_ band: CWChannelBand) -> String? {
        switch band {
        case .band2GHz: return "2.4 GHz"
        case .band5GHz: return "5 GHz"
        case .band6GHz: return "6 GHz"
        default:        return nil
        }
    }

    // MARK: - Default route

    /// Default-route interface from SystemConfiguration's global IPv4 state.
    private func readPrimaryInterface() -> String? {
        guard let store,
              let value = SCDynamicStoreCopyValue(store, "State:/Network/Global/IPv4" as CFString) as? [String: Any]
        else { return nil }
        return value["PrimaryInterface"] as? String
    }

    package init() {}
}

/// Network number formatting. Base 1000 (networking convention, not 1024).
/// `String(format:)` uses the C locale, so output is the same in every region.
package enum NetworkFormat {
    /// A throughput like "0 B/s", "540 KB/s", "1.2 MB/s".
    package static func rate(_ bytesPerSec: Double) -> String {
        let value = (bytesPerSec.isFinite && bytesPerSec > 0) ? bytesPerSec : 0
        if value < 1000 { return "\(Int(value.rounded())) B/s" }
        let kb = value / 1000
        if kb < 1000 {
            return kb >= 100 ? "\(Int(kb.rounded())) KB/s" : "\(oneDecimal(kb)) KB/s"
        }
        let mb = kb / 1000
        if mb < 1000 { return "\(oneDecimal(mb)) MB/s" }
        return "\(oneDecimal(mb / 1000)) GB/s"
    }

    /// Menu-bar-width throughput like "0B", "540K", "1.2M". Same tiers as `rate(_:)`.
    package static func compactRate(_ bytesPerSec: Double) -> String {
        let value = (bytesPerSec.isFinite && bytesPerSec > 0) ? bytesPerSec : 0
        if value < 1000 { return "\(Int(value.rounded()))B" }
        let kb = value / 1000
        if kb < 1000 { return kb >= 100 ? "\(Int(kb.rounded()))K" : "\(oneDecimal(kb))K" }
        let mb = kb / 1000
        if mb < 1000 { return "\(oneDecimal(mb))M" }
        return "\(oneDecimal(mb / 1000))G"
    }

    /// A byte total like "0 B", "1.4 GB". Integer B below 1 KB, one decimal above.
    package static func bytes(_ bytes: UInt64) -> String {
        let units = ["B", "KB", "MB", "GB", "TB", "PB"]
        var value = Double(bytes)
        var index = 0
        while value >= 1000, index < units.count - 1 {
            value /= 1000
            index += 1
        }
        if index == 0 { return "\(bytes) B" }
        return "\(oneDecimal(value)) \(units[index])"
    }

    private static func oneDecimal(_ value: Double) -> String {
        String(format: "%.1f", value)
    }
}
