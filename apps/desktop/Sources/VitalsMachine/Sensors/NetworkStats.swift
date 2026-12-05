import Foundation
import Darwin
import CoreWLAN
import SystemConfiguration

package struct NetworkLink: Equatable, Sendable {
    package enum Kind: Sendable { case wifi, ethernet, other }
    package var name: String
    package var kind: Kind
    package var displayName: String
    package var bytesInPerSec: Double
    package var bytesOutPerSec: Double
    package var totalBytesIn: UInt64
    package var totalBytesOut: UInt64
    package var isActive: Bool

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

package struct WiFiInfo: Equatable, Sendable {
    package var ssid: String?
    package var rssi: Int?
    package var noise: Int?
    package var txRateMbps: Double?
    package var channelNumber: Int?
    package var channelBand: String?

    package init(ssid: String? = nil, rssi: Int? = nil, noise: Int? = nil, txRateMbps: Double? = nil, channelNumber: Int? = nil, channelBand: String? = nil) {
        self.ssid = ssid
        self.rssi = rssi
        self.noise = noise
        self.txRateMbps = txRateMbps
        self.channelNumber = channelNumber
        self.channelBand = channelBand
    }
}

package struct NetworkSnapshot: Equatable, Sendable {
    package var links: [NetworkLink]
    package var totalInPerSec: Double
    package var totalOutPerSec: Double
    package var totalBytesIn: UInt64
    package var totalBytesOut: UInt64
    package var wifi: WiFiInfo?
    package var primaryInterfaceName: String?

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

package final class NetworkStats {
    private var previousCounters: [String: (bytesIn: UInt64, bytesOut: UInt64)] = [:]
    private var previousTimestamp: UInt64?

    private lazy var wifiInterfaceNames: Set<String> = Set(CWWiFiClient.shared().interfaceNames() ?? [])

    package static let excludedPrefixes = ["lo", "utun", "awdl", "llw", "bridge", "gif", "stf", "ap", "anpi", "XHC"]

    package static func isCountedInterface(_ name: String) -> Bool {
        !excludedPrefixes.contains { name.hasPrefix($0) }
    }

    private var wifi: WiFiInfo?
    private var primaryInterface: String?
    private lazy var store = SCDynamicStoreCreate(nil, "Vitals.NetworkStats" as CFString, nil, nil)

    private var interfaceNames: [UInt16: String] = [:]
    private var interfaceNamesAt = Date.distantPast
    private static let interfaceNamesLifetime: TimeInterval = 60

    package func sample(includeDetails: Bool) -> NetworkSnapshot {
        let counters = readInterfaceCounters().filter { Self.isCountedInterface($0.name) }
        let now = clock_gettime_nsec_np(CLOCK_UPTIME_RAW)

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

        previousCounters = Dictionary(counters.map {
            ($0.name, (bytesIn: $0.bytesIn, bytesOut: $0.bytesOut))
        }, uniquingKeysWith: { first, _ in first })
        previousTimestamp = now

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

    private struct InterfaceCounter {
        let name: String
        let ifType: UInt8
        let flags: Int32
        let bytesIn: UInt64
        let bytesOut: UInt64
        var isActive: Bool { (flags & IFF_UP) != 0 && (flags & IFF_RUNNING) != 0 }
    }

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

    private func readPrimaryInterface() -> String? {
        guard let store,
              let value = SCDynamicStoreCopyValue(store, "State:/Network/Global/IPv4" as CFString) as? [String: Any]
        else { return nil }
        return value["PrimaryInterface"] as? String
    }

    package init() {}
}

package enum NetworkFormat {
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

    package static func compactRate(_ bytesPerSec: Double) -> String {
        let value = (bytesPerSec.isFinite && bytesPerSec > 0) ? bytesPerSec : 0
        if value < 1000 { return "\(Int(value.rounded()))B" }
        let kb = value / 1000
        if kb < 1000 { return kb >= 100 ? "\(Int(kb.rounded()))K" : "\(oneDecimal(kb))K" }
        let mb = kb / 1000
        if mb < 1000 { return "\(oneDecimal(mb))M" }
        return "\(oneDecimal(mb / 1000))G"
    }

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
