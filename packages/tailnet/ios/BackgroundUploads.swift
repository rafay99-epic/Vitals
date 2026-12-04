import CryptoKit
import NitroModules
import Foundation
import Security
import UIKit

struct DropUploadJob: Codable {
  struct Endpoint: Codable {
    let url: String
    let pin: String?
    let tsnet: Bool
  }

  let job: String
  let title: String
  let endpoints: [Endpoint]
  let ticket: String
  let dropId: String
  let fileId: String
  let size: Int64
  let uri: String

  private static let unreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

  var file: URL? {
    guard let url = URL(string: uri), url.isFileURL else { return nil }
    return url
  }

  func url(_ index: Int) -> URL? {
    guard endpoints.indices.contains(index),
          let drop = dropId.addingPercentEncoding(withAllowedCharacters: Self.unreserved),
          let item = fileId.addingPercentEncoding(withAllowedCharacters: Self.unreserved) else { return nil }
    var base = endpoints[index].url
    while base.hasSuffix("/") { base.removeLast() }
    return URL(string: "\(base)/api/drop/\(drop)/\(item)")
  }

  func route(_ index: Int) -> String {
    endpoints.indices.contains(index) && endpoints[index].pin != nil ? "lan" : "tailnet"
  }
}

/// Uploads ride a background URLSession so iOS keeps sending while the app is suspended or the phone is locked.
/// All state lives on `queue`, which is also the session's delegate queue.
final class BackgroundUploads: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  static let shared = BackgroundUploads()
  static let identifier = "\(Bundle.main.bundleIdentifier ?? "vitals").drop-uploads"

  private static let part: Int64 = 16 * 1024 * 1024
  /// Probes in a row where only the built-in tunnel could be left before the Go engine takes over.
  private static let silentBeforeTunnel = 3
  private static let finals: Set<String> = ["done", "failed", "cancelled"]
  private static let store = "vitals.drop-summaries"

  private struct Upload {
    var job: DropUploadJob
    let run: UUID
    var start: Int64 = 0
    var endpoint = 0
    var task: Int?
    var moved = Date()
    var emitted = Date.distantPast
    var stalled = false
    var silent = 0
  }

  private struct Tag: Codable {
    let job: DropUploadJob
    let start: Int64
    let endpoint: Int
  }

  private struct Summary: Codable {
    let dropId: String
    let title: String
    let files: Int
    var filesDone: Int
    let bytes: Int64
    var bytesDone: Int64
    var state: String
  }

  private struct Problem: Decodable {
    let message: String?
  }

  private struct Refusal: Error {
    let message: String
  }

  private enum Mode {
    case first
    case again(TimeInterval)
  }

  private enum Probe {
    case found(Int, Set<Int>)
    case paused(Int)
    case refused(String)
    case failed(Int, String)
    case unreachable(Set<Int>)
  }

  private enum Head {
    case answer(Int, String?)
    case mismatch
    case silent
  }

  private enum Outcome {
    case done(Int64)
    case failed(String)
  }

  private let queue = DispatchQueue(label: "vitals.drop-uploads")
  private let io = DispatchQueue(label: "vitals.drop-uploads.io", qos: .utility, attributes: .concurrent)
  private lazy var session: URLSession = {
    let config = URLSessionConfiguration.background(withIdentifier: Self.identifier)
    config.isDiscretionary = false
    config.sessionSendsLaunchEvents = true
    config.httpMaximumConnectionsPerHost = 6
    let delegates = OperationQueue()
    delegates.maxConcurrentOperationCount = 1
    delegates.underlyingQueue = self.queue
    return URLSession(configuration: config, delegate: self, delegateQueue: delegates)
  }()

  private var emit: (([String: Any?]) -> Void)?
  private var jobs: [String: Upload] = [:]
  private var owners: [Int: String] = [:]
  private var cancelled: Set<Int> = []
  private var bodies: [Int: Data] = [:]
  private var active = false
  private var pending = 0
  private var eventsDone = false
  private var finishEvents: (() -> Void)?
  private var summaries: [String: Summary] = [:]
  private var pushed: [String: (at: Date, state: String)] = [:]
  private var ended: [String: Date] = [:]
  private var trailing: Set<String> = []

  // Main thread only.
  private var holds = 0
  private var assertion = UIBackgroundTaskIdentifier.invalid

  private override init() {
    super.init()
    if let data = UserDefaults.standard.data(forKey: Self.store), let saved = try? JSONDecoder().decode([String: Summary].self, from: data) {
      summaries = saved
    }
    let center = NotificationCenter.default
    _ = center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: nil) { _ in
      self.queue.async { self.active = true }
    }
    _ = center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: nil) { _ in
      self.queue.async { self.active = false }
    }
    DispatchQueue.main.async {
      let active = UIApplication.shared.applicationState == .active
      self.queue.async { self.active = active }
    }
  }

  func attach(_ emit: (([String: Any?]) -> Void)?) {
    queue.async {
      self.emit = emit
      _ = self.session
    }
  }

  func handleEvents(_ completion: @escaping () -> Void) {
    queue.async {
      self.finishEvents = completion
      _ = self.session
    }
  }

  func upload(_ json: String) throws {
    guard let job = try? JSONDecoder().decode(DropUploadJob.self, from: Data(json.utf8)), !job.endpoints.isEmpty, !job.ticket.isEmpty, job.size >= 0 else {
      throw RuntimeError.error(withMessage: "Bad transfer job")
    }
    guard let file = job.file else { throw RuntimeError.error(withMessage: "Not a file") }
    guard FileManager.default.isReadableFile(atPath: file.path) else { throw RuntimeError.error(withMessage: "Can't open the file") }
    if DropCenter.shared.running(job.job) { throw RuntimeError.error(withMessage: "already running") }
    queue.async { self.start(job) }
  }

  func cancel(_ id: String) {
    queue.async {
      guard self.jobs.removeValue(forKey: id) != nil else { return self.sweep(id) }
      self.send(["type": "error", "job": id, "message": "Cancelled", "retryable": false])
      self.sweep(id)
    }
  }

  func summarize(_ summary: DropSummary) {
    let taken = Summary(
      dropId: summary.dropId,
      title: summary.title,
      files: Int(summary.files),
      filesDone: Int(summary.filesDone),
      bytes: Int64(summary.bytes),
      bytesDone: Int64(summary.bytesDone),
      state: summary.state.stringValue
    )
    queue.async { self.take(taken) }
  }

  // MARK: Jobs

  private func start(_ job: DropUploadJob) {
    let id = job.job
    if var upload = jobs[id] {
      upload.job = job
      jobs[id] = upload
      return
    }
    let run = UUID()
    jobs[id] = Upload(job: job, run: run)
    busy()
    session.getAllTasks { tasks in
      self.queue.async {
        defer { self.idle() }
        guard self.jobs[id]?.run == run else { return }
        let live = tasks.filter { ($0.state == .running || $0.state == .suspended) && !self.cancelled.contains($0.taskIdentifier) && self.owner($0) == id }
        guard let task = live.first, let tag = Self.tag(task) else { return self.probe(id, run, .first) }
        for extra in live.dropFirst() {
          self.cancelled.insert(extra.taskIdentifier)
          extra.cancel()
        }
        var upload = Upload(job: job, run: run)
        upload.start = tag.start
        upload.endpoint = tag.endpoint
        upload.task = task.taskIdentifier
        self.jobs[id] = upload
        self.owners[task.taskIdentifier] = id
        if task.state == .suspended { task.resume() }
        self.progress(id, tag.start + task.countOfBytesSent, force: true)
      }
    }
  }

  private func sweep(_ id: String, then: (() -> Void)? = nil) {
    session.getAllTasks { tasks in
      self.queue.async {
        guard self.jobs[id] == nil else { return }
        for task in tasks where self.owner(task) == id {
          self.cancelled.insert(task.taskIdentifier)
          task.cancel()
        }
        self.dropTail(id)
        then?()
      }
    }
  }

  private func probe(_ id: String, _ run: UUID, _ mode: Mode) {
    guard let job = jobs[id]?.job else { return }
    busy()
    Task {
      let result = await BackgroundUploads.look(job)
      self.queue.async {
        self.handle(result, id, run, mode)
        self.idle()
      }
    }
  }

  private func retry(_ id: String, _ run: UUID, after delay: TimeInterval) {
    queue.asyncAfter(deadline: .now() + delay) {
      guard self.jobs[id]?.run == run else { return }
      self.probe(id, run, .first)
    }
  }

  private func again(_ id: String, after delay: TimeInterval) {
    guard var upload = jobs[id] else { return }
    upload.task = nil
    jobs[id] = upload
    probe(id, upload.run, .again(delay))
  }

  private func handle(_ result: Probe, _ id: String, _ run: UUID, _ mode: Mode) {
    guard let upload = jobs[id], upload.run == run else { return }
    let job = upload.job
    var wait: TimeInterval?
    if case let .again(delay) = mode { wait = delay }
    switch result {
    case let .found(endpoint, parts):
      let count = Int((job.size + Self.part - 1) / Self.part)
      let first = (0..<count).first { !parts.contains($0) }
      if job.size > 0 ? first == nil : parts.contains(0) { return close(id, .done(job.size - upload.start)) }
      let start = Int64(first ?? 0) * Self.part
      jobs[id]?.endpoint = endpoint
      jobs[id]?.silent = 0
      if wait == nil { progress(id, start, force: true) }
      makeTask(id, run, start, endpoint, after: wait ?? 0)
    case let .paused(endpoint):
      jobs[id]?.silent = 0
      stall(id, "Paused", now: true)
      // A refused PUT still sends up to a part before the Mac answers, so suspended retries wait longer.
      if wait == nil || active { retry(id, run, after: 5) } else { makeTask(id, run, upload.start, endpoint, after: 60) }
    case let .refused(message):
      close(id, .failed(message))
    case let .failed(endpoint, message):
      jobs[id]?.silent = 0
      stall(id, message)
      if let wait { makeTask(id, run, upload.start, endpoint, after: wait) } else { retry(id, run, after: 10) }
    case let .unreachable(mismatched):
      let direct = job.endpoints.indices.filter { !job.endpoints[$0].tsnet }
      let tunnel = job.endpoints.contains { $0.tsnet }
      if !tunnel, !direct.isEmpty, direct.allSatisfy({ mismatched.contains($0) }) {
        return close(id, .failed("The Mac's certificate did not match"))
      }
      let silent = (jobs[id]?.silent ?? 0) + (active ? 1 : 0)
      jobs[id]?.silent = silent
      // The built-in Tailscale tunnel lives in this process, so only the Go engine can use it. Hand over only when nothing
      // else answers probe after probe with the app open; a blip, or a suspended app, keeps the job on the background session.
      if tunnel, direct.isEmpty || (active && silent >= Self.silentBeforeTunnel) { return fallback(id) }
      stall(id, "Can't reach your Mac")
      guard let wait else { return retry(id, run, after: 10) }
      let usable = direct.filter { !mismatched.contains($0) }
      let next = usable.first { $0 > upload.endpoint } ?? usable.first ?? upload.endpoint
      makeTask(id, run, upload.start, next, after: wait)
    }
  }

  private func makeTask(_ id: String, _ run: UUID, _ start: Int64, _ endpoint: Int, after delay: TimeInterval) {
    guard let prepared = jobs[id]?.job else { return }
    busy()
    io.async {
      let body = BackgroundUploads.body(prepared, start)
      self.queue.async {
        defer { self.idle() }
        guard var upload = self.jobs[id], upload.run == run else { return self.dropTail(id) }
        let job = upload.job
        let file: URL
        switch body {
        case let .success(url): file = url
        case let .failure(refusal): return self.close(id, .failed(refusal.message))
        }
        guard let url = job.url(endpoint), let tag = try? JSONEncoder().encode(Tag(job: job, start: start, endpoint: endpoint)) else {
          return self.close(id, .failed("Bad transfer job"))
        }
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        request.setValue("Drop \(job.ticket)", forHTTPHeaderField: "Authorization")
        request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        request.setValue(job.size == 0 ? "bytes */0" : "bytes \(start)-\(job.size - 1)/\(job.size)", forHTTPHeaderField: "Content-Range")
        let task = self.session.uploadTask(with: request, fromFile: file)
        task.taskDescription = String(decoding: tag, as: UTF8.self)
        if delay > 0 { task.earliestBeginDate = Date(timeIntervalSinceNow: delay) }
        task.countOfBytesClientExpectsToSend = job.size - start
        task.countOfBytesClientExpectsToReceive = 4096
        upload.start = start
        upload.endpoint = endpoint
        upload.task = task.taskIdentifier
        self.jobs[id] = upload
        self.owners[task.taskIdentifier] = id
        task.resume()
      }
    }
  }

  private func close(_ id: String, _ outcome: Outcome) {
    guard let upload = jobs.removeValue(forKey: id) else { return }
    dropTail(id)
    switch outcome {
    case let .done(carried):
      bump(upload.job.dropId, carried)
      send(["type": "done", "job": id, "sha256": "", "uri": nil])
    case let .failed(message):
      send(["type": "error", "job": id, "message": message, "retryable": false])
    }
  }

  /// Hands a job to the Go engine once every background task it owned is cancelled, so the two never send at once.
  private func fallback(_ id: String) {
    guard let upload = jobs.removeValue(forKey: id) else { return }
    sweep(id) {
      guard !DropCenter.shared.running(id), let data = try? JSONEncoder().encode(upload.job) else { return }
      do {
        try DropCenter.shared.upload(String(decoding: data, as: UTF8.self))
      } catch {
        self.send(["type": "error", "job": id, "message": "Can't read the file", "retryable": false])
      }
    }
  }

  private func progress(_ id: String, _ done: Int64, force: Bool) {
    guard var upload = jobs[id] else { return }
    let now = Date()
    if !force {
      upload.moved = now
      upload.stalled = false
    }
    guard force || now.timeIntervalSince(upload.emitted) >= 0.25 else {
      jobs[id] = upload
      return
    }
    upload.emitted = now
    jobs[id] = upload
    send(["type": "progress", "job": id, "done": Double(done), "total": Double(upload.job.size), "route": upload.job.route(upload.endpoint)])
  }

  private func stall(_ id: String, _ message: String, now: Bool = false) {
    guard var upload = jobs[id], !upload.stalled, now || Date().timeIntervalSince(upload.moved) > 15 else { return }
    upload.stalled = true
    jobs[id] = upload
    send(["type": "error", "job": id, "message": message, "retryable": true])
  }

  private func send(_ body: [String: Any?]) {
    emit?(body)
  }

  private func owner(_ task: URLSessionTask) -> String? {
    owners[task.taskIdentifier] ?? Self.tag(task)?.job.job
  }

  /// The job a task belongs to, rebuilt from its description when the app was relaunched mid-upload.
  private func adopt(_ task: URLSessionTask) -> Upload? {
    let tid = task.taskIdentifier
    guard !cancelled.contains(tid) else { return nil }
    if let id = owners[tid] {
      guard let upload = jobs[id], upload.task == tid else { return nil }
      return upload
    }
    guard let tag = Self.tag(task) else { return nil }
    let id = tag.job.job
    owners[tid] = id
    if let upload = jobs[id] { return upload.task == tid ? upload : nil }
    var upload = Upload(job: tag.job, run: UUID())
    upload.start = tag.start
    upload.endpoint = tag.endpoint
    upload.task = tid
    jobs[id] = upload
    return upload
  }

  private func dropTail(_ id: String) {
    guard jobs[id] == nil, let tail = Self.tail(id) else { return }
    try? FileManager.default.removeItem(at: tail)
  }

  // MARK: Background time

  private func busy() {
    pending += 1
    DispatchQueue.main.async {
      self.holds += 1
      guard self.assertion == .invalid else { return }
      self.assertion = UIApplication.shared.beginBackgroundTask(withName: "Vitals upload") { self.letGo() }
    }
  }

  private func idle() {
    pending -= 1
    DispatchQueue.main.async {
      self.holds = max(0, self.holds - 1)
      if self.holds == 0 { self.letGo() }
    }
    settle()
  }

  @MainActor private func letGo() {
    guard assertion != .invalid else { return }
    UIApplication.shared.endBackgroundTask(assertion)
    assertion = .invalid
  }

  private func settle() {
    guard eventsDone, pending == 0 else { return }
    eventsDone = false
    guard let handler = finishEvents else { return }
    finishEvents = nil
    DispatchQueue.main.async { handler() }
  }

  // MARK: URLSession

  func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
    guard let upload = adopt(task) else { return }
    progress(upload.job.job, upload.start + totalBytesSent, force: false)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    let tid = dataTask.taskIdentifier
    let body = bodies[tid] ?? Data()
    guard body.count < 4096 else { return }
    bodies[tid] = body + data.prefix(4096 - body.count)
  }

  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    let pin = Self.tag(task).flatMap { tag in tag.job.endpoints.indices.contains(tag.endpoint) ? tag.job.endpoints[tag.endpoint].pin : nil }
    let (disposition, credential) = Pin.answer(challenge, pin)
    completionHandler(disposition, credential)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let tid = task.taskIdentifier
    let body = bodies.removeValue(forKey: tid)
    defer { owners[tid] = nil }
    if cancelled.remove(tid) != nil { return }
    guard let upload = adopt(task) else { return }
    let id = upload.job.job
    let http = task.response as? HTTPURLResponse
    let status = http?.statusCode ?? 0
    if error == nil, (200..<300).contains(status) {
      let received = http?.value(forHTTPHeaderField: "X-Vitals-Done").flatMap { Int64($0.trimmingCharacters(in: .whitespaces)) } ?? upload.job.size
      return received >= upload.job.size ? close(id, .done(upload.job.size - upload.start)) : again(id, after: 5)
    }
    if status == 423 {
      stall(id, "Paused", now: true)
      return again(id, after: 5)
    }
    // A Mac from before multi-part uploads takes one part per PUT; the Go engine still sends them that way.
    if status == 416, upload.job.size - upload.start > Self.part { return fallback(id) }
    if Self.isFinal(status) { return close(id, .failed(Self.message(status, body))) }
    stall(id, status != 0 && error == nil ? Self.message(status, body) : "Can't reach your Mac")
    again(id, after: 10)
  }

  func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    eventsDone = true
    settle()
  }

  // MARK: Live Activity

  private func take(_ summary: Summary) {
    let id = summary.dropId
    if Self.finals.contains(summary.state) {
      guard ended[id] == nil else { return }
      summaries[id] = summary
      return push(id)
    }
    if let at = ended[id], Date().timeIntervalSince(at) < 3 { return }
    ended[id] = nil
    summaries[id] = summary
    if let last = pushed[id], last.state == summary.state, Date().timeIntervalSince(last.at) < 1 {
      trail(id, after: 1 - Date().timeIntervalSince(last.at))
    } else {
      push(id)
    }
  }

  private func trail(_ id: String, after delay: TimeInterval) {
    guard trailing.insert(id).inserted else { return }
    queue.asyncAfter(deadline: .now() + max(0, delay)) {
      self.trailing.remove(id)
      if self.summaries[id] != nil { self.push(id) }
    }
  }

  // Counts only uploads the Mac answered with 2xx, and only while the app is not in front to report them itself.
  private func bump(_ dropId: String, _ carried: Int64) {
    guard !active, var summary = summaries[dropId], !Self.finals.contains(summary.state) else { return }
    summary.filesDone = min(summary.files, summary.filesDone + 1)
    summary.bytesDone = min(summary.bytes, summary.bytesDone + max(0, carried))
    summary.state = "moving"
    summaries[dropId] = summary
    push(dropId)
  }

  private func push(_ id: String) {
    guard let summary = summaries[id], let state = TransferSnapshot.State(rawValue: summary.state) else { return }
    let snapshot = TransferSnapshot(
      dropId: id,
      title: summary.title,
      files: summary.files,
      filesDone: summary.filesDone,
      bytes: summary.bytes,
      bytesDone: summary.bytesDone,
      state: state,
      updatedAt: Date()
    )
    if Self.finals.contains(summary.state) {
      ended[id] = Date()
      summaries[id] = nil
      pushed[id] = nil
      TransferActivity.end(snapshot)
    } else {
      pushed[id] = (Date(), summary.state)
      TransferActivity.update(snapshot)
    }
    if let data = try? JSONEncoder().encode(summaries) { UserDefaults.standard.set(data, forKey: Self.store) }
  }

  // MARK: Helpers

  private static func tag(_ task: URLSessionTask) -> Tag? {
    guard let text = task.taskDescription else { return nil }
    return try? JSONDecoder().decode(Tag.self, from: Data(text.utf8))
  }

  private static func tail(_ id: String) -> URL? {
    let name = SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined()
    return FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
      .appendingPathComponent("drop-tail", isDirectory: true)
      .appendingPathComponent(name)
  }

  /// The file a task sends: the original from the start, or a streamed copy of everything from `start` on.
  private static func body(_ job: DropUploadJob, _ start: Int64) -> Result<URL, Refusal> {
    let files = FileManager.default
    guard let source = job.file, files.isReadableFile(atPath: source.path) else { return .failure(Refusal(message: "Can't read the file")) }
    if start == 0 { return .success(source) }
    guard let tail = tail(job.job) else { return .failure(Refusal(message: "Can't prepare the file")) }
    let length = job.size - start
    if let size = (try? tail.resourceValues(forKeys: [.fileSizeKey]))?.fileSize, Int64(size) == length { return .success(tail) }
    do {
      try files.createDirectory(at: tail.deletingLastPathComponent(), withIntermediateDirectories: true)
      guard files.createFile(atPath: tail.path, contents: nil) else { return .failure(Refusal(message: "Can't prepare the file")) }
      let input = try FileHandle(forReadingFrom: source)
      defer { try? input.close() }
      let output = try FileHandle(forWritingTo: tail)
      defer { try? output.close() }
      try input.seek(toOffset: UInt64(start))
      var copied: Int64 = 0
      while copied < length {
        let chunk = try autoreleasepool { try input.read(upToCount: Int(min(1 << 20, length - copied))) }
        guard let chunk, !chunk.isEmpty else { break }
        try output.write(contentsOf: chunk)
        copied += Int64(chunk.count)
      }
      guard copied == length else {
        try? files.removeItem(at: tail)
        return .failure(Refusal(message: "Can't read the file"))
      }
      return .success(tail)
    } catch {
      try? files.removeItem(at: tail)
      return .failure(Refusal(message: "Can't prepare the file"))
    }
  }

  private static func look(_ job: DropUploadJob) async -> Probe {
    var mismatched = Set<Int>()
    for index in job.endpoints.indices where !job.endpoints[index].tsnet {
      switch await head(job, index) {
      case .answer(200, let parts):
        return .found(index, Set((parts ?? "").split(separator: ",").compactMap { Int($0.trimmingCharacters(in: .whitespaces)) }))
      case .answer(423, _):
        return .paused(index)
      case let .answer(status, _):
        return isFinal(status) ? .refused(message(status, nil)) : .failed(index, message(status, nil))
      case .mismatch:
        mismatched.insert(index)
      case .silent:
        continue
      }
    }
    return .unreachable(mismatched)
  }

  private static func head(_ job: DropUploadJob, _ index: Int) async -> Head {
    guard let url = job.url(index) else { return .silent }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 4)
    request.httpMethod = "HEAD"
    request.setValue("Drop \(job.ticket)", forHTTPHeaderField: "Authorization")
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 4
    config.timeoutIntervalForResource = 4
    let check = PinCheck(pin: job.endpoints[index].pin)
    let session = URLSession(configuration: config, delegate: check, delegateQueue: nil)
    defer { session.finishTasksAndInvalidate() }
    do {
      let (_, response) = try await session.data(for: request)
      guard let http = response as? HTTPURLResponse else { return .silent }
      return .answer(http.statusCode, http.value(forHTTPHeaderField: "X-Vitals-Parts"))
    } catch {
      return check.refused ? .mismatch : .silent
    }
  }

  private static func isFinal(_ status: Int) -> Bool {
    [401, 403, 404, 405, 409, 410, 416, 422, 507].contains(status)
  }

  private static func message(_ status: Int, _ body: Data?) -> String {
    if let body, let problem = try? JSONDecoder().decode(Problem.self, from: body), let text = problem.message, !text.isEmpty {
      return text
    }
    switch status {
    case 401: return "The transfer pass expired"
    case 403: return "This device is not allowed to transfer files"
    case 404: return "The Mac no longer has this transfer"
    case 409: return "The Mac is not ready for this file"
    case 416: return "The Mac refused part of the file"
    case 423: return "Paused"
    case 507: return "Not enough space on the Mac"
    default: return "The Mac answered \(status)"
    }
  }
}

