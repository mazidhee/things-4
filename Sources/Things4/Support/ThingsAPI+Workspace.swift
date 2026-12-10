import Foundation
import WebKit

/// /v1/journal[/{date}], /v1/files[/{id}] and /v1/tags/{name}/pages: the journal, files in pages
/// and tagged pages (ideas adapted from AFFiNE, MIT; see THIRD_PARTY_NOTICES.md).
extension ThingsAPI {
    static func workspaceExtras(_ method: String, _ parts: [String], _ object: Params, query: [String: Any], source: String?) throws -> HTTPResponse? {
        let store = TaskStore.shared
        switch (method, parts.first ?? "", parts.count) {
        case ("GET", "journal", 1):
            return .ok(["dates": store.journalDates(), "today": TaskStore.journalDay.string(from: Date())])
        case ("GET", "journal", 2):
            let date = try journalDate(parts[1])
            return .ok(["date": date, "page": store.journalDoc(date).map { encode($0) as Any } ?? NSNull()])
        case ("POST", "journal", 2), ("PUT", "journal", 2):
            let date = try journalDate(parts[1])
            guard let d = store.ensureJournal(date, by: Agents.canonical(source)) else { throw Failure("Couldn't make the journal page for \(date).") }
            if let md = object["append-markdown"] as? String, !md.isEmpty {
                _ = try updatePage(d.id, ["append-markdown": md], source: source)
            }
            return HTTPResponse(status: 201, body: encode(store.doc(d.id)!, full: true))
        case ("POST", "files", 1):
            let name = (object["name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "file"
            var type = object["type"] as? String ?? ""
            guard var raw = object["data"] as? String else { throw Failure("Send data: the file as base64 (or a data: URL), with name and type.") }
            if raw.hasPrefix("data:"), let comma = raw.firstIndex(of: ",") {
                if type.isEmpty { type = String(raw[raw.index(raw.startIndex, offsetBy: 5)..<comma]).replacingOccurrences(of: ";base64", with: "") }
                raw = String(raw[raw.index(after: comma)...])
            }
            guard let data = Data(base64Encoded: raw, options: .ignoreUnknownCharacters) else { throw Failure("data isn't valid base64.") }
            guard data.count <= 50_000_000 else { throw Failure("Files can be up to 50 MB.") }
            return HTTPResponse(status: 201, body: store.addFile(name: name, type: type.isEmpty ? "application/octet-stream" : type, data: data))
        case ("GET", "files", 2):
            guard let f = store.file(parts[1]) else { throw Failure("No file \(parts[1]).", status: 404) }
            return .ok(["id": parts[1], "name": f.name, "type": f.type, "size": f.data.count, "data": f.data.base64EncodedString()])
        case ("GET", "tags", 3) where parts[2] == "pages":
            return .ok(store.docs(tagged: parts[1]).map { encode($0) })
        default:
            return nil
        }
    }

    /// "today", "yesterday", "tomorrow" or yyyy-MM-dd.
    static func journalDate(_ raw: String) throws -> String {
        let cal = Calendar.current
        switch raw.lowercased() {
        case "today": return TaskStore.journalDay.string(from: Date())
        case "yesterday": return TaskStore.journalDay.string(from: cal.date(byAdding: .day, value: -1, to: Date())!)
        case "tomorrow": return TaskStore.journalDay.string(from: cal.date(byAdding: .day, value: 1, to: Date())!)
        default:
            guard let d = TaskStore.journalDay.date(from: raw) else { throw Failure("A journal date is yyyy-mm-dd, today, yesterday or tomorrow.") }
            return TaskStore.journalDay.string(from: d)
        }
    }
}

/// Serves files kept in the database to the workspace: things-file://f/<sha256>/<name>.
final class FileSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "things-file"
    static let shared = FileSchemeHandler()

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        let id = url.pathComponents.dropFirst().first ?? ""
        guard url.host == "f", let file = TaskStore.shared.file(id) else {
            task.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: ["Access-Control-Allow-Origin": "*"])!)
            task.didFinish()
            return
        }
        let headers = ["Content-Type": file.type, "Content-Length": "\(file.data.count)", "Access-Control-Allow-Origin": "*",
                       "Cache-Control": "max-age=31536000, immutable"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(file.data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
