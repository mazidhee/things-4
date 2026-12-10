import Foundation

/// Databases on pages: a table with your own columns (text, status, select, date, number, checkbox,
/// url, person) that you and your agents fill in. Each row remembers who changed it last and when.
extension TaskStore {
    static let columnTypes: Set<String> = ["text", "status", "select", "date", "number", "checkbox", "url", "person"]
    static let defaultStatus: [[String: Any]] = [["name": "Not started", "color": "gray"], ["name": "In progress", "color": "blue"],
                                                 ["name": "Waiting", "color": "yellow"], ["name": "Done", "color": "green"]]

    private static func json(_ raw: Any?) -> Any? {
        guard let s = raw as? String else { return nil }
        return try? JSONSerialization.jsonObject(with: Data(s.utf8))
    }
    private static func text(_ value: Any) -> String {
        String(data: (try? JSONSerialization.data(withJSONObject: value)) ?? Data("null".utf8), encoding: .utf8) ?? "null"
    }

    func databases(pageID: String? = nil) -> [[String: Any]] {
        let rows = pageID.map { (try? db.query("SELECT * FROM dbs WHERE page_id = ? ORDER BY position, created", [$0])) ?? [] }
            ?? ((try? db.query("SELECT * FROM dbs ORDER BY modified DESC")) ?? [])
        return rows.map { r in
            var out = Self.database(r)
            out["rows"] = (try? db.query("SELECT COUNT(*) AS n FROM db_rows WHERE db_id = ?", [r["id"] as? String ?? ""]))?.first?["n"] ?? 0
            return out
        }
    }

    func database(_ id: String) -> [String: Any]? {
        guard let r = (try? db.query("SELECT * FROM dbs WHERE id = ?", [id]))?.first else { return nil }
        var out = Self.database(r)
        let withPage = Set(((try? db.query("SELECT substr(p.id, 5) AS rid FROM pages p JOIN db_rows r ON r.id = substr(p.id, 5) WHERE p.id LIKE 'row:%' AND r.db_id = ? AND p.body NOT IN ('', '{}')", [id])) ?? []).compactMap { $0["rid"] as? String })
        out["rows"] = ((try? db.query("SELECT * FROM db_rows WHERE db_id = ? ORDER BY position, created", [id])) ?? []).map { r -> [String: Any] in
            var row = Self.row(r)
            if withPage.contains(r["id"] as? String ?? "") { row["has-page"] = true }
            return row
        }
        return out
    }

    /// A row opens as a page, as in Notion: its body (editor blocks plus Markdown for agents) lives in
    /// pages under "row:<id>".
    func rowPage(_ rowID: String) -> [String: Any] {
        guard let r = (try? db.query("SELECT body, modified FROM pages WHERE id = ?", ["row:" + rowID]))?.first,
              let body = Self.json(r["body"]) as? [String: Any] else { return ["markdown": "", "blocks": NSNull()] }
        return ["markdown": body["markdown"] ?? "", "blocks": body["blocks"] ?? NSNull(), "page-modified": r["modified"] ?? 0]
    }

    func setRowPage(_ dbID: String, _ rowID: String, blocks: Any?, markdown: String, by: String?) {
        let now = Date().timeIntervalSince1970
        let body: [String: Any] = ["markdown": markdown, "blocks": blocks ?? NSNull()]
        try? db.run("INSERT INTO pages (id, body, modified) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET body=excluded.body, modified=excluded.modified",
                    ["row:" + rowID, Self.text(body), now])
        try? db.run("UPDATE db_rows SET modified = ?, modified_by = ? WHERE id = ?", [now, by, rowID])
        try? db.run("UPDATE dbs SET modified = ?, modified_by = ? WHERE id = ?", [now, by, dbID])
        // Typing in the editor doesn't reload the workspace (the editor keeps its own state); agents' edits do.
        if blocks == nil { notifyStoreChange() }
    }

    func row(_ dbID: String, _ rowID: String) -> [String: Any]? {
        guard let r = (try? db.query("SELECT * FROM db_rows WHERE id = ? AND db_id = ?", [rowID, dbID]))?.first else { return nil }
        return Self.row(r).merging(rowPage(rowID)) { a, _ in a }
    }

