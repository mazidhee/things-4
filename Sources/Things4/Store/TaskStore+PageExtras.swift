import Foundation

/// Page comments (threads anchored to highlighted text) and backlinks (pages that link here).
extension TaskStore {
    private static var pageCommentsReady = false

    private func ensurePageComments() {
        guard !Self.pageCommentsReady else { return }
        // One row per comment; a thread is the comments sharing thread_id. The first carries the quote.
        try? db.run("""
        CREATE TABLE IF NOT EXISTS page_comments (
            id TEXT PRIMARY KEY, page_id TEXT NOT NULL, thread_id TEXT NOT NULL, quote TEXT NOT NULL DEFAULT '',
            author TEXT, body TEXT NOT NULL, created REAL NOT NULL, resolved INTEGER NOT NULL DEFAULT 0
        );
        """)
        try? db.run("CREATE INDEX IF NOT EXISTS idx_page_comments ON page_comments(page_id, thread_id);")
        Self.pageCommentsReady = true
    }

    private static func stamp(_ t: Double) -> String {
        let f = ISO8601DateFormatter()
        return f.string(from: Date(timeIntervalSince1970: t))
    }

    /// Threads on a page, oldest first: {id, quote, resolved, created, comments: [{id, author, body, created}]}.
    func pageThreads(_ pageID: String) -> [[String: Any]] {
        ensurePageComments()
        let rows = (try? db.query("SELECT * FROM page_comments WHERE page_id = ? ORDER BY created", [pageID])) ?? []
        var order: [String] = []
        var byThread: [String: [String: Any]] = [:]
        for r in rows {
            let tid = r["thread_id"] as? String ?? ""
            var c: [String: Any] = ["id": r["id"] ?? "", "body": r["body"] ?? "", "created": Self.stamp(r["created"] as? Double ?? 0)]
            if let a = r["author"] as? String { c["author"] = a }
            if byThread[tid] == nil {
                order.append(tid)
                byThread[tid] = ["id": tid, "quote": r["quote"] as? String ?? "", "resolved": false, "created": c["created"] ?? "", "comments": [[String: Any]]()]
            }
            var t = byThread[tid]!
            t["comments"] = (t["comments"] as? [[String: Any]] ?? []) + [c]
            if (r["resolved"] as? Int ?? 0) == 1 { t["resolved"] = true }
            if t["quote"] as? String == "", let q = r["quote"] as? String, !q.isEmpty { t["quote"] = q }
            byThread[tid] = t
        }
        return order.compactMap { byThread[$0] }
    }

    func pageThread(_ pageID: String, _ threadID: String) -> [String: Any]? {
        pageThreads(pageID).first { $0["id"] as? String == threadID }
    }

    /// Adds a comment: to `threadID` when it exists, else starts that thread (or a new one).
    func addPageComment(_ pageID: String, threadID: String?, quote: String?, body: String, author: String?) -> [String: Any] {
        ensurePageComments()
        let tid = threadID.flatMap { $0.isEmpty ? nil : $0 } ?? "c-" + UUID().uuidString.lowercased()
        let exists = pageThread(pageID, tid) != nil
        try? db.run("INSERT INTO page_comments (id, page_id, thread_id, quote, author, body, created, resolved) VALUES (?, ?, ?, ?, ?, ?, ?, 0)",
                    [UUID().uuidString.lowercased(), pageID, tid, exists ? "" : (quote ?? ""), author, body, Date().timeIntervalSince1970])
        // Replying re-opens a resolved thread, as in Notion.
        try? db.run("UPDATE page_comments SET resolved = 0 WHERE page_id = ? AND thread_id = ?", [pageID, tid])
        notifyStoreChange()
        return pageThread(pageID, tid) ?? [:]
    }

