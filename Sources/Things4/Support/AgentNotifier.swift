import AppKit
import UserNotifications

/// Desktop notifications for agents' new messages, posted by the chat (POST /ui/notify):
/// {title, body, page, id}. Deduped by id; the agent's face is attached; a click opens the page.
enum AgentNotifier {
    private static var seen = Set<String>()
    private static let faces = ["Dee": "plain", "Plain": "plain", "Work": "work", "School": "school", "Career": "career"]
    private static let fallbackFaces = ["Work": "codex", "School": "gemini", "Career": "copilot"]

    static func post(title: String, body: String, page: String?, id: String?) -> (Int, [String: Any]) {
        let key = id ?? "\(title)|\(body)"
        guard !seen.contains(key) else { return (200, ["ok": true, "duplicate": true]) }
        seen.insert(key)
        let content = UNMutableNotificationContent()
        content.title = String(title.prefix(80))
        content.body = String(body.prefix(160))
        content.sound = .default
        if let page { content.userInfo = ["page": page] }
        if Bundle.main.bundleIdentifier != nil, let attachment = faceAttachment(for: title) { content.attachments = [attachment] }
        let request = UNNotificationRequest(identifier: "agent-" + key, content: content, trigger: nil)
        // Only a bundled app has a notification center (tests run the bare binary).
        if Bundle.main.bundleIdentifier != nil { UNUserNotificationCenter.current().add(request) }
        return (200, ["ok": true])
    }

    /// The agent named at the start of the title ("Work is asking" → Work).
    private static func faceAttachment(for title: String) -> UNNotificationAttachment? {
        guard let agent = Array(faces.keys).first(where: { title.hasPrefix($0) }) else { return nil }
        return faceAttachment(forAgent: agent)
    }

    /// A copy of the agent's face for a notification (Dee, Work, School, Career).
    static func faceAttachment(forAgent agent: String) -> UNNotificationAttachment? {
        guard Bundle.main.bundleIdentifier != nil, let dir = Bundle.main.resourceURL?.appendingPathComponent("web/faces") else { return nil }
        let candidates = [faces[agent], fallbackFaces[agent]].compactMap { $0 }.map { dir.appendingPathComponent($0 + ".png") }
        guard let source = candidates.first(where: { FileManager.default.fileExists(atPath: $0.path) }) else { return nil }
        // The system takes the file, so hand it a copy.
        let copy = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".png")
        guard (try? FileManager.default.copyItem(at: source, to: copy)) != nil else { return nil }
        return try? UNNotificationAttachment(identifier: "face", url: copy)
    }
}
