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
    func launchPlainIfNeeded() {
        guard Self.readConnect() == nil else { return }
        if let at = launchedAt, Date().timeIntervalSince(at) < 15 { return }
        launchedAt = Date()
        let open = Process()
        open.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        open.arguments = ["-g", "-j", "-b", "local.rakazo.desktop"]
        try? open.run()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else { return }
        resolve(attempt: 0) { [weak self] connect in
            guard let self else { return }
            guard let connect else {
                let body = Data(Self.offlinePage.utf8)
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

    /// Waits up to about 10 seconds for Plain's server, starting Plain if needed.
    private func resolve(attempt: Int, _ done: @escaping (Connect?) -> Void) {
        if let connect = Self.readConnect() { done(connect); return }
        if attempt == 0 { launchPlainIfNeeded() }
        guard attempt < 40 else { done(nil); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in self?.resolve(attempt: attempt + 1, done) }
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

    private static let offlinePage = """
    <!doctype html><meta charset="utf-8"><style>body{font:14px -apple-system,sans-serif;color:#787774;display:grid;place-items:center;height:96vh;margin:0;text-align:center}
    @media (prefers-color-scheme:dark){body{color:#9b9b9b;background:#191919}}button{font:inherit;margin-top:10px;padding:5px 12px;border-radius:6px;border:1px solid #ccc;background:none;color:inherit;cursor:pointer}</style>
    <div><b style="color:inherit">Plain isn't running.</b><br>Its chat appears here once Plain is open.<br><button onclick="location.reload()">Retry</button></div>
    """
}
