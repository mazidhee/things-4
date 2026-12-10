import AppKit

/// The AI agents a to-do can be handed to. Each has a glyph and colour so you can tell
/// at a glance who is working on what.
enum Agents {
    struct Style {
        let name: String
        let symbol: String
        let color: NSColor
    }

    /// The agents offered in menus, in this order. Any other name an agent uses is kept as is.
    static let builtin: [Style] = [
        Style(name: "Dee", symbol: "leaf.fill", color: NSColor(srgbRed: 0.24, green: 0.62, blue: 0.40, alpha: 1)),
        Style(name: "Claude Code", symbol: "asterisk", color: NSColor(srgbRed: 0.80, green: 0.45, blue: 0.31, alpha: 1)),
        Style(name: "Codex", symbol: "terminal.fill", color: NSColor(srgbRed: 0.42, green: 0.45, blue: 0.50, alpha: 1)),
        Style(name: "Copilot", symbol: "airplane", color: NSColor(srgbRed: 0.53, green: 0.38, blue: 0.85, alpha: 1)),
        Style(name: "Gemini", symbol: "sparkle", color: NSColor(srgbRed: 0.26, green: 0.52, blue: 0.93, alpha: 1)),
        // Agents you talk to: Dee (personal) plus one per part of your life.
        Style(name: "Work", symbol: "briefcase.fill", color: NSColor(srgbRed: 0.20, green: 0.49, blue: 0.66, alpha: 1)),
        Style(name: "School", symbol: "graduationcap.fill", color: NSColor(srgbRed: 0.80, green: 0.57, blue: 0.18, alpha: 1)),
        Style(name: "Career", symbol: "person.crop.square.fill", color: NSColor(srgbRed: 0.56, green: 0.40, blue: 0.69, alpha: 1))
    ]

    /// Names MCP clients and agents call themselves, mapped to the agent they are.
    private static let aliases: [String: String] = [
        "dee": "Dee", "plain": "Dee", "personal": "Dee", "work": "Work", "school": "School", "career": "Career",
        "claude": "Claude Code", "claude code": "Claude Code", "claude-code": "Claude Code", "claudecode": "Claude Code",
        "claude-ai": "Claude Code",
        "codex": "Codex", "codex-mcp-client": "Codex", "openai codex": "Codex", "codex cli": "Codex",
        "copilot": "Copilot", "github copilot": "Copilot", "github-copilot": "Copilot", "copilot cli": "Copilot",
        "copilot-cli": "Copilot", "visual studio code": "Copilot", "vscode": "Copilot",
        "gemini": "Gemini", "gemini-cli": "Gemini", "gemini cli": "Gemini", "antigravity": "Gemini",
        "google antigravity": "Gemini"
    ]

    /// "claude-code" → "Claude Code"; an unknown name keeps its own spelling.
    static func canonical(_ raw: String?) -> String? {
        guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
        let key = trimmed.lowercased()
        if let known = aliases[key] { return known }
        if let match = builtin.first(where: { $0.name.lowercased() == key }) { return match.name }
        if key.hasPrefix("claude") { return "Claude Code" }
        if key.hasPrefix("gemini") { return "Gemini" }
        if key.contains("copilot") { return "Copilot" }
        if key.hasPrefix("codex") { return "Codex" }
        return String(trimmed.prefix(40))
    }

    static func style(_ name: String) -> Style {
        builtin.first { $0.name == name } ?? Style(name: name, symbol: "cpu", color: Theme.secondary)
    }

    static func image(_ name: String, size: CGFloat = 12) -> NSImage? {
        let style = style(name)
        return NSImage.symbol(style.symbol, size: size, weight: .semibold, color: style.color)
    }

    /// Built-in agents plus any other name already used on a to-do.
    static var all: [String] {
        var names = builtin.map(\.name)
        for task in TaskStore.shared.tasks {
            if let agent = task.agent, !names.contains(agent) { names.append(agent) }
        }
        return names
    }
}

/// A note on a to-do from you or an agent. Questions stay open until you reply.
struct TaskComment: Equatable {
    enum Kind: String {
        case comment, question, update

        static func named(_ raw: String?) -> Kind? {
            switch raw?.lowercased() {
            case nil, "", "comment", "note": return .comment
            case "question", "ask": return .question
            case "update", "progress", "summary", "done": return .update
            default: return nil
            }
        }
    }

    let id: String
    let taskID: String
    /// nil is you; otherwise the agent's name.
    let author: String?
    var body: String
    let kind: Kind
    let created: Date
    var resolved: Bool

    var isFromYou: Bool { author == nil }
    var authorName: String { author ?? "You" }
    var isOpenQuestion: Bool { kind == .question && !resolved }
}
