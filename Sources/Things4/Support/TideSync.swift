import Foundation

// Things 4's half of the Tide ↔ Things learning sync (docs: the agreed design).
//   - Tide decides what to learn and judges mastery.
//   - Wren (Plain's engine) decides when: timed study is only ever a calendar block, whose notes carry a
//     tide:// link (MacCalendar.fill puts the block's note, with its `tide://agenda?item=…&block=…` line, there).
//   - Things 4 holds to-dos for deliverables only.
// So Things only ever reads Tide (what's being studied now) and opens tide:// links. Nothing here writes
// to Tide's mastery, lessons, plans or vault, and a tick in Things is never proof of learning: it's logged
// here, in Things' own append-only sync log, and Tide is not told.

/// tide:// links in a calendar block's notes or url, as Wren writes them.
enum TideLink {
    /// The characters Plain allows in a Tide link (LearnPlanner.linkCheck).
    private static let pattern = try! NSRegularExpression(pattern: "tide://[\\w/?=&%.-]+")

    /// The first tide:// link in any of the texts.
    static func find(_ texts: String?...) -> String? {
        for case let text? in texts {
            let range = NSRange(text.startIndex..., in: text)
            if let m = pattern.firstMatch(in: text, range: range), let r = Range(m.range, in: text) { return String(text[r]) }
        }
        return nil
    }

    /// A whole string that is one Tide link and nothing else (what Things will open).
    static func isLink(_ s: String) -> Bool {
        s.count <= 512 && find(s) == s
    }
}

/// Things 4's own record of the sync: what it received from Tide and what was ticked. One JSON object a
/// line in tide-sync.jsonl next to the database; only Things code writes it, and only by appending.
enum TideSyncLog {
    static var fileURL: URL { APIConfig.directory.appendingPathComponent("tide-sync.jsonl") }
    private static let queue = DispatchQueue(label: "things4.tide-sync-log")

    /// Adds one line: {at, kind, …fields}. Never rewrites or trims what's there.
    static func append(_ kind: String, _ fields: [String: Any] = [:]) {
        var entry = fields
        entry["kind"] = kind
        entry["at"] = ThingsAPI.timestamp(Date()) ?? ""
        guard JSONSerialization.isValidJSONObject(entry),
              var line = try? JSONSerialization.data(withJSONObject: entry, options: [.sortedKeys, .withoutEscapingSlashes]) else { return }
        line.append(0x0A)
        queue.sync {
            let url = fileURL
            let fm = FileManager.default
            if !fm.fileExists(atPath: url.path) {
                try? fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                fm.createFile(atPath: url.path, contents: nil, attributes: [.posixPermissions: 0o600])
            }
            guard let handle = try? FileHandle(forWritingTo: url) else { return }
            defer { try? handle.close() }
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: line)
        }
    }

    /// The newest `limit` entries, oldest first.
    static func read(limit: Int = 200) -> [[String: Any]] {
        queue.sync {
            guard let data = try? Data(contentsOf: fileURL), let text = String(data: data, encoding: .utf8) else { return [] }
            let lines = text.split(separator: "\n").suffix(max(1, min(limit, 5000)))
            return lines.compactMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any] }
        }
    }
}

/// Reads Tide's study API (127.0.0.1:47820). Every failure (Tide closed, the API off, no token, an
/// endpoint Tide doesn't have yet) is quietly nil: Things never shows a Tide error.
enum TideClient {
    /// THINGS4_TIDE_API for tests; else the port in Tide's settings.json, as Plain finds it.
    static var baseURL: URL {
        if let s = ProcessInfo.processInfo.environment["THINGS4_TIDE_API"], let u = URL(string: s) { return u }
        let settings = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Tide/settings.json")
        var port = 47820
        if let data = try? Data(contentsOf: settings),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let api = json["studyApi"] as? [String: Any], let p = api["port"] as? Int, p > 0 { port = p }
        return URL(string: "http://127.0.0.1:\(port)/v1")!
    }

