import CryptoKit
import Foundation

/// Workspace pieces adapted from AFFiNE (github.com/toeverything/AFFiNE, MIT):
/// - page properties (AFFiNE's doc properties: tags, journal date, custom properties),
/// - the journal (one page per day, as AFFiNE's JournalService: a page is a journal when its
///   `journal` property holds a YYYY-MM-DD date, and its created date is that day),
/// - files in pages, content-addressed by SHA-256 like AFFiNE's blob storage.
extension TaskStore {
    // MARK: - Page properties

    func docProps(_ d: Doc) -> [String: Any] {
        d.props.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] } ?? [:]
    }

    /// Merges `patch` into the page's properties: null removes a key. Tags are kept as a list of
    /// distinct, trimmed names.
    static func mergeProps(_ current: [String: Any], _ patch: [String: Any]) -> String? {
        var props = current
        for (k, v) in patch {
            if v is NSNull { props.removeValue(forKey: k); continue }
            if k == "tags" {
                let raw = (v as? [Any])?.compactMap { $0 as? String } ?? ((v as? String).map { $0.split(separator: ",").map(String.init) } ?? [])
                var seen = Set<String>(), tags: [String] = []
                for t in raw.map({ $0.trimmingCharacters(in: .whitespaces) }) where !t.isEmpty && seen.insert(t.lowercased()).inserted { tags.append(t) }
                if tags.isEmpty { props.removeValue(forKey: k) } else { props[k] = tags }
                continue
            }
            if k == "custom", let custom = v as? [String: Any] {
                var cur = props["custom"] as? [String: Any] ?? [:]
                for (ck, cv) in custom { if cv is NSNull || (cv as? String) == "" { cur.removeValue(forKey: ck) } else { cur[ck] = cv } }
                if cur.isEmpty { props.removeValue(forKey: "custom") } else { props["custom"] = cur }
                continue
            }
            props[k] = v
        }
        guard !props.isEmpty, let data = try? JSONSerialization.data(withJSONObject: props, options: [.sortedKeys]) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// Pages with a tag (any case), for the tag's page.
    func docs(tagged tag: String) -> [Doc] {
        docs().filter { d in (docProps(d)["tags"] as? [String] ?? []).contains { $0.caseInsensitiveCompare(tag) == .orderedSame } }
    }

    // MARK: - Journal

    static let journalDay: DateFormatter = {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"; return f
    }()
    static let journalTitle: DateFormatter = {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_GB"); f.dateFormat = "EEEE d MMMM yyyy"; return f
    }()

    /// The journal page for a day (yyyy-MM-dd), if there is one.
    func journalDoc(_ date: String) -> Doc? {
        guard let id = (try? db.query("SELECT id FROM docs WHERE trashed = 0 AND json_extract(props, '$.journal') = ? ORDER BY created LIMIT 1", [date]))?.first?["id"] as? String else { return nil }
        return doc(id)
    }

    /// Every day that has a journal page.
    func journalDates() -> [String] {
        ((try? db.query("SELECT DISTINCT json_extract(props, '$.journal') AS d FROM docs WHERE trashed = 0 AND props IS NOT NULL AND json_extract(props, '$.journal') IS NOT NULL ORDER BY d")) ?? []).compactMap { $0["d"] as? String }
    }

    /// The day's journal page, made when it isn't there yet (AFFiNE's ensureJournalByDate). A new
    /// one starts from the journal template page, when one is set.
    func ensureJournal(_ date: String, by: String? = nil) -> Doc? {
        guard let day = Self.journalDay.date(from: date) else { return nil }
        if let d = journalDoc(date) { return d }
        var d = createDoc(title: Self.journalTitle.string(from: day), parentID: nil, section: "journal", by: by)
        d.props = Self.mergeProps([:], ["journal": date])
        // Its created date is the day it's for, so "Created this day" lists it there.
        d.created = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: day) ?? day
        if let tid = workspaceMeta["journalTemplate"] as? String, let t = doc(tid), !t.trashed {
            d.blocks = t.blocks; d.markdown = t.markdown
        }
        saveDoc(d)
        notifyStoreChange()
        return doc(d.id)
    }

    // MARK: - Files

    static func fileURL(_ id: String, name: String) -> String {
        "things-file://f/\(id)/" + (name.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/?#"))) ?? "file")
    }

    func addFile(name: String, type: String, data: Data) -> [String: Any] {
        let id = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        try? db.run("INSERT OR IGNORE INTO files (id, name, type, size, data, created) VALUES (?, ?, ?, ?, ?, ?)",
                    [id, name, type, data.count, data, Date().timeIntervalSince1970])
        return ["id": id, "name": name, "type": type, "size": data.count, "url": Self.fileURL(id, name: name)]
    }

    func file(_ id: String) -> (name: String, type: String, data: Data)? {
        guard let r = (try? db.query("SELECT name, type, data FROM files WHERE id = ?", [id]))?.first, let data = r["data"] as? Data else { return nil }
        return (r["name"] as? String ?? "", r["type"] as? String ?? "application/octet-stream", data)
    }
}
