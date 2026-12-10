import Foundation

/// Search beyond what the interface already holds: database rows (every column, plus the row's own
/// page) and the text inside pages. Read-only.
extension TaskStore {
    private static func searchJSON(_ raw: Any?) -> Any? {
        guard let s = raw as? String, !s.isEmpty else { return nil }
        return try? JSONSerialization.jsonObject(with: Data(s.utf8))
    }

    /// A cell as plain words: text, numbers, ticks, and lists of names.
    private static func searchText(_ value: Any?) -> String {
        switch value {
        case let s as String: return s
        case let n as NSNumber: return n.stringValue
        case let list as [Any]: return list.map { searchText($0) }.filter { !$0.isEmpty }.joined(separator: ", ")
        case let d as [String: Any]: return (d["name"] as? String) ?? (d["title"] as? String) ?? ""
        default: return ""
        }
    }

    /// A short piece of `text` around the first match.
    private static func snippet(_ text: String, _ needle: String) -> String {
        let flat = text.replacingOccurrences(of: "\n", with: " ").replacingOccurrences(of: "#", with: "")
            .replacingOccurrences(of: "*", with: "").replacingOccurrences(of: "  ", with: " ")
        guard let range = flat.lowercased().range(of: needle) else { return String(flat.prefix(90)) }
        let at = flat.distance(from: flat.lowercased().startIndex, to: range.lowerBound)
        let start = max(0, at - 30)
        let s = flat.index(flat.startIndex, offsetBy: start)
        let e = flat.index(s, offsetBy: min(110, flat.distance(from: s, to: flat.endIndex)))
        return (start > 0 ? "…" : "") + flat[s..<e].trimmingCharacters(in: .whitespaces) + (e < flat.endIndex ? "…" : "")
    }

    /// Rows whose title, other values or row page contain `query`, best (title) matches first.
    func searchRows(_ query: String, limit: Int = 40) -> [[String: Any]] {
        let needle = query.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        guard !needle.isEmpty else { return [] }
        let tables = (try? db.query("""
            SELECT d.id, d.page_id, d.title, d.columns, p.title AS page_title, p.icon AS page_icon, p.section AS page_section, p.trashed AS page_trashed
            FROM dbs d LEFT JOIN docs p ON p.id = d.page_id
            """)) ?? []
        var out: [(rank: Int, modified: Double, item: [String: Any])] = []
        for t in tables where (t["page_trashed"] as? Int ?? 0) == 0 {
            guard let dbID = t["id"] as? String else { continue }
            let columns = (Self.searchJSON(t["columns"]) as? [[String: Any]]) ?? []
            let titleID = columns.first?["id"] as? String
            let rows = (try? db.query("SELECT r.id, r.vals, r.modified, p.body FROM db_rows r LEFT JOIN pages p ON p.id = 'row:' || r.id WHERE r.db_id = ?", [dbID])) ?? []
            for r in rows {
                guard let rowID = r["id"] as? String else { continue }
                let values = (Self.searchJSON(r["vals"]) as? [String: Any]) ?? [:]
                let title = titleID.map { Self.searchText(values[$0]) } ?? ""
                var rank = -1
                var matched = ""
                if title.lowercased().contains(needle) {
                    rank = title.lowercased().hasPrefix(needle) ? 0 : 1
                } else if let hit = columns.dropFirst().first(where: { Self.searchText(values[$0["id"] as? String ?? ""]).lowercased().contains(needle) }) {
                    rank = 2
                    matched = "\(hit["name"] as? String ?? ""): " + Self.snippet(Self.searchText(values[hit["id"] as? String ?? ""]), needle)
                } else if let body = Self.searchJSON(r["body"]) as? [String: Any], let markdown = body["markdown"] as? String,
                          markdown.lowercased().contains(needle) {
                    rank = 3
                    matched = Self.snippet(markdown, needle)
                }
                guard rank >= 0 else { continue }
                var item: [String: Any] = ["db": dbID, "row": rowID, "title": title, "database": t["title"] as? String ?? "",
                                           "page-id": t["page_id"] as? String ?? "", "page-title": t["page_title"] as? String ?? "",
                                           "page-icon": t["page_icon"] as? String ?? "", "page-kind": (t["page_section"] as? String) == "project" ? "project" : "page"]
                if !matched.isEmpty { item["match"] = matched }
                out.append((rank, r["modified"] as? Double ?? 0, item))
            }
        }
        return out.sorted { $0.rank != $1.rank ? $0.rank < $1.rank : $0.modified > $1.modified }.prefix(limit).map(\.item)
    }

    /// Pages whose text (not just the title) contains `query`.
    func searchPageText(_ query: String, limit: Int = 30) -> [[String: Any]] {
        let needle = query.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        guard !needle.isEmpty else { return [] }
        let rows = (try? db.query("""
            SELECT id, title, icon, markdown FROM docs
            WHERE trashed = 0 AND section != 'project' AND instr(lower(markdown), ?) > 0
            ORDER BY modified DESC LIMIT ?
            """, [needle, limit])) ?? []
        return rows.map { r in
            ["id": r["id"] as? String ?? "", "title": r["title"] as? String ?? "", "icon": r["icon"] as? String ?? "",
             "match": Self.snippet(r["markdown"] as? String ?? "", needle)]
        }
    }
}
