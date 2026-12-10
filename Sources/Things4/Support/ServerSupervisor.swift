import AppKit
import Darwin
import Security

/// Runs Dee's agent server (nod's headless server on Node 24) for Things 4, replacing
/// PlainEngine.app. Layout, filled by nod's install-local.sh:
///   ~/Library/Application Support/Things4/Server/node          Node 24
///   ~/Library/Application Support/Things4/Server/engine/…      the built server (+ desktop/headless)
/// The server gets the vault key as its first stdin line and stops when stdin closes or on SIGTERM.
/// It writes ~/Library/Application Support/Plain/connect.json when ready, which PlainEmbed reads.
///
/// Unlike Wren, the server must NOT inherit Things 4's privacy permissions (Full Disk Access):
/// Node runs whatever scripts sit in that folder, so a signature check can't vouch for it.
/// It is spawned with responsibility disclaimed, so macOS treats it as its own program.
final class ServerSupervisor {
    static let shared = ServerSupervisor()

    static let keychainAccount = "vaultKey"
    private static let backoff: [TimeInterval] = [2, 15, 60]

    static var root: URL {
        if let test = ProcessInfo.processInfo.environment["THINGS4_SERVER_ROOT"] { return URL(fileURLWithPath: test) }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Things4/Server")
    }
    static var nodeURL: URL {
        let bundled = root.appendingPathComponent("node")
        if FileManager.default.isExecutableFile(atPath: bundled.path) { return bundled }
        return URL(fileURLWithPath: "/opt/homebrew/opt/node@24/bin/node")
    }
    static var engineURL: URL { root.appendingPathComponent("engine") }
    static var serveScript: URL { engineURL.appendingPathComponent("desktop/headless/serve.mjs") }
    static var exportScript: URL { engineURL.appendingPathComponent("desktop/headless/export-key.mjs") }

    private(set) var pid: pid_t = 0
    private var stdinWrite: Int32 = -1
    private var exitSource: DispatchSourceProcess?
    private var exits: [Date] = []
    private var stopping = false
    private var pendingRestart: DispatchWorkItem?
    private(set) var lastProblem: String?
    private var asking = false
    /// For tests: a key passed directly instead of the keychain.
    var testKey: String?

    var isInstalled: Bool {
        FileManager.default.fileExists(atPath: Self.serveScript.path) && FileManager.default.isExecutableFile(atPath: Self.nodeURL.path)
    }
    var isRunning: Bool { pid > 0 && kill(pid, 0) == 0 }
    var gaveUp: Bool { exits.filter { Date().timeIntervalSince($0) < 600 }.count >= 5 }

    /// PlainEngine (or the old Plain app) still running: never open the same database twice.
    static var legacyRunning: Bool { running("PlainEngine.app/Contents/MacOS|/Plain.app/Contents/MacOS") }
    /// A server of ours from before (e.g. still shutting down after a restart of Things 4).
    static var ownServerRunning: Bool { running("headless/serve.mjs") }

    private static func running(_ pattern: String) -> Bool {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/pgrep")
        p.arguments = ["-f", pattern]
        p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
        guard (try? p.run()) != nil else { return false }
        p.waitUntilExit()
        return p.terminationStatus == 0
    }

    // MARK: - The vault key, in Things 4's own keychain item

    // Read and written through Apple's /usr/bin/security, not SecItem: an app without an Apple
    // Team ID gets keychain items tied to its exact build, so every rebuild of Things 4 asked
    // again. The item trusts /usr/bin/security instead (stable), so nothing asks after the first time.
    static let keychainItem = "Things 4 Agent Vault Key"