    /// Tide keeps its token encrypted with its own key, so it is pasted into Plain once; Things reads
    /// Plain's copy (never writes it). THINGS4_TIDE_TOKEN for tests, and a test Tide never gets the real one.
    static var token: String? {
        let env = ProcessInfo.processInfo.environment
        if let t = env["THINGS4_TIDE_TOKEN"], !t.isEmpty { return t }
        if env["THINGS4_TIDE_API"] != nil { return nil }
        let secrets = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Plain/secrets.json")
        guard let data = try? Data(contentsOf: secrets),
              let all = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let t = all["tide-study-api"] as? String, !t.isEmpty else { return nil }
        return t
    }

    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 2
        c.timeoutIntervalForResource = 3
        c.waitsForConnectivity = false
        return URLSession(configuration: c)
    }()

    /// GET a Tide path (e.g. "now"); `done` gets the JSON (NSNull for a JSON null) or nil when it failed.
    static func get(_ path: String, _ done: @escaping (Any?) -> Void) {
        guard let token else { return done(nil) }
        var request = URLRequest(url: baseURL.appendingPathComponent(path))
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("Things 4", forHTTPHeaderField: "X-Client")
        session.dataTask(with: request) { data, response, error in
            guard error == nil, let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode), let data else { return done(nil) }
            done(try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]))
        }.resume()
    }

    // MARK: Studying now

    private static let lock = NSLock()
    private static var last: (at: Date, now: [String: Any]?)?
    /// What was last logged as received, so the log gets a line per change, not per poll.
    private static var loggedKey: String?

    /// Tide's GET /v1/now as Things passes it on: {lesson, itemId, startedAt} with clean values, or nil.
    static func clean(_ raw: Any?) -> [String: Any]? {
        guard let o = raw as? [String: Any] else { return nil }
        let lesson = (o["lesson"] as? String ?? "")
            .components(separatedBy: .controlCharacters).joined(separator: " ")
            .trimmingCharacters(in: .whitespaces)
        guard !lesson.isEmpty else { return nil }
        var out: [String: Any] = ["lesson": String(lesson.prefix(120))]
        if let id = o["itemId"] as? String, id.range(of: "^[\\w#.:%-]{1,80}$", options: .regularExpression) != nil { out["itemId"] = id }
        if let s = o["startedAt"] as? String, ISO8601DateFormatter().date(from: s) != nil || s.range(of: "^\\d{4}-\\d\\d-\\d\\dT", options: .regularExpression) != nil {
            out["startedAt"] = String(s.prefix(40))
        }
        return out
    }

    /// What Tide is open on right now, at most one request every 15 seconds however often it's asked.
    static func now(_ done: @escaping ([String: Any]?) -> Void) {
        lock.lock()
        if let last, Date().timeIntervalSince(last.at) < 15 { let v = last.now; lock.unlock(); return done(v) }
        lock.unlock()
        get("now") { raw in
            let value = clean(raw)
            lock.lock()
            last = (Date(), value)
            // Tide unreachable isn't news: only what Tide actually said is logged.
            guard raw != nil else { lock.unlock(); return done(nil) }
            let key = value.map { "\($0["lesson"] ?? "")|\($0["itemId"] ?? "")|\($0["startedAt"] ?? "")" }
            let changed = key != loggedKey && !(key == nil && loggedKey == nil)
            let before = loggedKey
            loggedKey = key
            lock.unlock()
            if changed {
                if let value { TideSyncLog.append("received", ["from": "tide", "endpoint": "/v1/now", "now": value]) }
                else if before != nil { TideSyncLog.append("received", ["from": "tide", "endpoint": "/v1/now", "now": NSNull()]) }
            }
            done(value)
        }
    }

    /// Forgets the cached answer (tests).
    static func reset() { lock.lock(); last = nil; loggedKey = nil; lock.unlock() }
}
