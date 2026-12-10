import AppKit
import WebKit

/// Serves Plain's chat inside the workspace design. The page loads `plain-embed://app/…` in an
/// iframe; this forwards each request to Plain's local server (from Plain's connect.json),
/// adds Plain's desktop token, and streams the answer back. The token never reaches page
/// JavaScript. Plain's `frame-ancestors 'none'` is dropped so the chat can sit in the page.
final class PlainEmbedSchemeHandler: NSObject, WKURLSchemeHandler, URLSessionDataDelegate {
    static let scheme = "plain-embed"

    private struct Connect { let origin: URL; let token: String }

    private lazy var session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: .main)
    /// Live requests, by their URLSession task. Removed when WebKit stops them, so nothing is
    /// sent to a task WebKit has already let go of (that would crash).
    private var live: [Int: WKURLSchemeTask] = [:]
    private var launchedAt: Date?

    private static var connectURL: URL {
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Plain/connect.json")
    }

    private static func readConnect() -> Connect? {
        guard let data = try? Data(contentsOf: connectURL),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let origin = (object["origin"] as? String).flatMap(URL.init(string:)),
              let token = object["token"] as? String,
              let host = origin.host, host == "127.0.0.1" || host == "localhost" else { return nil }
        return Connect(origin: origin, token: token)
    }

    /// Whether Plain is running with its server up.
    static var isAvailable: Bool { readConnect() != nil }

    /// Starts Plain in the background (no window) if its server isn't up.
    /// The first, automatic try is hidden; Retry opens Plain's window so a stuck start
    /// (a keychain prompt, an error) shows its reason instead of failing quietly.
    /// Plain's engine: a background helper Things 4 owns (no Dock icon), installed next to Things' data.
    static var engineURL: URL {
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Things4/PlainEngine.app")
    }
    static var engineInstalled: Bool { FileManager.default.fileExists(atPath: engineURL.path) }

    func launchPlainIfNeeded(visible: Bool = false) {
        guard Self.readConnect() == nil else { return }
        // Things 4 runs the agent server itself once it's installed; PlainEngine is the fallback.
        // Once Things 4 has its own server, PlainEngine is never launched again (each start of it
        // asks the keychain for "nod Safe Storage").
        if ServerSupervisor.shared.isInstalled { ServerSupervisor.shared.ensureStarted(); return }
        launchLegacyEngine()
    }

    /// PlainEngine.app (or an older Plain.app), for when Things 4's own server isn't installed.
    func launchLegacyEngine() {
        guard Self.readConnect() == nil else { return }
        // A start takes a few seconds (it unlocks Plain's keys); never interrupt one in progress.
        if let at = launchedAt, Date().timeIntervalSince(at) < 30 { return }
        launchedAt = Date()
        let open = Process()
        open.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        // By path when the engine is installed (certain); by bundle id otherwise (an older Plain.app).
        let target = Self.engineInstalled ? [Self.engineURL.path] : ["-b", "local.rakazo.desktop"]
        // `open -g` (not -j): a hidden launch stalls at the keychain unlock. The engine is an
        // LSUIElement app, so -g alone shows no window and no Dock icon.
        open.arguments = ["-g"] + target
        try? open.run()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else { return }
        // The Things page calls Plain's /api directly (fetch, EventSource, uploads). Answer the
        // browser's CORS check here; the token is still added only on the real request below.
        if urlSchemeTask.request.httpMethod == "OPTIONS" {
            urlSchemeTask.didReceive(HTTPURLResponse(url: url, statusCode: 204, httpVersion: "HTTP/1.1", headerFields: [
                "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE",
                "Access-Control-Allow-Headers": "Content-Type, Accept, Last-Event-ID", "Access-Control-Max-Age": "600"])!)
            urlSchemeTask.didFinish()
            return
        }
        let retry = url.query?.contains("plainretry=1") == true
        resolve(attempt: 0, visible: retry) { [weak self] connect in
            guard let self else { return }
            guard let connect else {
                let body = Data((ServerSupervisor.shared.isRunning ? Self.startingPage
                    : Self.engineInstalled || Self.legacyPlainInstalled || ServerSupervisor.shared.isInstalled ? Self.offlinePage : Self.notInstalledPage).utf8)
                urlSchemeTask.didReceive(HTTPURLResponse(url: url, statusCode: 503, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/html; charset=utf-8"])!)
                urlSchemeTask.didReceive(body)
                urlSchemeTask.didFinish()
                return
            }
            var parts = URLComponents(url: connect.origin, resolvingAgainstBaseURL: false)!
            parts.path = url.path.isEmpty ? "/" : url.path
            parts.percentEncodedQuery = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedQuery
            guard let target = parts.url else { return }
            var request = URLRequest(url: target, timeoutInterval: 300)
            request.httpMethod = urlSchemeTask.request.httpMethod ?? "GET"
            request.httpBody = urlSchemeTask.request.httpBody ?? Self.read(urlSchemeTask.request.httpBodyStream)
            for (key, value) in urlSchemeTask.request.allHTTPHeaderFields ?? [:] {
                let k = key.lowercased()
                if ["host", "origin", "referer", "cookie"].contains(k) { continue }
                request.setValue(value, forHTTPHeaderField: key)
            }
            request.setValue(connect.token, forHTTPHeaderField: "x-nod-desktop-token")
            request.setValue("iframe", forHTTPHeaderField: "Sec-Fetch-Dest")
            let task = self.session.dataTask(with: request)
            self.live[task.taskIdentifier] = urlSchemeTask
            objc_setAssociatedObject(urlSchemeTask, &Self.taskKey, task, .OBJC_ASSOCIATION_RETAIN)
            task.resume()
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        if let task = objc_getAssociatedObject(urlSchemeTask, &Self.taskKey) as? URLSessionTask {
            live.removeValue(forKey: task.taskIdentifier)
            task.cancel()
        }
    }

    private static var taskKey = 0

    /// A call to Plain's own API (e.g. /api/code-sessions) for the Things page, with the token
    /// added here. Answers {status, body}.
    func callPlain(method: String, path: String, body: Data?, done: @escaping (Int, Any?) -> Void) {
        resolve(attempt: 0) { connect in
            guard let connect, let url = URL(string: path, relativeTo: connect.origin) else {
                done(503, ["error": "Dee isn't running."]); return
            }
            var request = URLRequest(url: url, timeoutInterval: 30)
            request.httpMethod = method
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue(connect.token, forHTTPHeaderField: "x-nod-desktop-token")
            URLSession.shared.dataTask(with: request) { data, response, error in
                let status = (response as? HTTPURLResponse)?.statusCode ?? 502
                let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0, options: [.fragmentsAllowed]) }
                DispatchQueue.main.async { done(error == nil ? status : 502, json ?? ["error": error?.localizedDescription ?? "No answer from Dee."]) }
            }.resume()
        }
    }

    /// Raw bytes from Dee's API (a file), with the token added here.
    func fetchData(path: String, done: @escaping (Int, Data?) -> Void) {
        resolve(attempt: 0) { connect in
            guard let connect, let url = URL(string: path, relativeTo: connect.origin) else { done(503, nil); return }
            var request = URLRequest(url: url, timeoutInterval: 60)
            request.setValue(connect.token, forHTTPHeaderField: "x-nod-desktop-token")
            URLSession.shared.dataTask(with: request) { data, response, error in
                let status = (response as? HTTPURLResponse)?.statusCode ?? 502
                DispatchQueue.main.async { done(error == nil ? status : 502, data) }
            }.resume()
        }
    }

    /// fetch() bodies arrive as a stream.
    private static func read(_ stream: InputStream?) -> Data? {
        guard let stream else { return nil }
        stream.open(); defer { stream.close() }
        var data = Data(), buffer = [UInt8](repeating: 0, count: 64 * 1024)
        while stream.hasBytesAvailable {
            let n = stream.read(&buffer, maxLength: buffer.count)
            if n <= 0 { break }
            data.append(buffer, count: n)
        }
        return data
    }

    /// Waits up to about 25 seconds for Plain's server, starting it if needed.
    private func resolve(attempt: Int, visible: Bool = false, _ done: @escaping (Connect?) -> Void) {
        if let connect = Self.readConnect() { done(connect); return }
        if attempt == 0 { launchPlainIfNeeded(visible: visible) }
        guard attempt < 100 else { done(nil); return }   // up to 25 s
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in self?.resolve(attempt: attempt + 1, visible: visible, done) }
    }

    // MARK: - Streaming the answer back

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let schemeTask = live[dataTask.taskIdentifier], let http = response as? HTTPURLResponse, let url = schemeTask.request.url else {
            completionHandler(.cancel); return
        }
        var headers: [String: String] = [:]
        for (k, v) in http.allHeaderFields {
            guard let key = k as? String, let value = v as? String else { continue }
            let lower = key.lowercased()
            if lower == "x-frame-options" || lower == "set-cookie" || lower == "content-length" || lower == "content-encoding" { continue }
            if lower == "content-security-policy" {
                // Keep the policy, minus frame-ancestors, so the chat can be framed here.
                let kept = value.split(separator: ";").map { $0.trimmingCharacters(in: .whitespaces) }
                    .filter { !$0.lowercased().hasPrefix("frame-ancestors") }.joined(separator: "; ")
                if !kept.isEmpty { headers[key] = kept }
                continue
            }
            headers[key] = value
        }
        // The Things page calls Plain's /api/code-sessions directly; let it read the answer.
        if url.path.hasPrefix("/api/") { headers["Access-Control-Allow-Origin"] = "*" }
        let forwarded = HTTPURLResponse(url: url, statusCode: http.statusCode, httpVersion: "HTTP/1.1", headerFields: headers)!
        schemeTask.didReceive(forwarded)
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        live[dataTask.taskIdentifier]?.didReceive(data)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let schemeTask = live.removeValue(forKey: task.taskIdentifier) else { return }
        if let error, (error as NSError).code != NSURLErrorCancelled { schemeTask.didFailWithError(error) } else { schemeTask.didFinish() }
    }

    /// The server is up but not ready yet (it opens its database first): retry shortly.
    private static let startingPage = """
    <!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="2">
    <body style="font:14px -apple-system;color:#888;display:grid;place-items:center;height:90vh;margin:0;background:transparent">
    <div>Agents are starting…</div></body>
    """

    private static var legacyPlainInstalled: Bool {
        NSWorkspace.shared.urlForApplication(withBundleIdentifier: "local.rakazo.desktop") != nil
    }

    private static let notInstalledPage = """
    <!doctype html><meta charset="utf-8"><style>body{font:14px -apple-system,sans-serif;color:#787774;display:grid;place-items:center;height:96vh;margin:0;text-align:center}
    @media (prefers-color-scheme:dark){body{color:#9b9b9b;background:#191919}}</style>
    <div><b style="color:inherit">Dee's engine isn't installed.</b><br>Chat, the morning brief and planning need it.<br>It lives at ~/Library/Application Support/Things4/PlainEngine.app.</div>
    """

    private static let offlinePage = """
    <!doctype html><meta charset="utf-8"><style>body{font:14px -apple-system,sans-serif;color:#787774;display:grid;place-items:center;height:96vh;margin:0;text-align:center}
    @media (prefers-color-scheme:dark){body{color:#9b9b9b;background:#191919}}button{font:inherit;margin-top:10px;padding:5px 12px;border-radius:6px;border:1px solid #ccc;background:none;color:inherit;cursor:pointer}</style>
    <div><b style="color:inherit">Dee isn't running.</b><br>The chat appears here once Dee's engine is up.<br><button onclick="var u=new URL(location.href);u.searchParams.set('plainretry','1');location.replace(u.toString())">Retry</button></div>
    """
}