    static func storedKey() -> String? {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/security")
        p.arguments = ["find-generic-password", "-s", keychainItem, "-a", keychainAccount, "-w"]
        let out = Pipe()
        p.standardOutput = out; p.standardError = FileHandle.nullDevice
        guard (try? p.run()) != nil else { return nil }
        p.waitUntilExit()
        guard p.terminationStatus == 0 else { return nil }
        let key = String(data: out.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return Data(base64Encoded: key)?.count == 32 ? key : nil
    }

    /// Written with `security -i` so the key goes over a pipe, never on a command line.
    @discardableResult
    static func storeKey(_ key: String) -> Bool {
        guard Data(base64Encoded: key)?.count == 32 else { return false }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/security")
        p.arguments = ["-i"]
        let input = Pipe()
        p.standardInput = input; p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
        guard (try? p.run()) != nil else { return false }
        let command = "add-generic-password -U -s \"\(keychainItem)\" -a \(keychainAccount) -l \"\(keychainItem)\" -T /usr/bin/security -w \(key)\n"
        input.fileHandleForWriting.write(Data(command.utf8))
        input.fileHandleForWriting.closeFile()
        p.waitUntilExit()
        return storedKey() == key
    }

    // MARK: - Start

    /// Starts the server if it's installed and PlainEngine isn't running. The first time, the
    /// vault key is copied from nod's keychain item, after a sheet that explains the one prompt.
    /// Returns false when it can't (the caller then falls back to PlainEngine).
    @discardableResult
    func ensureStarted() -> Bool {
        guard isInstalled, !stopping else { return false }
        if isRunning { return true }
        // (A test run uses its own profile, so PlainEngine can't clash with it.)
        if ProcessInfo.processInfo.environment["THINGS4_SERVER_ROOT"] == nil, Self.ownServerRunning {
            // The previous server is still stopping: try again shortly, and don't fall back to PlainEngine.
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.ensureStarted() }
            return true
        }
        if ProcessInfo.processInfo.environment["THINGS4_SERVER_ROOT"] == nil, Self.legacyRunning {
            // PlainEngine (perhaps still quitting): Things 4 never launches it now, so check again shortly.
            lastProblem = "PlainEngine is running, so Things 4 is waiting for it to quit."
            DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self] in self?.ensureStarted() }
            return true
        }
        guard !gaveUp else { lastProblem = "The agent server stopped 5 times in 10 minutes, so Things 4 stopped restarting it."; return false }
        if let key = testKey ?? Self.storedKey() { spawn(key: key); return true }
        guard !asking else { return true }
        asking = true
        DispatchQueue.main.async { self.migrateKey() }
        return true
    }

    /// One time: explain, then run export-key.mjs (which reads "nod Safe Storage" once).
    private func migrateKey() {
        let alert = NSAlert()
        alert.messageText = "Things 4 now runs your agents itself"
        alert.informativeText = """
        Dee's saved data is locked with a key that the old Plain app kept in your keychain. Things 4 will copy it once into its own keychain item, so the keychain stops asking after every update.

        macOS will ask whether “security” may use “nod Safe Storage”. Click Always Allow.
        """
        alert.addButton(withTitle: "Continue")
        alert.addButton(withTitle: "Not Now")
        NSApp.activate(ignoringOtherApps: true)
        // A sheet, not an app-modal alert: the rest of Things 4 (and its API) keeps working meanwhile.
        let answered: (NSApplication.ModalResponse) -> Void = { response in
            guard response == .alertFirstButtonReturn else {
                self.asking = false
                self.lastProblem = "The agent server is waiting for its key."
                return
            }
            self.exportAndStart()
        }
        if let window = MainWindowController.shared.window {
            MainWindowController.shared.showWindow(nil)
            alert.beginSheetModal(for: window, completionHandler: answered)
        } else {
            answered(alert.runModal())
        }
    }

    private func exportAndStart() {
        DispatchQueue.global(qos: .userInitiated).async {
            let result = Self.exportKey()
            DispatchQueue.main.async {
                self.asking = false
                switch result {
                case .success(let key):
                    guard Self.storeKey(key) else { self.fail("Couldn't save the key in your keychain."); return }
                    // PlainEngine may have started meanwhile: never open the same database twice.
                    if Self.legacyRunning { self.lastProblem = "The key is saved. PlainEngine is running, so the agent server waits for it to quit."; return }
                    self.spawn(key: key)
                case .failure(let message):
                    self.fail(message)
                }
            }
        }
    }

    private enum Export { case success(String), failure(String) }

    private static func exportKey() -> Export {
        let p = Process()
        p.executableURL = nodeURL
        p.arguments = [exportScript.path]
        p.currentDirectoryURL = engineURL
        let out = Pipe(), err = Pipe()
        p.standardOutput = out; p.standardError = err
        do { try p.run() } catch { return .failure("Couldn't run the key export: \(error.localizedDescription)") }
        p.waitUntilExit()
        let stdout = out.fileHandleForReading.readDataToEndOfFile()
        if p.terminationStatus != 0 {
            let reason = String(data: err.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
                .split(separator: "\n").first(where: { $0.contains("Error") || $0.contains("didn’t") }) ?? "it stopped"
            return .failure("Couldn't copy the key from your keychain (\(reason)).")
        }
        guard let json = try? JSONSerialization.jsonObject(with: stdout) as? [String: Any],
              let key = json["vaultKey"] as? String, Data(base64Encoded: key)?.count == 32 else {
            return .failure("The key export didn't return a vault key.")
        }
        return .success(key)
    }

    private func fail(_ message: String) {
        lastProblem = message
        NSLog("Things 4: agent server: %@", message)
        let alert = NSAlert()
        alert.messageText = "Your agents couldn't start"
        alert.informativeText = message
        alert.runModal()
    }

    /// posix_spawn with stdin from a pipe we keep, output to the log, and responsibility disclaimed.
    private func spawn(key: String) {
        var pipeFDs: [Int32] = [0, 0]
        guard pipe(&pipeFDs) == 0 else { lastProblem = "Couldn't make a pipe."; return }
        let logDir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Things4")
        try? FileManager.default.createDirectory(at: logDir, withIntermediateDirectories: true)
        let logFD = open(logDir.appendingPathComponent("server.log").path, O_WRONLY | O_CREAT | O_APPEND, 0o600)

        var actions: posix_spawn_file_actions_t?
        posix_spawn_file_actions_init(&actions)
        posix_spawn_file_actions_adddup2(&actions, pipeFDs[0], 0)
        posix_spawn_file_actions_adddup2(&actions, logFD >= 0 ? logFD : open("/dev/null", O_WRONLY), 1)
        posix_spawn_file_actions_adddup2(&actions, logFD >= 0 ? logFD : open("/dev/null", O_WRONLY), 2)
        posix_spawn_file_actions_addclose(&actions, pipeFDs[1])
        posix_spawn_file_actions_addchdir_np(&actions, Self.engineURL.path)
        var attrs: posix_spawnattr_t?
        posix_spawnattr_init(&attrs)
        posix_spawnattr_setflags(&attrs, Int16(POSIX_SPAWN_CLOEXEC_DEFAULT))
        Self.disclaim(&attrs)

        let args = [Self.nodeURL.path, Self.serveScript.path]
        var env = ProcessInfo.processInfo.environment
        env["NOD_RESOURCES_PATH"] = Self.engineURL.path
        let cArgs = args.map { strdup($0) } + [nil]
        let cEnv = env.map { strdup("\($0.key)=\($0.value)") } + [nil]
        var child: pid_t = 0
        let rc = posix_spawn(&child, Self.nodeURL.path, &actions, &attrs, cArgs, cEnv)
        cArgs.forEach { free($0) }; cEnv.forEach { free($0) }
        posix_spawn_file_actions_destroy(&actions); posix_spawnattr_destroy(&attrs)
        close(pipeFDs[0]); if logFD >= 0 { close(logFD) }
        guard rc == 0 else {
            close(pipeFDs[1])
            lastProblem = "The agent server couldn't start (\(String(cString: strerror(rc))))."
            exited(); return
        }
        pid = child
        stdinWrite = pipeFDs[1]
        // The secrets line; the pipe stays open (its end tells the server Things 4 has gone).
        let line = Array("{\"vaultKey\":\"\(key)\"}\n".utf8)
        _ = line.withUnsafeBytes { write(stdinWrite, $0.baseAddress, $0.count) }
        lastProblem = nil
        let source = DispatchSource.makeProcessSource(identifier: child, eventMask: .exit, queue: .main)
        source.setEventHandler { [weak self] in
            var status: Int32 = 0
            waitpid(child, &status, 0)
            self?.exitSource?.cancel(); self?.exitSource = nil
            self?.exited()
        }
        exitSource = source
        source.resume()
    }

    /// responsibility_spawnattrs_setdisclaim: the child answers for its own privacy permissions.
    private static func disclaim(_ attrs: inout posix_spawnattr_t?) {
        typealias Fn = @convention(c) (UnsafeMutablePointer<posix_spawnattr_t?>, Int32) -> Int32
        guard let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_spawnattrs_setdisclaim") else { return }
        _ = unsafeBitCast(sym, to: Fn.self)(&attrs, 1)
    }

    private func exited() {
        if stdinWrite >= 0 { close(stdinWrite); stdinWrite = -1 }
        pid = 0
        guard !stopping else { return }
        exits.append(Date())
        exits = exits.filter { Date().timeIntervalSince($0) < 600 }
        if gaveUp { lastProblem = "The agent server stopped 5 times in 10 minutes, so Things 4 stopped restarting it."; return }
        let delay = Self.backoff[min(exits.count - 1, Self.backoff.count - 1)]
        let work = DispatchWorkItem { [weak self] in self?.ensureStarted() }
        pendingRestart = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
    }

    /// SIGTERM (the server shuts Postgres down), then SIGKILL after 12 seconds.
    func stop() {
        stopping = true
        pendingRestart?.cancel()
        guard pid > 0 else { return }
        let child = pid
        kill(child, SIGTERM)
        let deadline = Date().addingTimeInterval(12)
        var status: Int32 = 0
        while Date() < deadline {
            if waitpid(child, &status, WNOHANG) == child { break }
            usleep(100_000)
        }
        if kill(child, 0) == 0 { kill(child, SIGKILL) }
        if stdinWrite >= 0 { close(stdinWrite); stdinWrite = -1 }
        pid = 0
    }

    func retry() { exits.removeAll(); stopping = false; ensureStarted() }

    var status: [String: Any] {
        var out: [String: Any] = ["installed": isInstalled, "running": isRunning, "key-saved": Self.storedKey() != nil,
                                  "restarts-last-10-min": exits.count, "gave-up": gaveUp, "path": Self.root.path]
        if pid > 0 { out["pid"] = pid }
        if let lastProblem { out["problem"] = lastProblem }
        return out
    }
}