    /// By id, or by title (case-insensitive), optionally only on one page.
    func databaseID(_ ref: String, pageID: String? = nil) -> String? {
        if (try? db.query("SELECT id FROM dbs WHERE id = ?", [ref]))?.first != nil { return ref }
        return databases(pageID: pageID).first { ($0["title"] as? String ?? "").caseInsensitiveCompare(ref) == .orderedSame }?["id"] as? String
    }

    private static func database(_ r: [String: Any]) -> [String: Any] {
        var out: [String: Any] = ["id": r["id"] ?? "", "page-id": r["page_id"] ?? "", "title": r["title"] ?? "",
                                  "columns": json(r["columns"]) ?? [], "created": r["created"] ?? 0, "modified": r["modified"] ?? 0]
        if let by = r["modified_by"] { out["modified-by"] = by }
        return out
    }

    private static func row(_ r: [String: Any]) -> [String: Any] {
        var out: [String: Any] = ["id": r["id"] ?? "", "values": json(r["vals"]) ?? [:], "created": r["created"] ?? 0, "modified": r["modified"] ?? 0]
        if let by = r["modified_by"] { out["modified-by"] = by }
        return out
    }

    /// Columns from loose input: {name, type?, options?:[String|{name,color}]}; ids kept when given.
    static func columns(_ raw: [[String: Any]], keeping old: [[String: Any]] = []) -> [[String: Any]] {
        raw.compactMap { c -> [String: Any]? in
            let name = (c["name"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            guard !name.isEmpty else { return nil }
            let type = (c["type"] as? String).map { $0.lowercased() }.flatMap { columnTypes.contains($0) ? $0 : nil } ?? "text"
            let existing = old.first { ($0["id"] as? String) == (c["id"] as? String) || ($0["name"] as? String)?.caseInsensitiveCompare(name) == .orderedSame }
            var out: [String: Any] = ["id": c["id"] as? String ?? existing?["id"] as? String ?? "c" + TaskItem.newID().prefix(8), "name": name, "type": type]
            if type == "status" || type == "select" {
                let palette = ["gray", "blue", "yellow", "green", "orange", "red", "purple", "pink", "brown"]
                var opts: [[String: Any]] = (c["options"] as? [Any] ?? []).enumerated().compactMap { i, o in
                    if let s = o as? String { return ["name": s, "color": palette[i % palette.count]] }
                    if let d = o as? [String: Any], let n = d["name"] as? String { return ["name": n, "color": d["color"] as? String ?? palette[i % palette.count]] }
                    return nil
                }
                if opts.isEmpty { opts = (existing?["options"] as? [[String: Any]]) ?? (type == "status" ? defaultStatus : []) }
                out["options"] = opts
            }
            if let w = c["width"] as? Double { out["width"] = w }
            return out
        }
    }

    func addDatabase(pageID: String, title: String, columns raw: [[String: Any]], by: String?) -> [String: Any] {
        let id = TaskItem.newID(), now = Date().timeIntervalSince1970
        var cols = Self.columns(raw)
        if cols.isEmpty { cols = Self.columns([["name": "Name"], ["name": "Status", "type": "status"], ["name": "Due", "type": "date"], ["name": "Notes"]]) }
        let position = ((try? db.query("SELECT MAX(position) AS p FROM dbs WHERE page_id = ?", [pageID]))?.first?["p"] as? Double ?? 0) + 1
        try? db.run("INSERT INTO dbs (id, page_id, title, columns, position, created, modified, modified_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    [id, pageID, title, Self.text(cols), position, now, now, by])
        notifyStoreChange()
        return database(id) ?? [:]
    }

    func updateDatabase(_ id: String, title: String?, columns raw: [[String: Any]]?, addColumns: [[String: Any]]?, pageID: String?, by: String?) -> [String: Any]? {
        guard let current = database(id) else { return nil }
        let old = current["columns"] as? [[String: Any]] ?? []
        var cols = raw.map { Self.columns($0, keeping: old) } ?? old
        if let add = addColumns { cols += Self.columns(add).filter { n in !cols.contains { ($0["name"] as? String)?.caseInsensitiveCompare(n["name"] as? String ?? "") == .orderedSame } } }
        try? db.run("UPDATE dbs SET title = ?, columns = ?, page_id = ?, modified = ?, modified_by = ? WHERE id = ?",
                    [title ?? current["title"] as? String ?? "", Self.text(cols), pageID ?? current["page-id"] as? String ?? "", Date().timeIntervalSince1970, by, id])
        notifyStoreChange()
        return database(id)
    }

    func deleteDatabase(_ id: String) {
        try? db.run("DELETE FROM pages WHERE id IN (SELECT 'row:' || id FROM db_rows WHERE db_id = ?)", [id])
        try? db.run("DELETE FROM db_rows WHERE db_id = ?", [id])
        try? db.run("DELETE FROM dbs WHERE id = ?", [id])
        notifyStoreChange()
    }

    /// Values keyed by column id or column name; unknown names add a text column.
    private func keyed(_ dbID: String, _ values: [String: Any]) -> [String: Any] {
        guard let d = database(dbID) else { return [:] }
        var cols = d["columns"] as? [[String: Any]] ?? []
        var out: [String: Any] = [:], added = false
        for (k, v) in values {
            if let c = cols.first(where: { ($0["id"] as? String) == k || ($0["name"] as? String)?.caseInsensitiveCompare(k) == .orderedSame }) {
                out[c["id"] as! String] = v
            } else {
                let c = Self.columns([["name": k]])[0]; cols.append(c); added = true
                out[c["id"] as! String] = v
            }
        }
        if added { try? db.run("UPDATE dbs SET columns = ? WHERE id = ?", [Self.text(cols), dbID]) }
        return out
    }

    func addRow(_ dbID: String, values: [String: Any], by: String?) -> [String: Any]? {
        guard database(dbID) != nil else { return nil }
        let id = TaskItem.newID(), now = Date().timeIntervalSince1970
        let position = ((try? db.query("SELECT MAX(position) AS p FROM db_rows WHERE db_id = ?", [dbID]))?.first?["p"] as? Double ?? 0) + 1
        try? db.run("INSERT INTO db_rows (id, db_id, vals, position, created, modified, modified_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    [id, dbID, Self.text(keyed(dbID, values)), position, now, now, by])
        try? db.run("UPDATE dbs SET modified = ?, modified_by = ? WHERE id = ?", [now, by, dbID])
        notifyStoreChange()
        return ((try? db.query("SELECT * FROM db_rows WHERE id = ?", [id]))?.first).map(Self.row)
    }

    /// A row by id, or by the value in the first column (case-insensitive), so agents can say "Flight".
    func rowID(_ dbID: String, _ ref: String) -> String? {
        if (try? db.query("SELECT id FROM db_rows WHERE id = ? AND db_id = ?", [ref, dbID]))?.first != nil { return ref }
        guard let d = database(dbID), let first = (d["columns"] as? [[String: Any]])?.first?["id"] as? String else { return nil }
        return (d["rows"] as? [[String: Any]] ?? []).first { r in
            let v = (r["values"] as? [String: Any])?[first]
            return (v as? String ?? v.map { "\($0)" } ?? "").caseInsensitiveCompare(ref) == .orderedSame
        }?["id"] as? String
    }

    func updateRow(_ dbID: String, _ rowID: String, values: [String: Any], by: String?) -> [String: Any]? {
        guard let r = (try? db.query("SELECT * FROM db_rows WHERE id = ? AND db_id = ?", [rowID, dbID]))?.first else { return nil }
        var vals = (Self.json(r["vals"]) as? [String: Any]) ?? [:]
        for (k, v) in keyed(dbID, values) { if v is NSNull { vals.removeValue(forKey: k) } else { vals[k] = v } }
        let now = Date().timeIntervalSince1970
        try? db.run("UPDATE db_rows SET vals = ?, modified = ?, modified_by = ? WHERE id = ?", [Self.text(vals), now, by, rowID])
        try? db.run("UPDATE dbs SET modified = ?, modified_by = ? WHERE id = ?", [now, by, dbID])
        notifyStoreChange()
        return ((try? db.query("SELECT * FROM db_rows WHERE id = ?", [rowID]))?.first).map(Self.row)
    }

    func moveRow(_ rowID: String, position: Double) {
        try? db.run("UPDATE db_rows SET position = ? WHERE id = ?", [position, rowID])
        notifyStoreChange()
    }

    func deleteRow(_ dbID: String, _ rowID: String) {
        try? db.run("DELETE FROM db_rows WHERE id = ? AND db_id = ?", [rowID, dbID])
        try? db.run("DELETE FROM pages WHERE id = ?", ["row:" + rowID])
        notifyStoreChange()
    }
}
