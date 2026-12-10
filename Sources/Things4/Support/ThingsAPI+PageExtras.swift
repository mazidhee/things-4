import Foundation

/// /v1/pages/{id}/backlinks and /v1/pages/{id}/comments[/{thread}].
extension ThingsAPI {
    /// Handles the page extras routes; nil when the request isn't one of them.
    static func pageExtras(_ method: String, _ parts: [String], _ object: Params, query: [String: Any], source: String?) throws -> HTTPResponse? {
        guard parts.count >= 3, parts[0] == "pages", ["backlinks", "comments"].contains(parts[2]) else { return nil }
        let page = try self.page(parts[1])
        let store = TaskStore.shared
        if parts[2] == "backlinks" {
            guard method == "GET" else { return nil }
            return .ok(store.backlinks(page.id))
        }
        let thread = parts.count >= 4 ? parts[3] : nil
        switch (method, thread) {
        case ("GET", nil):
            return .ok(store.pageThreads(page.id))
        case ("GET", let t?):
            guard let found = store.pageThread(page.id, t) else { throw Failure("No comment thread \(t) on that page.", status: 404) }
            return .ok(found)
        case ("POST", _):
            let body = (object["body"] as? String ?? object["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !body.isEmpty else { throw Failure("Send body: the comment's text (and quote: the text it's about, or thread: a thread id to reply to).") }
            let author = (object["agent"] as? String).flatMap { $0.isEmpty ? nil : Agents.canonical($0) } ?? Agents.canonical(source)
            let made = store.addPageComment(page.id, threadID: thread ?? object["thread"] as? String, quote: object["quote"] as? String, body: body, author: author)
            return HTTPResponse(status: 201, body: made)
        case ("PATCH", let t?), ("PUT", let t?):
            guard let resolved = bool(object, "resolved") else { throw Failure("Send resolved: true or false.") }
            guard let found = store.resolvePageThread(page.id, t, resolved) else { throw Failure("No comment thread \(t) on that page.", status: 404) }
            return .ok(found)
        case ("DELETE", let t?):
            let left = store.deletePageComment(page.id, t, commentID: query["comment"] as? String)
            return .ok(left ?? ["deleted": true])
        default:
            return nil
        }
    }

    /// What agents get with GET /v1/pages/{id}: the page plus who links to it and its comments.
    static func pageForAgents(_ d: TaskStore.Doc) -> [String: Any] {
        var out = encode(d, full: true)
        out["backlinks"] = TaskStore.shared.backlinks(d.id).map { ["id": $0["id"] ?? "", "title": $0["title"] ?? ""] }
        out["comments"] = TaskStore.shared.pageThreads(d.id)
        return out
    }
}
