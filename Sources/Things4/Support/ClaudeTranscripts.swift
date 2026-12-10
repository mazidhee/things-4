import Foundation

/// Reads a Claude Code session's recent messages from its own transcript
/// (~/.claude/projects/<folder with every non-alphanumeric character as "-">/<session>.jsonl), so
/// Things 4 can show what a coding session said without opening the terminal. Read-only.
enum ClaudeTranscripts {
    static func slug(_ repo: String) -> String {
        String(repo.unicodeScalars.map { CharacterSet.alphanumerics.contains($0) && $0.isASCII ? Character($0) : "-" })
    }

    /// The newest transcript for a folder in the home folder, and its last `limit` text messages.
    static func recent(repo raw: String, limit: Int) -> [String: Any]? {
        let expanded = (raw as NSString).expandingTildeInPath
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        guard expanded.hasPrefix(home + "/") else { return nil }
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".claude/projects/\(slug(expanded))")
        guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) else { return nil }
        let newest = files.filter { $0.pathExtension == "jsonl" }.max {
            ((try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast)
                < ((try? $1.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast)
        }
        guard let file = newest, let handle = try? FileHandle(forReadingFrom: file) else { return nil }
        defer { try? handle.close() }
        // Only the end matters: the last ~1 MB holds the latest turns.
        let size = (try? handle.seekToEnd()) ?? 0
        try? handle.seek(toOffset: size > 1_000_000 ? size - 1_000_000 : 0)
        let data = (try? handle.readToEnd()) ?? Data()
        var messages: [[String: Any]] = []
        for line in String(decoding: data, as: UTF8.self).split(separator: "\n") {
            guard let row = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
                  let type = row["type"] as? String, type == "user" || type == "assistant",
                  let message = row["message"] as? [String: Any], let role = message["role"] as? String else { continue }
            var text = ""
            if let s = message["content"] as? String { text = s }
            else if let parts = message["content"] as? [[String: Any]] {
                text = parts.compactMap { $0["type"] as? String == "text" ? $0["text"] as? String : nil }.joined(separator: "\n")
            }
            text = text.trimmingCharacters(in: .whitespacesAndNewlines)
            // Skip tool results and Claude Code's own wrappers (<command-name>, <system-reminder>…).
            guard !text.isEmpty, !text.hasPrefix("<") else { continue }
            messages.append(["role": role, "text": String(text.prefix(4000)), "at": row["timestamp"] as? String ?? ""])
        }
        let modified = (try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? Date()
        return ["repo": expanded, "messages": Array(messages.suffix(limit)), "updated": ISO8601DateFormatter().string(from: modified)]
    }
}
