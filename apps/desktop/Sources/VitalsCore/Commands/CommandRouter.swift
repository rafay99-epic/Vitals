import Foundation
import VitalsContracts

@MainActor
package protocol CommandExecutor: AnyObject {
    func execute(_ command: RemoteCommand) async -> String?
}

@MainActor
package final class CommandRouter {
    package struct Request: Equatable {
        package let id: String
        package let deviceId: String
        package let deviceName: String
        package let command: RemoteCommand

        package init(id: String, deviceId: String, deviceName: String, command: RemoteCommand) {
            self.id = id
            self.deviceId = deviceId
            self.deviceName = deviceName
            self.command = command
        }
    }

    private struct Pending {
        let request: Request
        var receipt: WireReceipt
        let timer: Timer
    }

    package var onReceipt: (WireReceipt) -> Void = { _ in }
    package var onGraceStarted: (Request, Date) -> Void = { _, _ in }
    package var onGraceEnded: (String) -> Void = { _ in }
    package var onWillPowerOff: () -> Void = {}

    private let executor: CommandExecutor
    private let clock: () -> Date
    private var pending: [String: Pending] = [:]
    private var finished: [String: WireReceipt] = [:]
    private var finishedOrder: [String] = []
    private var running: [String: WireReceipt] = [:]

    package init(executor: CommandExecutor, clock: @escaping () -> Date = Date.init) {
        self.executor = executor
        self.clock = clock
    }

    package var pendingIds: [String] { Array(pending.keys) }

    package func run(_ request: Request) {
        if let receipt = finished[request.id] ?? pending[request.id]?.receipt ?? running[request.id] {
            onReceipt(receipt)
            return
        }
        let now = clock()
        let grace = request.command.graceSeconds
        if grace > 0 {
            let deadline = now.addingTimeInterval(TimeInterval(grace))
            let receipt = makeReceipt(request, status: .pending, created: now, deadline: deadline)
            let timer = Timer(fire: deadline, interval: 0, repeats: false) { [weak self] _ in
                MainActor.assumeIsolated { self?.fire(request.id) }
            }
            RunLoop.main.add(timer, forMode: .common)
            pending[request.id] = Pending(request: request, receipt: receipt, timer: timer)
            onReceipt(receipt)
            onGraceStarted(request, deadline)
            return
        }
        running[request.id] = makeReceipt(request, status: .running, created: now)
        Task { await execute(request, created: now) }
    }

    package func cancel(_ id: String) {
        guard let entry = pending.removeValue(forKey: id) else {
            if let receipt = finished[id] ?? running[id] { onReceipt(receipt) }
            return
        }
        entry.timer.invalidate()
        onGraceEnded(id)
        finish(makeReceipt(entry.request, status: .cancelled, created: Date(timeIntervalSince1970: TimeInterval(entry.receipt.createdAt) / 1000), finished: clock()))
    }

    package func fireNow(_ id: String) { fire(id) }

    private func fire(_ id: String) {
        guard let entry = pending.removeValue(forKey: id) else { return }
        entry.timer.invalidate()
        onGraceEnded(id)
        let created = Date(timeIntervalSince1970: TimeInterval(entry.receipt.createdAt) / 1000)
        let started = makeReceipt(entry.request, status: .running, created: created)
        running[id] = started
        switch entry.request.command {
        case .restart, .shutDown, .logOut:
            onReceipt(started)
            onWillPowerOff()
        default:
            break
        }
        Task { await execute(entry.request, created: created) }
    }

    private func execute(_ request: Request, created: Date) async {
        let error = await executor.execute(request.command)
        finish(makeReceipt(request, status: error == nil ? .done : .failed, created: created, finished: clock(), error: error))
    }

    private func finish(_ receipt: WireReceipt) {
        running.removeValue(forKey: receipt.id)
        finished[receipt.id] = receipt
        finishedOrder.append(receipt.id)
        if finishedOrder.count > 200 {
            finished.removeValue(forKey: finishedOrder.removeFirst())
        }
        onReceipt(receipt)
    }

    private func makeReceipt(
        _ request: Request,
        status: WireReceipt.Status,
        created: Date,
        deadline: Date? = nil,
        finished: Date? = nil,
        error: String? = nil
    ) -> WireReceipt {
        WireReceipt(
            id: request.id,
            kind: request.command.tag,
            deviceId: request.deviceId,
            status: status,
            createdAt: Int64(created.timeIntervalSince1970 * 1000),
            deadlineAt: deadline.map { Int64($0.timeIntervalSince1970 * 1000) },
            finishedAt: finished.map { Int64($0.timeIntervalSince1970 * 1000) },
            error: error
        )
    }
}
