import Darwin
import Foundation

/// What one finished run printed and how it exited.
package struct MoleOutput: Sendable, Equatable {
    /// The exit status, or 128 + signal number when a signal ended it.
    package let exitCode: Int32
    package let stdout: String
    package let stderr: String

    package init(exitCode: Int32, stdout: String, stderr: String) {
        self.exitCode = exitCode
        self.stdout = stdout
        self.stderr = stderr
    }
}

/// Runs one program as the leader of a new process group, with stdin from
/// /dev/null (so no TTY), cwd `/`, exactly the given environment, and every other
/// file descriptor closed. Timeout and task cancellation send SIGTERM to the
/// whole group, then SIGKILL after a grace period, so helpers the program
/// started die with it.
enum GroupProcess {
    /// Mole's own timeout helper needs about 2 s after SIGTERM to stop the children it moved into their own groups.
    static let grace: TimeInterval = 3

    static func run(
        executable: String,
        arguments: [String],
        environment: [String: String],
        timeout: Duration
    ) async throws(MoleError) -> MoleOutput {
        let process = try Spawned(executable: executable, arguments: arguments, environment: environment)
        let seconds = Double(timeout.components.seconds) + Double(timeout.components.attoseconds) / 1e18
        let result: Result<MoleOutput, MoleError> = await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                Thread.detachNewThread {
                    continuation.resume(returning: process.finish(timeout: seconds))
                }
            }
        } onCancel: {
            process.terminate(.cancelled)
        }
        return try result.get()
    }
}

/// One spawned process group and the two pipes it writes to.
private final class Spawned: @unchecked Sendable {
    let pid: pid_t
    private let stdout: PipeCollector
    private let stderr: PipeCollector
    private let exited = DispatchSemaphore(value: 0)
    private let lock = NSLock()
    private var reaped = false
    private var stopReason: MoleError?

    init(executable: String, arguments: [String], environment: [String: String]) throws(MoleError) {
        var out: [Int32] = [-1, -1]
        var err: [Int32] = [-1, -1]
        guard pipe(&out) == 0 else { throw .launchFailed(errno: errno) }
        guard pipe(&err) == 0 else {
            close(out[0]); close(out[1])
            throw .launchFailed(errno: errno)
        }

        var actions: posix_spawn_file_actions_t?
        posix_spawn_file_actions_init(&actions)
        defer { posix_spawn_file_actions_destroy(&actions) }
        posix_spawn_file_actions_addopen(&actions, 0, "/dev/null", O_RDONLY, 0)
        posix_spawn_file_actions_adddup2(&actions, out[1], 1)
        posix_spawn_file_actions_adddup2(&actions, err[1], 2)
        posix_spawn_file_actions_addchdir_np(&actions, "/")

        var attributes: posix_spawnattr_t?
        posix_spawnattr_init(&attributes)
        defer { posix_spawnattr_destroy(&attributes) }
        var defaults = sigset_t()
        sigfillset(&defaults)
        var mask = sigset_t()
        sigemptyset(&mask)
        posix_spawnattr_setsigdefault(&attributes, &defaults)
        posix_spawnattr_setsigmask(&attributes, &mask)
        posix_spawnattr_setpgroup(&attributes, 0)
        // CLOEXEC_DEFAULT closes every descriptor not named in `actions`.
        let flags = POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_CLOEXEC_DEFAULT
        posix_spawnattr_setflags(&attributes, Int16(flags))

        let argv = ([executable] + arguments).map { strdup($0) } + [nil]
        let envp = environment.sorted { $0.key < $1.key }.map { strdup("\($0.key)=\($0.value)") } + [nil]
        defer { (argv + envp).forEach { free($0) } }

        var child: pid_t = 0
        let status = posix_spawn(&child, executable, &actions, &attributes, argv, envp)
        close(out[1])
        close(err[1])
        guard status == 0 else {
            close(out[0]); close(err[0])
            throw .launchFailed(errno: status)
        }
        pid = child
        stdout = PipeCollector(fd: out[0])
        stderr = PipeCollector(fd: err[0])

        // Waits for the leader without reaping it: an unreaped zombie keeps its
        // pid, so the group id stays ours and `kill(-pid, …)` can never reach a
        // stranger's process.
        let leader = child
        Thread.detachNewThread { [exited] in
            var info = siginfo_t()
            while waitid(P_PID, id_t(leader), &info, WEXITED | WNOWAIT) == -1, errno == EINTR {}
            exited.signal()
        }
    }

    /// SIGTERM to the group now, SIGKILL after the grace period.
    func terminate(_ reason: MoleError) {
        lock.withLock {
            guard !reaped else { return }
            if stopReason == nil { stopReason = reason }
            kill(-pid, SIGTERM)
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + GroupProcess.grace) { [self] in
            signalGroup(SIGKILL)
        }
    }

    /// Blocks until the leader exits (or the timeout stops it), clears any
    /// helpers left in the group, collects both pipes and reaps the leader.
    func finish(timeout: TimeInterval) -> Result<MoleOutput, MoleError> {
        if exited.wait(timeout: .now() + timeout) == .timedOut {
            terminate(.timedOut(seconds: Int(timeout)))
            exited.wait()
        }
        // The leader is gone; anything still in its group is a leftover helper.
        signalGroup(SIGTERM)
        let deadline = DispatchTime.now() + GroupProcess.grace
        if !stdout.wait(until: deadline) || !stderr.wait(until: deadline) {
            signalGroup(SIGKILL)
            let last = DispatchTime.now() + 1
            _ = stdout.wait(until: last)
            _ = stderr.wait(until: last)
        }
        stdout.stop()
        stderr.stop()

        var status: Int32 = 0
        let reason: MoleError? = lock.withLock {
            while waitpid(pid, &status, 0) == -1, errno == EINTR {}
            reaped = true
            return stopReason
        }
        if let reason { return .failure(reason) }
        let signal = status & 0x7F
        let code = signal == 0 ? (status >> 8) & 0xFF : 128 + signal
        return .success(MoleOutput(exitCode: code, stdout: stdout.text, stderr: stderr.text))
    }

    private func signalGroup(_ signal: Int32) {
        lock.withLock {
            guard !reaped else { return }
            kill(-pid, signal)
        }
    }
}

/// Drains one pipe on a dispatch channel so a slow reader never blocks the
/// child, and so the read can be abandoned if a stray process keeps the pipe open.
private final class PipeCollector: @unchecked Sendable {
    private let channel: DispatchIO
    private let done = DispatchSemaphore(value: 0)
    private let lock = NSLock()
    private var data = Data()

    init(fd: Int32) {
        let queue = DispatchQueue(label: "VitalsMole.pipe")
        channel = DispatchIO(type: .stream, fileDescriptor: fd, queue: queue) { _ in close(fd) }
        channel.setLimit(lowWater: 1)
        channel.read(offset: 0, length: Int.max, queue: queue) { [self] finished, chunk, _ in
            if let chunk, !chunk.isEmpty { lock.withLock { data.append(contentsOf: chunk) } }
            if finished { done.signal() }
        }
    }

    func wait(until deadline: DispatchTime) -> Bool {
        guard done.wait(timeout: deadline) == .success else { return false }
        done.signal() // stay "done" for later waits
        return true
    }

    /// Closes the channel (and the descriptor), abandoning any read still pending.
    func stop() { channel.close(flags: .stop) }

    var text: String {
        lock.withLock { String(decoding: data, as: UTF8.self) }
    }
}