/// Wi-Fi endpoints use the Mac's self-signed certificate: accept it only when the SHA-256 of its public key matches the pin.
private enum Pin {
  // SubjectPublicKeyInfo DER prefix for an EC P-256 key; the 65-byte uncompressed point follows.
  private static let header: [UInt8] = [
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02, 0x01,
    0x06, 0x08, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
  ]

  static func answer(_ challenge: URLAuthenticationChallenge, _ pin: String?) -> (URLSession.AuthChallengeDisposition, URLCredential?) {
    guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust, let pin else {
      return (.performDefaultHandling, nil)
    }
    guard let trust = challenge.protectionSpace.serverTrust, matches(trust, pin) else { return (.cancelAuthenticationChallenge, nil) }
    return (.useCredential, URLCredential(trust: trust))
  }

  private static func matches(_ trust: SecTrust, _ pin: String) -> Bool {
    guard let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first,
          let key = SecCertificateCopyKey(leaf),
          let raw = SecKeyCopyExternalRepresentation(key, nil) as Data?,
          raw.count == 65, raw.first == 0x04 else { return false }
    return Data(SHA256.hash(data: Data(header) + raw)).base64EncodedString() == pin
  }
}

private final class PinCheck: NSObject, URLSessionDelegate, @unchecked Sendable {
  private let pin: String?
  private let lock = NSLock()
  private var failed = false

  init(pin: String?) {
    self.pin = pin
    super.init()
  }

  var refused: Bool {
    lock.lock()
    defer { lock.unlock() }
    return failed
  }

  func urlSession(
    _ session: URLSession,
    didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    let (disposition, credential) = Pin.answer(challenge, pin)
    if disposition == .cancelAuthenticationChallenge {
      lock.lock()
      failed = true
      lock.unlock()
    }
    completionHandler(disposition, credential)
  }
}

/// iOS relaunches the app in the background when the upload session has news; hand the session back its completion handler.
/// iOS hands background-session events to the app delegate. The app's `vitals-uploads-delegate` module
/// (an Expo app-delegate subscriber) forwards them here through the Objective-C runtime, because the
/// app target can't import this pod (it builds Swift with C++ interop for Nitro).
@objc(VitalsBackgroundUploads)
final class BackgroundUploadsEntry: NSObject {
  @objc static func handleEvents(_ identifier: String, completion: @escaping @convention(block) () -> Void) {
    guard identifier == BackgroundUploads.identifier else { return completion() }
    BackgroundUploads.shared.handleEvents(completion)
  }
}
