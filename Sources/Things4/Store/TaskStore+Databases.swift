import Foundation

/// Databases on pages: a table with your own columns (text, status, select, date, number, checkbox,
/// url, person, relation, rollup, formula) that you and your agents fill in. Each row remembers who
/// changed it last and when; every write goes in a change log (db_changes) that can be undone.
/// Deletes are soft (a `deleted` time) so they can be undone too; they are purged after 30 days.
extension TaskStore {
    static let columnTypes: Set<String> = ["text", "status", "select", "date", "number", "checkbox", "url", "person", "relation", "rollup", "formula"]
    static let computedTypes: Set<String> = ["rollup", "formula"]
    static let defaultStatus: [[String: Any]] = [["name": "Not started", "color": "gray"], ["name": "In progress", "color": "blue"],
                                                 ["name": "Waiting", "color": "yellow"], ["name": "Done", "color": "green"]]

    static func json(_ raw: Any?) -> Any? {
        guard let s = raw as? String else { return nil }
        return try? JSONSerialization.jsonObject(with: Data(s.utf8))
    }
    static func text(_ value: Any) -> String {
        String(data: (try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])) ?? Data("null".utf8), encoding: .utf8) ?? "null"
    }

    func purgeDeletedDatabaseItems() {
        let cutoff = Date().timeIntervalSince1970 - 30 * 86400
        try? db.run("DELETE FROM pages WHERE id IN (SELECT 'row:' || id FROM db_rows WHERE deleted < ? OR db_id IN (SELECT id FROM dbs WHERE deleted < ?))", [cutoff, cutoff])
        try? db.run("DELETE FROM db_rows WHERE deleted < ? OR db_id IN (SELECT id FROM dbs WHERE deleted < ?)", [cutoff, cutoff])
        try? db.run("DELETE FROM db_changes WHERE db_id IN (SELECT id FROM dbs WHERE deleted < ?) OR at < ?", [cutoff, Date().timeIntervalSince1970 - 180 * 86400])
        try? db.run("DELETE FROM dbs WHERE deleted < ?", [cutoff])
    }

    func databases(pageID: String? = nil) -> [[String: Any]] {
        let rows = pageID.map { (try? db.query("SELECT * FROM dbs WHERE page_id = ? AND deleted IS NULL ORDER BY position, created", [$0])) ?? [] }
            ?? ((try? db.query("SELECT * FROM dbs WHERE deleted IS NULL ORDER BY modified DESC")) ?? [])
        return rows.map { r in
            var out = Self.database(r)
            out["rows"] = (try? db.query("SELECT COUNT(*) AS n FROM db_rows WHERE db_id = ? AND deleted IS NULL", [r["id"] as? String ?? ""]))?.first?["n"] ?? 0
            return out
        }
    }

    private func liveRows(_ dbID: String) -> [[String: Any]] {
        ((try? db.query("SELECT * FROM db_rows WHERE db_id = ? AND deleted IS NULL ORDER BY position, created", [dbID])) ?? []).map(Self.row)
    }

    func database(_ id: String) -> [String: Any]? {
        guard let r = (try? db.query("SELECT * FROM dbs WHERE id = ? AND deleted IS NULL", [id]))?.first else { return nil }
        var out = Self.database(r)
        var bodies: [String: Any] = [:]
        for p in (try? db.query("SELECT substr(p.id, 5) AS rid, p.body FROM pages p JOIN db_rows r ON r.id = substr(p.id, 5) WHERE p.id LIKE 'row:%' AND r.db_id = ? AND p.body NOT IN ('', '{}')", [id])) ?? [] {
            if let rid = p["rid"] as? String { bodies[rid] = p["body"] ?? "" }
        }
        var rows = liveRows(id).map { r -> [String: Any] in
            var row = r
            if let body = bodies[r["id"] as? String ?? ""] {
                row["has-page"] = true
                // What a gallery card shows of the row's page: its first lines and first image.
                if let preview = Self.pagePreview(Self.json(body) as? [String: Any] ?? [:]) { row["preview"] = preview }
            }
            return row
        }
        // Relations, rollups and formulas worked out here too, so agents read what the owner sees.
        let cols = out["columns"] as? [[String: Any]] ?? []
        if cols.contains(where: { ["relation", "rollup", "formula"].contains($0["type"] as? String ?? "") }) {
            var related: [String: (cols: [[String: Any]], rows: [[String: Any]])] = [:]
            for c in cols where c["type"] as? String == "relation" {
                guard let target = c["db"] as? String, related[target] == nil else { continue }
                let tcols = target == id ? cols : (Self.json((try? db.query("SELECT columns FROM dbs WHERE id = ?", [target]))?.first?["columns"]) as? [[String: Any]] ?? [])
                related[target] = (tcols, target == id ? rows : liveRows(target))
            }
            rows = rows.map { row in
                var row = row
                let computed = DBFormula.computed(cols: cols, values: row["values"] as? [String: Any] ?? [:], related: related)
                if !computed.isEmpty { row["computed"] = computed }
                return row
            }
        }
        out["rows"] = rows
        return out
    }

    /// A row opens as a page, as in Notion: its body (editor blocks plus Markdown for agents) lives in
    /// pages under "row:<id>".
    func rowPage(_ rowID: String) -> [String: Any] {
        guard let r = (try? db.query("SELECT body, modified FROM pages WHERE id = ?", ["row:" + rowID]))?.first,
              let body = Self.json(r["body"]) as? [String: Any] else { return ["markdown": "", "blocks": NSNull()] }
        return ["markdown": body["markdown"] ?? "", "blocks": body["blocks"] ?? NSNull(), "page-modified": r["modified"] ?? 0]
    }

    func setRowPage(_ dbID: String, _ rowID: String, blocks: Any?, markdown: String, by: String?, log: Bool = true) {
        let now = Date().timeIntervalSince1970
        let before = rowPage(rowID)
        let body: [String: Any] = ["markdown": markdown, "blocks": blocks ?? NSNull()]
        try? db.run("INSERT INTO pages (id, body, modified) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET body=excluded.body, modified=excluded.modified",
                    ["row:" + rowID, Self.text(body), now])
        try? db.run("UPDATE db_rows SET modified = ?, modified_by = ? WHERE id = ?", [now, by, rowID])
        try? db.run("UPDATE dbs SET modified = ?, modified_by = ? WHERE id = ?", [now, by, dbID])
        if log, (before["markdown"] as? String ?? "") != markdown {
            logChange(dbID, rowID, by, "page", before: ["markdown": before["markdown"] ?? "", "blocks": before["blocks"] ?? NSNull()], after: ["markdown": markdown], coalesce: true)
        }
        // Typing in the editor doesn't reload the workspace (the editor keeps its own state); agents' edits do.
        if blocks == nil { notifyStoreChange() }
    }

    func row(_ dbID: String, _ rowID: String) -> [String: Any]? {
        guard let r = (try? db.query("SELECT * FROM db_rows WHERE id = ? AND db_id = ? AND deleted IS NULL", [rowID, dbID]))?.first else { return nil }
        var out = Self.row(r).merging(rowPage(rowID)) { a, _ in a }
        if let full = database(dbID), let c = (full["rows"] as? [[String: Any]])?.first(where: { ($0["id"] as? String) == rowID })?["computed"] { out["computed"] = c }
        return out
    }

    /// By id, or by title (case-insensitive), optionally only on one page.
    func databaseID(_ ref: String, pageID: String? = nil) -> String? {
        if (try? db.query("SELECT id FROM dbs WHERE id = ? AND deleted IS NULL", [ref]))?.first != nil { return ref }
        return databases(pageID: pageID).first { ($0["title"] as? String ?? "").caseInsensitiveCompare(ref) == .orderedSame }?["id"] as? String
    }

    private static func database(_ r: [String: Any]) -> [String: Any] {
        var out: [String: Any] = ["id": r["id"] ?? "", "page-id": r["page_id"] ?? "", "title": r["title"] ?? "",
                                  "columns": json(r["columns"]) ?? [], "created": r["created"] ?? 0, "modified": r["modified"] ?? 0,
                                  "views": json(r["views"]) ?? [], "templates": json(r["templates"]) ?? []]
        if let by = r["modified_by"] { out["modified-by"] = by }
        return out
    }

    private static func row(_ r: [String: Any]) -> [String: Any] {
        var out: [String: Any] = ["id": r["id"] ?? "", "values": json(r["vals"]) ?? [:], "position": r["position"] ?? 0,
                                  "created": r["created"] ?? 0, "modified": r["modified"] ?? 0]
        if let by = r["modified_by"] { out["modified-by"] = by }
        return out
    }

    /// Columns from loose input: {name, type?, options?:[String|{name,color}], width?, db? (relation),
    /// relation/target/fn (rollup), expr (formula)}; ids kept when given.
    static func columns(_ raw: [[String: Any]], keeping old: [[String: Any]] = []) -> [[String: Any]] {
        raw.compactMap { c -> [String: Any]? in
            let name = (c["name"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            guard !name.isEmpty else { return nil }
            let type = (c["type"] as? String).map { $0.lowercased() }.flatMap { columnTypes.contains($0) ? $0 : nil } ?? "text"
            let existing = old.first { ($0["id"] as? String) == (c["id"] as? String) } ?? old.first { c["id"] == nil && ($0["name"] as? String)?.caseInsensitiveCompare(name) == .orderedSame }
            var out: [String: Any] = ["id": c["id"] as? String ?? existing?["id"] as? String ?? "c" + TaskItem.newID().prefix(8), "name": name, "type": type]
            if type == "status" || type == "select" {
                let palette = ["gray", "blue", "yellow", "green", "orange", "red", "purple", "pink", "brown"]
                var opts: [[String: Any]] = (c["options"] as? [Any] ?? []).enumerated().compactMap { i, o in
                    if let s = o as? String { return ["name": s, "color": palette[i % palette.count]] }
                    if let d = o as? [String: Any], let n = d["name"] as? String { return ["name": n, "color": d["color"] as? String ?? palette[i % palette.count]] }
                    return nil
                }
                if opts.isEmpty, c["options"] == nil { opts = (existing?["options"] as? [[String: Any]]) ?? (type == "status" ? defaultStatus : []) }
                out["options"] = opts
            }
            if let w = c["width"] as? Double { out["width"] = w }
            for k in ["db", "relation", "target", "fn", "expr", "back"] { if let v = (c[k] ?? existing?[k]) as? String { out[k] = v } }
            // Two-way relations: "two-way": true/false asks for (or drops) the partner column; linkRelations acts on it.
            if type == "relation", let two = (c["two-way"] ?? c["twoWay"]) as? Bool { out["two-way"] = two }
            if type != "relation" { out.removeValue(forKey: "back") }
            return out
        }
    }

    /// Agents name things: a relation's database by title, a rollup's relation and target columns by name.
    func resolveColumnRefs(_ raw: [[String: Any]], own: String) -> [[String: Any]] {
        let cols = raw.map { c -> [String: Any] in
            var c = c
            if c["type"] as? String == "relation", let ref = c["db"] as? String { c["db"] = ref.isEmpty ? own : databaseID(ref) ?? ref }
            return c
        }
        return cols.map { c in
            var c = c
            if c["type"] as? String == "rollup" {
                if let ref = c["relation"] as? String, let rel = cols.first(where: { ($0["id"] as? String) == ref || ($0["name"] as? String)?.caseInsensitiveCompare(ref) == .orderedSame }) {
                    c["relation"] = rel["id"]
                    if let t = c["target"] as? String, let target = rel["db"] as? String,
                       let tcols = Self.json((try? db.query("SELECT columns FROM dbs WHERE id = ?", [target == "" ? own : target]))?.first?["columns"]) as? [[String: Any]] ?? (target == own ? cols : nil),
                       let hit = tcols.first(where: { ($0["id"] as? String) == t || ($0["name"] as? String)?.caseInsensitiveCompare(t) == .orderedSame }) {
                        c["target"] = hit["id"]
                    }
                }
            }
            return c
        }
    }

    func addDatabase(pageID: String, title: String, columns raw: [[String: Any]], by: String?) -> [String: Any] {
        let id = TaskItem.newID(), now = Date().timeIntervalSince1970
        var cols = Self.columns(raw)
        if cols.isEmpty { cols = Self.columns([["name": "Name"], ["name": "Status", "type": "status"], ["name": "Due", "type": "date"], ["name": "Notes"]]) }
        cols = resolveColumnRefs(cols, own: id)
        let position = ((try? db.query("SELECT MAX(position) AS p FROM dbs WHERE page_id = ?", [pageID]))?.first?["p"] as? Double ?? 0) + 1
        try? db.run("INSERT INTO dbs (id, page_id, title, columns, position, created, modified, modified_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    [id, pageID, title, Self.text(cols), position, now, now, by])
        if cols.contains(where: { $0["two-way"] != nil }) {
            cols = linkRelations(cols, old: [], own: id, title: title)
            try? db.run("UPDATE dbs SET columns = ? WHERE id = ?", [Self.text(cols), id])
        }
        notifyStoreChange()
        return database(id) ?? [:]
    }

    func updateDatabase(_ id: String, title: String?, columns raw: [[String: Any]]?, addColumns: [[String: Any]]?, pageID: String?,
                        views: [Any]? = nil, templates: [Any]? = nil, by: String?) -> [String: Any]? {
        guard let current = database(id) else { return nil }
        let old = current["columns"] as? [[String: Any]] ?? []
        var cols = raw.map { Self.columns($0, keeping: old) } ?? old
        if let add = addColumns { cols += Self.columns(add).filter { n in !cols.contains { ($0["name"] as? String)?.caseInsensitiveCompare(n["name"] as? String ?? "") == .orderedSame } } }
        cols = resolveColumnRefs(cols, own: id)
        let newTitle = title ?? current["title"] as? String ?? ""
        cols = linkRelations(cols, old: old, own: id, title: newTitle)
        try? db.run("UPDATE dbs SET title = ?, columns = ?, page_id = ?, modified = ?, modified_by = ? WHERE id = ?",
                    [newTitle, Self.text(cols), pageID ?? current["page-id"] as? String ?? "", Date().timeIntervalSince1970, by, id])
        if let views { try? db.run("UPDATE dbs SET views = ? WHERE id = ?", [Self.text(views), id]) }
        if let templates { try? db.run("UPDATE dbs SET templates = ? WHERE id = ?", [Self.text(Self.templates(templates)), id]) }
        if Self.text(old) != Self.text(cols) || newTitle != current["title"] as? String ?? "" {
            logChange(id, nil, by, "schema", before: ["title": current["title"] ?? "", "columns": old], after: ["title": newTitle, "columns": cols])
        }
        notifyStoreChange()
        return database(id)
    }

    /// Templates: [{id, name, values: {column: value}, markdown}].
    static func templates(_ raw: [Any]) -> [[String: Any]] {
        raw.compactMap { t -> [String: Any]? in
            guard let t = t as? [String: Any] else { return nil }
            return ["id": t["id"] as? String ?? "t" + TaskItem.newID().prefix(8), "name": (t["name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "Untitled template",
                    "values": t["values"] as? [String: Any] ?? [:], "markdown": t["markdown"] as? String ?? ""]
        }
    }

    func template(_ dbID: String, _ ref: String) -> [String: Any]? {
        let list = database(dbID)?["templates"] as? [[String: Any]] ?? []
        return list.first { ($0["id"] as? String) == ref } ?? list.first { ($0["name"] as? String)?.caseInsensitiveCompare(ref) == .orderedSame }
    }

    /// Soft delete; returns the change id that undoes it.
    @discardableResult
    func deleteDatabase(_ id: String, by: String? = nil) -> String? {
        let title = (try? db.query("SELECT title FROM dbs WHERE id = ?", [id]))?.first?["title"] ?? ""
        try? db.run("UPDATE dbs SET deleted = ? WHERE id = ?", [Date().timeIntervalSince1970, id])
        let change = logChange(id, nil, by, "delete", before: ["title": title], after: nil)
        notifyStoreChange()
        return change
    }

    /// Values keyed by column id or column name; unknown names add a text column. Relation values may be
    /// row ids or names in the related database (a list, or one string with commas); computed columns are skipped.
    private func keyed(_ dbID: String, _ values: [String: Any]) -> [String: Any] {
        guard let d = (try? db.query("SELECT columns FROM dbs WHERE id = ?", [dbID]))?.first else { return [:] }
        var cols = Self.json(d["columns"]) as? [[String: Any]] ?? []
        var out: [String: Any] = [:], added = false
        for (k, v) in values {
            if let c = cols.first(where: { ($0["id"] as? String) == k || ($0["name"] as? String)?.caseInsensitiveCompare(k) == .orderedSame }) {
                let type = c["type"] as? String ?? "text"
                if Self.computedTypes.contains(type) { continue }
                out[c["id"] as! String] = type == "relation" ? relationIDs(c["db"] as? String ?? "", v, own: dbID) : v
            } else {
                let c = Self.columns([["name": k]])[0]; cols.append(c); added = true
                out[c["id"] as! String] = v
            }
        }
        if added { try? db.run("UPDATE dbs SET columns = ? WHERE id = ?", [Self.text(cols), dbID]) }
        return out
    }

    private func relationIDs(_ target: String, _ v: Any, own: String) -> Any {
        if v is NSNull { return v }
        // One string may list several names with commas, and names may have commas in them too:
        // take the shortest run of pieces that names a row.
        var refs: [String] = (v as? [Any])?.compactMap { $0 as? String } ?? []
        if let s = v as? String {
            var run: [String] = []
            for piece in s.split(separator: ",", omittingEmptySubsequences: false).map(String.init) {
                run.append(piece)
                let name = run.joined(separator: ",").trimmingCharacters(in: .whitespaces)
                if rowID(target, name) != nil { refs.append(name); run = [] }
            }
        }
        var ids: [String] = []
        for ref in refs where !ref.isEmpty { if let id = rowID(target, ref), !ids.contains(id) { ids.append(id) } }
        return ids
    }

    func addRow(_ dbID: String, values: [String: Any], by: String?, template: String? = nil) -> [String: Any]? {
        guard (try? db.query("SELECT id FROM dbs WHERE id = ? AND deleted IS NULL", [dbID]))?.first != nil else { return nil }
        let id = TaskItem.newID(), now = Date().timeIntervalSince1970
        let tpl = template.flatMap { self.template(dbID, $0) }
        var vals = keyed(dbID, tpl?["values"] as? [String: Any] ?? [:])
        for (k, v) in keyed(dbID, values) { vals[k] = v }
        vals = vals.filter { !($0.value is NSNull) }
        let position = ((try? db.query("SELECT MAX(position) AS p FROM db_rows WHERE db_id = ?", [dbID]))?.first?["p"] as? Double ?? 0) + 1
        try? db.run("INSERT INTO db_rows (id, db_id, vals, position, created, modified, modified_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    [id, dbID, Self.text(vals), position, now, now, by])
        try? db.run("UPDATE dbs SET modified = ?, modified_by = ? WHERE id = ?", [now, by, dbID])
        logChange(dbID, id, by, "add", before: nil, after: vals)
        syncBackLinks(dbID, id, before: [:], after: vals)
        if let md = tpl?["markdown"] as? String, !md.isEmpty { setRowPage(dbID, id, blocks: nil, markdown: md, by: by, log: false) }
        notifyStoreChange()
        return ((try? db.query("SELECT * FROM db_rows WHERE id = ?", [id]))?.first).map(Self.row)
    }

    /// A row by id, or by the value in the first column (case-insensitive), so agents can say "Flight".
    func rowID(_ dbID: String, _ ref: String) -> String? {
        if (try? db.query("SELECT id FROM db_rows WHERE id = ? AND db_id = ? AND deleted IS NULL", [ref, dbID]))?.first != nil { return ref }
        guard let cols = Self.json((try? db.query("SELECT columns FROM dbs WHERE id = ?", [dbID]))?.first?["columns"]) as? [[String: Any]],
              let first = cols.first?["id"] as? String else { return nil }
        return liveRows(dbID).first { r in
            let v = (r["values"] as? [String: Any])?[first]
            return (v as? String ?? v.map { "\($0)" } ?? "").caseInsensitiveCompare(ref) == .orderedSame
        }?["id"] as? String
    }

    func updateRow(_ dbID: String, _ rowID: String, values: [String: Any], by: String?, log: Bool = true) -> [String: Any]? {
        guard let r = (try? db.query("SELECT * FROM db_rows WHERE id = ? AND db_id = ?", [rowID, dbID]))?.first else { return nil }
        var vals = (Self.json(r["vals"]) as? [String: Any]) ?? [:]
        var before: [String: Any] = [:], after: [String: Any] = [:]
        for (k, v) in keyed(dbID, values) {
            let old = vals[k]
            if Self.text(old ?? NSNull()) == Self.text(v) { continue }
            before[k] = old ?? NSNull(); after[k] = v
            if v is NSNull { vals.removeValue(forKey: k) } else { vals[k] = v }
        }
        let now = Date().timeIntervalSince1970
        guard !after.isEmpty else { return Self.row(r) }
        try? db.run("UPDATE db_rows SET vals = ?, modified = ?, modified_by = ? WHERE id = ?", [Self.text(vals), now, by, rowID])
        try? db.run("UPDATE dbs SET modified = ?, modified_by = ? WHERE id = ?", [now, by, dbID])
        if log { logChange(dbID, rowID, by, "update", before: before, after: after) }
        syncBackLinks(dbID, rowID, before: before, after: after)
        notifyStoreChange()
        return ((try? db.query("SELECT * FROM db_rows WHERE id = ?", [rowID]))?.first).map(Self.row)
    }

    func moveRow(_ rowID: String, position: Double) {
        try? db.run("UPDATE db_rows SET position = ? WHERE id = ?", [position, rowID])
        notifyStoreChange()
    }

    /// Soft delete; returns the change id that undoes it.
    @discardableResult
    func deleteRow(_ dbID: String, _ rowID: String, by: String? = nil) -> String? {
        guard let r = (try? db.query("SELECT * FROM db_rows WHERE id = ? AND db_id = ? AND deleted IS NULL", [rowID, dbID]))?.first else { return nil }
        let now = Date().timeIntervalSince1970
        try? db.run("UPDATE db_rows SET deleted = ? WHERE id = ?", [now, rowID])
        try? db.run("UPDATE dbs SET modified = ?, modified_by = ? WHERE id = ?", [now, by, dbID])
        let change = logChange(dbID, rowID, by, "delete", before: ["values": Self.json(r["vals"]) ?? [:], "position": r["position"] ?? 0], after: nil)
        syncBackLinks(dbID, rowID, before: Self.json(r["vals"]) as? [String: Any] ?? [:], after: [:])
        notifyStoreChange()
        return change
    }

    // MARK: - Two-way relations

    static func relIDs(_ v: Any?) -> [String] {
        if let list = v as? [Any] { return list.compactMap { $0 as? String } }
        if let s = v as? String, !s.isEmpty { return [s] }
        return []
    }

    private func columnsOf(_ dbID: String) -> [[String: Any]] {
        Self.json((try? db.query("SELECT columns FROM dbs WHERE id = ?", [dbID]))?.first?["columns"]) as? [[String: Any]] ?? []
    }

    /// Two-way relations, as in Notion: a relation column with `back` has a partner column in the
    /// database it links to, and linking row A to row B also links B back to A. "two-way": true on a
    /// relation column makes the partner (filled from the links already there); false removes it. A
    /// relation that's deleted, retyped or pointed at another database leaves its partner as a
    /// one-way relation, with its links kept.
    func linkRelations(_ input: [[String: Any]], old: [[String: Any]], own: String, title: String) -> [[String: Any]] {
        var cols = input
        let now = Date().timeIntervalSince1970
        /// Changes another database's columns (or ours, for a relation to the same database).
        func editColumns(_ target: String, _ change: (inout [[String: Any]]) -> Void) {
            if target == own { change(&cols); return }
            var tcols = columnsOf(target)
            change(&tcols)
            try? db.run("UPDATE dbs SET columns = ?, modified = ? WHERE id = ?", [Self.text(tcols), now, target])
        }
        // Gone, retyped or retargeted: the partner stays, one way.
        for o in old where o["type"] as? String == "relation" {
            guard let back = o["back"] as? String else { continue }
            let target = o["db"] as? String ?? own
            let still = cols.first { ($0["id"] as? String) == (o["id"] as? String) }
            if let still, still["type"] as? String == "relation", (still["db"] as? String ?? own) == target { continue }
            editColumns(target) { tc in
                if let i = tc.firstIndex(where: { ($0["id"] as? String) == back }) { tc[i].removeValue(forKey: "back") }
            }
            if let i = cols.firstIndex(where: { ($0["id"] as? String) == (o["id"] as? String) }) { cols[i].removeValue(forKey: "back") }
        }
        for i in cols.indices where cols[i]["type"] as? String == "relation" {
            let want = cols[i].removeValue(forKey: "two-way") as? Bool
            guard let colID = cols[i]["id"] as? String else { continue }
            let target = cols[i]["db"] as? String ?? own
            let back = cols[i]["back"] as? String
            if want == false, let back {
                cols[i].removeValue(forKey: "back")
                // The partner's values stay in its rows, unread, as with any deleted column.
                editColumns(target) { tc in tc.removeAll { ($0["id"] as? String) == back } }
                continue
            }
            guard want == true, back == nil else { continue }
            let partnerID = "c" + TaskItem.newID().prefix(8)
            let colName = cols[i]["name"] as? String ?? "Relation"
            editColumns(target) { tc in
                let taken = Set(tc.compactMap { ($0["name"] as? String)?.lowercased() })
                var name = target == own ? "\(colName) (back)" : (title.isEmpty ? "Related" : title)
                var n = 2
                while taken.contains(name.lowercased()) { name = (target == own ? "\(colName) (back)" : (title.isEmpty ? "Related" : title)) + " \(n)"; n += 1 }
                tc.append(["id": partnerID, "name": name, "type": "relation", "db": own, "back": colID])
            }
            cols[i]["back"] = partnerID
            // Fill the partner from the links already there.
            for r in liveRows(own) {
                for t in Self.relIDs((r["values"] as? [String: Any])?[colID]) { addBackLink(target, t, column: partnerID, link: r["id"] as? String ?? "", add: true) }
            }
        }
        return cols.map { var c = $0; c.removeValue(forKey: "two-way"); return c }
    }

    /// Adds or removes `link` in row `rowID`'s relation column `column` (no change log: it's the
    /// other half of a change that's already logged).
    private func addBackLink(_ dbID: String, _ rowID: String, column: String, link: String, add: Bool) {
        guard !link.isEmpty, let r = (try? db.query("SELECT vals FROM db_rows WHERE id = ? AND db_id = ? AND deleted IS NULL", [rowID, dbID]))?.first else { return }
        var vals = Self.json(r["vals"]) as? [String: Any] ?? [:]
        var ids = Self.relIDs(vals[column])
        if add { if ids.contains(link) { return }; ids.append(link) } else { guard ids.contains(link) else { return }; ids.removeAll { $0 == link } }
        if ids.isEmpty { vals.removeValue(forKey: column) } else { vals[column] = ids }
        let now = Date().timeIntervalSince1970
        try? db.run("UPDATE db_rows SET vals = ?, modified = ? WHERE id = ?", [Self.text(vals), now, rowID])
        try? db.run("UPDATE dbs SET modified = ? WHERE id = ?", [now, dbID])
    }

    /// After a row's relation values change, its partners follow: rows newly linked link back, rows unlinked unlink.
    func syncBackLinks(_ dbID: String, _ rowID: String, before: [String: Any], after: [String: Any]) {
        for c in columnsOf(dbID) where c["type"] as? String == "relation" {
            guard let id = c["id"] as? String, let back = c["back"] as? String, before[id] != nil || after[id] != nil else { continue }
            let target = c["db"] as? String ?? dbID
            let old = Set(Self.relIDs(before[id])), new = Set(Self.relIDs(after[id]))
            for t in new.subtracting(old) { addBackLink(target, t, column: back, link: rowID, add: true) }
            for t in old.subtracting(new) { addBackLink(target, t, column: back, link: rowID, add: false) }
        }
    }

    // MARK: - Gallery previews

    /// The first lines of text and the first image of a row's page (blocks first, then Markdown).
    static func pagePreview(_ body: [String: Any]) -> [String: Any]? {
        var image: String?
        var lines: [String] = []
        func inline(_ content: Any?) -> String {
            guard let items = content as? [[String: Any]] else { return "" }
            return items.map { c in
                if let t = c["text"] as? String { return t }
                if c["type"] as? String == "link" { return inline(c["content"]) }
                return ""
            }.joined()
        }
        func walk(_ blocks: [[String: Any]]) {
            for b in blocks {
                let type = b["type"] as? String ?? ""
                if type == "image", image == nil, let url = (b["props"] as? [String: Any])?["url"] as? String, !url.isEmpty { image = url }
                if lines.count < 4 {
                    let text = inline(b["content"]).trimmingCharacters(in: .whitespacesAndNewlines)
                    if !text.isEmpty { lines.append(type == "checkListItem" ? "☐ " + text : type == "bulletListItem" ? "• " + text : text) }
                }
                walk(b["children"] as? [[String: Any]] ?? [])
            }
        }
        if let blocks = body["blocks"] as? [[String: Any]], !blocks.isEmpty {
            walk(blocks)
        } else if let md = body["markdown"] as? String {
            for raw in md.components(separatedBy: "\n") {
                var line = raw.trimmingCharacters(in: .whitespaces)
                if image == nil, let open = line.range(of: "!["), let mid = line.range(of: "](", range: open.upperBound..<line.endIndex),
                   let close = line.range(of: ")", range: mid.upperBound..<line.endIndex) {
                    image = String(line[mid.upperBound..<close.lowerBound])
                    line.removeSubrange(open.lowerBound..<close.upperBound)
                }
                line = line.replacingOccurrences(of: "^(#{1,6}|>|[-*+]( \\[[ xX]\\])?|\\d+\\.)\\s+", with: "", options: .regularExpression)
                if !line.isEmpty, lines.count < 4 { lines.append(line) }
            }
        }
        let text = String(lines.joined(separator: "\n").prefix(280))
        if text.isEmpty && image == nil { return nil }
        var out: [String: Any] = ["text": text]
        // A pasted data: image can be megabytes; cards don't need one that big on every reload.
        if let image, !(image.hasPrefix("data:") && image.count > 400_000) { out["image"] = image }
        return out
    }

    // MARK: - Change log

    /// One entry per write. Typing in a row's page saves often: those coalesce into one entry per person
    /// for ten minutes (keeping the first "before").
    @discardableResult
    func logChange(_ dbID: String, _ rowID: String?, _ by: String?, _ kind: String, before: Any?, after: Any?, coalesce: Bool = false) -> String {
        let now = Date().timeIntervalSince1970, who = by ?? "You"
        if coalesce, let last = (try? db.query("SELECT id, row_id, who, kind, at FROM db_changes WHERE db_id = ? ORDER BY at DESC LIMIT 1", [dbID]))?.first,
           last["row_id"] as? String == rowID, last["who"] as? String == who, last["kind"] as? String == kind, now - (last["at"] as? Double ?? 0) < 600,
           let id = last["id"] as? String {
            try? db.run("UPDATE db_changes SET after = ?, at = ? WHERE id = ?", [after.map(Self.text), now, id])
            return id
        }
        let id = TaskItem.newID()
        try? db.run("INSERT INTO db_changes (id, db_id, row_id, who, at, kind, before, after) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    [id, dbID, rowID, who, now, kind, before.map(Self.text), after.map(Self.text)])
        return id
    }

    func databaseChanges(_ dbID: String, limit: Int = 200) -> [[String: Any]] {
        let rows = (try? db.query("SELECT * FROM db_changes WHERE db_id = ? ORDER BY at DESC LIMIT ?", [dbID, limit])) ?? []
        let cols = Self.json((try? db.query("SELECT columns FROM dbs WHERE id = ?", [dbID]))?.first?["columns"]) as? [[String: Any]] ?? []
        let first = cols.first?["id"] as? String ?? ""
        return rows.map { c in
            var out: [String: Any] = ["id": c["id"] ?? "", "db-id": dbID, "who": c["who"] ?? "You", "at": c["at"] ?? 0, "kind": c["kind"] ?? "",
                                      "before": Self.json(c["before"]) ?? NSNull(), "after": Self.json(c["after"]) ?? NSNull()]
            if let rid = c["row_id"] as? String {
                out["row-id"] = rid
                let r = (try? db.query("SELECT vals, deleted FROM db_rows WHERE id = ?", [rid]))?.first
                let vals = Self.json(r?["vals"]) as? [String: Any] ?? ((Self.json(c["before"]) as? [String: Any])?["values"] as? [String: Any]) ?? [:]
                out["row-title"] = vals[first].map { "\($0)" } ?? ""
                if r?["deleted"] != nil || r == nil { out["row-deleted"] = true }
            }
            return out
        }
    }

    /// Puts back what a change replaced. Returns the database id, or nil when there's nothing to undo.
    func undoChange(_ changeID: String, by: String?) -> String? {
        guard let c = (try? db.query("SELECT * FROM db_changes WHERE id = ?", [changeID]))?.first,
              let dbID = c["db_id"] as? String, let kind = c["kind"] as? String else { return nil }
        let rowID = c["row_id"] as? String
        let before = Self.json(c["before"]) as? [String: Any]
        switch (kind, rowID) {
        case ("delete", nil):
            try? db.run("UPDATE dbs SET deleted = NULL WHERE id = ?", [dbID])
            logChange(dbID, nil, by, "add", before: nil, after: ["title": before?["title"] ?? ""])
        case ("delete", let rid?):
            if (try? db.query("SELECT id FROM db_rows WHERE id = ?", [rid]))?.first != nil {
                try? db.run("UPDATE db_rows SET deleted = NULL WHERE id = ?", [rid])
            } else {
                let now = Date().timeIntervalSince1970
                try? db.run("INSERT INTO db_rows (id, db_id, vals, position, created, modified, modified_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
                            [rid, dbID, Self.text(before?["values"] ?? [:]), before?["position"] as? Double ?? 0, now, now, by])
            }
            logChange(dbID, rid, by, "add", before: nil, after: before?["values"] ?? [:])
            syncBackLinks(dbID, rid, before: [:], after: before?["values"] as? [String: Any] ?? [:])
        case ("add", let rid?):
            deleteRow(dbID, rid, by: by)
        case ("update", let rid?):
            guard let before else { return nil }
            try? db.run("UPDATE db_rows SET deleted = NULL WHERE id = ?", [rid])
            _ = updateRow(dbID, rid, values: before, by: by)
        case ("page", let rid?):
            let blocks = before?["blocks"].flatMap { $0 is NSNull ? nil : $0 }
            setRowPage(dbID, rid, blocks: blocks, markdown: before?["markdown"] as? String ?? "", by: by)
            notifyStoreChange()
        case ("schema", nil):
            guard let before else { return nil }
            _ = updateDatabase(dbID, title: before["title"] as? String, columns: before["columns"] as? [[String: Any]], addColumns: nil, pageID: nil, by: by)
        default:
            return nil
        }
        notifyStoreChange()
        return dbID
    }
}