    func resolvePageThread(_ pageID: String, _ threadID: String, _ resolved: Bool) -> [String: Any]? {
        ensurePageComments()
        try? db.run("UPDATE page_comments SET resolved = ? WHERE page_id = ? AND thread_id = ?", [resolved ? 1 : 0, pageID, threadID])
        notifyStoreChange()
        return pageThread(pageID, threadID)
    }

    /// Deletes a whole thread, or one comment of it (the thread goes when its last comment does).
    func deletePageComment(_ pageID: String, _ threadID: String, commentID: String?) -> [String: Any]? {
        ensurePageComments()
        if let commentID {
            let first = pageThread(pageID, threadID)?["quote"] as? String ?? ""
            try? db.run("DELETE FROM page_comments WHERE page_id = ? AND thread_id = ? AND id = ?", [pageID, threadID, commentID])
            // Keep the quote on whichever comment is now first.
            if let next = (try? db.query("SELECT id FROM page_comments WHERE page_id = ? AND thread_id = ? ORDER BY created LIMIT 1", [pageID, threadID]))?.first?["id"] as? String {
                try? db.run("UPDATE page_comments SET quote = ? WHERE id = ? AND quote = ''", [first, next])
            }
        } else {
            try? db.run("DELETE FROM page_comments WHERE page_id = ? AND thread_id = ?", [pageID, threadID])
        }
        notifyStoreChange()
        return pageThread(pageID, threadID)
    }

    /// Pages whose content links to `id`: a page link in their blocks, or [[Title]] in Markdown an
    /// agent wrote. `context` is the line the link is on.
    func backlinks(_ id: String) -> [[String: Any]] {
        guard let target = doc(id) else { return [] }
        let title = target.title.trimmingCharacters(in: .whitespaces)
        let rows = (try? db.query("SELECT id, title, icon, section, blocks, markdown FROM docs WHERE trashed = 0 AND id != ?", [id])) ?? []
        var out: [[String: Any]] = []
        for r in rows {
            let blocks = r["blocks"] as? String ?? "", markdown = r["markdown"] as? String ?? ""
            var linked = false
            if !blocks.isEmpty {
                if blocks.contains(id), let json = try? JSONSerialization.jsonObject(with: Data(blocks.utf8)) { linked = Self.links(json, to: id) }
            } else if !title.isEmpty {
                linked = markdown.range(of: "[[\(title)]]", options: .caseInsensitive) != nil || markdown.contains("page=\(id)")
            }
            guard linked else { continue }
            var item: [String: Any] = ["id": r["id"] ?? "", "title": r["title"] ?? ""]
            if let icon = r["icon"] as? String { item["icon"] = icon }
            if (r["section"] as? String) == "project" { item["project"] = true }
            if !title.isEmpty, let line = markdown.split(separator: "\n").first(where: { $0.range(of: "[[\(title)]]", options: .caseInsensitive) != nil }) {
                var text = String(line).replacingOccurrences(of: "[[", with: "").replacingOccurrences(of: "]]", with: "")
                text = text.replacingOccurrences(of: #"\$([^$\n]+)\$"#, with: "$1", options: .regularExpression)
                text = text.replacingOccurrences(of: #"^[\s#>*\-\d.\[\]x]+"#, with: "", options: .regularExpression).trimmingCharacters(in: .whitespaces)
                if text.count > 160 { text = String(text.prefix(157)) + "…" }
                if text.caseInsensitiveCompare(title) != .orderedSame { item["context"] = text }
            }
            out.append(item)
        }
        return out
    }

    /// Whether editor blocks hold an inline page link (not a sub-page block) to `id`.
    private static func links(_ node: Any, to id: String) -> Bool {
        if let dict = node as? [String: Any] {
            if dict["type"] as? String == "pageLink", (dict["props"] as? [String: Any])?["pageId"] as? String == id { return true }
            return dict.values.contains { links($0, to: id) }
        }
        if let list = node as? [Any] { return list.contains { links($0, to: id) } }
        return false
    }
}
