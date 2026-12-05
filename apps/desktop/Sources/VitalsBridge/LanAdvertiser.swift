import Foundation
import dnssd
import SystemConfiguration
import VitalsContracts
import VitalsMachine

@MainActor
@Observable
package final class LanAdvertiser {
    package struct Advert: Equatable {
        package let name: String
        package let port: Int
        package let key: String
        package let channel: String

        package init(name: String, port: Int, key: String, channel: String) {
            self.name = name
            self.port = port
            self.key = key
            self.channel = channel
        }
    }

    package static let serviceType = "_vitals._tcp"

    package private(set) var advertised: Advert?

    @ObservationIgnored private var listener: GatewayStatus.Lan?
    @ObservationIgnored private var service: DNSServiceRef?
    @ObservationIgnored private var nameWatch: SCDynamicStore?

    package func update(_ lan: GatewayStatus.Lan?) {
        listener = lan
        if lan == nil { stopWatchingName() } else { watchName() }
        let next = lan.map { Advert(name: Self.computerName, port: $0.port, key: $0.key, channel: Channel.current.rawValue) }
        guard next != advertised else { return }
        unregister()
        if let next { register(next) }
    }

    private func register(_ advert: Advert) {
        let txt = Self.txtRecord(advert)
        var ref: DNSServiceRef?
        let context = Unmanaged.passUnretained(self).toOpaque()
        let error = txt.withUnsafeBytes { bytes in
            DNSServiceRegister(
                &ref, 0, 0, advert.name, Self.serviceType, nil, nil,
                UInt16(clamping: advert.port).bigEndian, UInt16(bytes.count), bytes.baseAddress,
                { _, _, error, _, _, _, context in
                    guard error != kDNSServiceErr_NoError, let context else { return }
                    let advertiser = Unmanaged<LanAdvertiser>.fromOpaque(context).takeUnretainedValue()
                    MainActor.assumeIsolated { advertiser.registrationFailed(error) }
                },
                context
            )
        }
        guard error == kDNSServiceErr_NoError, let ref else {
            Log.notice(.remote, "Bonjour registration failed (\(error))")
            return
        }
        let queued = DNSServiceSetDispatchQueue(ref, .main)
        guard queued == kDNSServiceErr_NoError else {
            DNSServiceRefDeallocate(ref)
            Log.notice(.remote, "Bonjour registration could not attach to the main queue (\(queued))")
            return
        }
        service = ref
        advertised = advert
        Log.notice(.remote, "advertising \(Self.serviceType) on port \(advert.port)")
    }

    private func unregister() {
        if let service { DNSServiceRefDeallocate(service) }
        service = nil
        advertised = nil
    }

    private func registrationFailed(_ error: DNSServiceErrorType) {
        Log.notice(.remote, "Bonjour registration stopped (\(error))")
        unregister()
    }

    private func watchName() {
        guard nameWatch == nil else { return }
        var context = SCDynamicStoreContext(version: 0, info: Unmanaged.passUnretained(self).toOpaque(), retain: nil, release: nil, copyDescription: nil)
        guard let store = SCDynamicStoreCreate(nil, "Vitals.LanAdvertiser" as CFString, { _, _, info in
            guard let info else { return }
            let advertiser = Unmanaged<LanAdvertiser>.fromOpaque(info).takeUnretainedValue()
            MainActor.assumeIsolated { advertiser.update(advertiser.listener) }
        }, &context) else { return }
        let keys = [SCDynamicStoreKeyCreateComputerName(nil)] as CFArray
        guard SCDynamicStoreSetNotificationKeys(store, keys, nil), SCDynamicStoreSetDispatchQueue(store, .main) else { return }
        nameWatch = store
    }

    private func stopWatchingName() {
        if let nameWatch { SCDynamicStoreSetDispatchQueue(nameWatch, nil) }
        nameWatch = nil
    }

    package nonisolated static var computerName: String { SCDynamicStoreCopyComputerName(nil, nil) as String? ?? "Mac" }

    package nonisolated static func txtRecord(_ advert: Advert) -> [UInt8] {
        ["k=\(advert.key)", "n=\(advert.name)", "c=\(advert.channel)", "v=1"].flatMap { entry -> [UInt8] in
            let bytes = Array(entry.utf8.prefix(255))
            return [UInt8(bytes.count)] + bytes
        }
    }

    package nonisolated static func lanAddresses() -> [String] {
        var head: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&head) == 0, let first = head else { return [] }
        defer { freeifaddrs(head) }
        return sequence(first: first, next: { $0.pointee.ifa_next }).compactMap { entry -> String? in
            let ifa = entry.pointee
            let flags = Int32(ifa.ifa_flags)
            guard let addr = ifa.ifa_addr, addr.pointee.sa_family == UInt8(AF_INET),
                  flags & IFF_UP != 0, flags & IFF_RUNNING != 0, flags & IFF_LOOPBACK == 0,
                  String(cString: ifa.ifa_name).hasPrefix("en") else { return nil }
            var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            guard getnameinfo(addr, socklen_t(addr.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST) == 0 else { return nil }
            return String(bytes: host.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, encoding: .utf8)
        }
    }

    package init() {}
}
