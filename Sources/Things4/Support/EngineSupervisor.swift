import AppKit
import Security

/// Runs Plain's Mac engine (Wren: Mail, WhatsApp, Teams, Calendar, the planner, Ghostty) as a
/// child of Things 4, so macOS privacy permissions belong to Things 4. The binary is placed and
/// updated by Plain's installer at ~/Library/Application Support/Things4/Engine/Wren.
///
/// A child inherits Things 4's privacy grants (Full Disk Access and the rest), so the binary's
/// code signature is checked before every start: only one signed "Plain Local Signing" runs.
final class EngineSupervisor {
    static let shared = EngineSupervisor()

    static var binaryURL: URL {
        if let test = ProcessInfo.processInfo.environment["THINGS4_ENGINE_PATH"] { return URL(fileURLWithPath: test) }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Things4/Engine/Wren")
    }
    /// Plain's signing certificate. Tests may use another rule, but only together with a test path.
    private static var requirement: String {
        let env = ProcessInfo.processInfo.environment
        if env["THINGS4_ENGINE_PATH"] != nil, let test = env["THINGS4_ENGINE_REQUIREMENT"] { return test }
        return "certificate leaf[subject.CN] = \"Plain Local Signing\""
    }
    private static let backoff: [TimeInterval] = [2, 15, 60]

    private var process: Process?
    private var exits: [Date] = []
    private(set) var lastProblem: String?
    private var stopping = false
    private var pendingRestart: DispatchWorkItem?
    private(set) var startedAt: Date?
    var pid: Int32? { process?.isRunning == true ? process?.processIdentifier : nil }

    var isInstalled: Bool { FileManager.default.isExecutableFile(atPath: Self.binaryURL.path) }
    var isRunning: Bool { process?.isRunning == true || runningElsewhere() != nil }
    var gaveUp: Bool { exits.filter { Date().timeIntervalSince($0) < 600 }.count >= 5 }

    /// Full Disk Access: the Mail folder can only be listed with it.
    var hasFullDiskAccess: Bool {
        let mail = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Mail")
        return (try? FileManager.default.contentsOfDirectory(atPath: mail.path)) != nil
    }

    func start() {
        guard !stopping, isInstalled, process?.isRunning != true else { return }
        if runningElsewhere() != nil {
            // Another copy (often the last one, still stopping): check again shortly.
            lastProblem = nil
            DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self] in self?.start() }
            return
        }
        guard gaveUp == false else { lastProblem = "The engine stopped 5 times in 10 minutes, so Things 4 stopped restarting it."; return }
        guard Self.signatureIsValid(Self.binaryURL) else {
            lastProblem = "The engine at \(Self.binaryURL.path) isn't signed as Dee's engine, so it wasn't started."
            NSLog("Things 4: refusing to start an engine with an unexpected signature")
            return
        }
        let p = Process()
        p.executableURL = Self.binaryURL
        p.arguments = ["--engine"]
        startedAt = Date()
        p.currentDirectoryURL = Self.binaryURL.deletingLastPathComponent()
        let log = Self.logHandle()
        p.standardOutput = log ?? FileHandle.nullDevice
        p.standardError = log ?? FileHandle.nullDevice
        p.terminationHandler = { [weak self] proc in
            DispatchQueue.main.async { self?.exited(status: proc.terminationStatus) }
        }
        do {
            try p.run()
            process = p
            lastProblem = nil
        } catch {
            lastProblem = "The engine couldn't start: \(error.localizedDescription)"
            exited(status: -1)
        }
    }

    private func exited(status: Int32) {
        process = nil
        guard !stopping else { return }
        exits.append(Date())
        exits = exits.filter { Date().timeIntervalSince($0) < 600 }
        if gaveUp { lastProblem = "The engine stopped 5 times in 10 minutes, so Things 4 stopped restarting it."; return }
        let delay = Self.backoff[min(exits.count - 1, Self.backoff.count - 1)]
        let work = DispatchWorkItem { [weak self] in self?.start() }
        pendingRestart = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    /// SIGTERM, then SIGKILL after 3 seconds.
    func stop() {
        stopping = true
        pendingRestart?.cancel()
        guard let p = process, p.isRunning else { return }
        p.terminate()
        let deadline = Date().addingTimeInterval(3)
        while p.isRunning && Date() < deadline { usleep(50_000) }
        if p.isRunning { kill(p.processIdentifier, SIGKILL) }
    }

    /// Tries again after giving up (from the status row).
    func retry() {
        exits.removeAll()
        stopping = false
        start()
    }

    /// Another copy already running from the same path (e.g. started before Things 4).
    private func runningElsewhere() -> Int32? {
        let pgrep = Process()
        pgrep.executableURL = URL(fileURLWithPath: "/usr/bin/pgrep")
        pgrep.arguments = ["-f", "Things4/Engine/Wren --engine"]
        let out = Pipe()
        pgrep.standardOutput = out
        pgrep.standardError = FileHandle.nullDevice
        guard (try? pgrep.run()) != nil else { return nil }
        pgrep.waitUntilExit()
        let text = String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        let pids = text.split(separator: "\n").compactMap { Int32($0) }.filter { $0 != process?.processIdentifier }
        return pids.first
    }

    static func signatureIsValid(_ url: URL) -> Bool {
        var code: SecStaticCode?
        var rule: SecRequirement?
        guard SecStaticCodeCreateWithPath(url as CFURL, [], &code) == errSecSuccess, let code,
              SecRequirementCreateWithString(Self.requirement as CFString, [], &rule) == errSecSuccess, let rule else { return false }
        return SecStaticCodeCheckValidity(code, SecCSFlags(rawValue: kSecCSCheckAllArchitectures), rule) == errSecSuccess
    }

    private static func logHandle() -> FileHandle? {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Things4")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent("engine.log")
        if !FileManager.default.fileExists(atPath: url.path) { FileManager.default.createFile(atPath: url.path, contents: nil) }
        let handle = try? FileHandle(forWritingTo: url)
        handle?.seekToEndOfFile()
        return handle
    }

    var status: [String: Any] {
        var out: [String: Any] = ["installed": isInstalled, "running": isRunning, "full-disk-access": hasFullDiskAccess,
                                  "restarts-last-10-min": exits.count, "gave-up": gaveUp, "path": Self.binaryURL.path]
        if let pid = process?.processIdentifier ?? runningElsewhere() { out["pid"] = pid }
        if let lastProblem { out["problem"] = lastProblem }
        return out
    }
}
