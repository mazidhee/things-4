import AppKit

enum AgentActions {
    /// What to paste into an agent's chat so it picks up the work you left it in Things.
    static func prompt(for agent: String) -> String {
        "Check Things for the work I've handed you (\(agent)). Use the Things 4 MCP tool my_tasks with agent \"\(agent)\", "
            + "read each task's notes, comments and its project's brief, then start on the highest priority one. "
            + "Comment on the task if you have a question, and finish_task with a summary when it's done."
    }

    static func copyPrompt(for agent: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(prompt(for: agent), forType: .string)
    }
}

/// An agent's name over its work in the Agents list: glyph, what it's doing, and a button
/// that copies the prompt to send it off.
final class AgentHeaderView: FlippedView {
    private let work: TaskStore.AgentWork
    private let nameLabel = NSTextField.label("", font: Fonts.semibold(15), color: Theme.text)
    private let detailLabel = NSTextField.label("", font: Fonts.regular(12), color: Theme.secondary)
    private let promptButton = FlatButton(title: "Copy Prompt", symbol: "doc.on.doc", color: Theme.secondary, fontSize: 12)
    private var copiedTimer: Timer?

    init(work: TaskStore.AgentWork) {
        self.work = work
        super.init(frame: .zero)
        nameLabel.stringValue = work.name
        var parts: [String] = []
        if !work.questions.isEmpty { parts.append("\(work.questions.count) waiting on your answer") }
        if !work.working.isEmpty { parts.append("\(work.working.count) in progress") }
        if !work.queue.isEmpty { parts.append("\(work.queue.count) up next") }
        if !work.done.isEmpty { parts.append("\(work.done.count) done this week") }
        detailLabel.stringValue = parts.isEmpty ? "Nothing handed over" : parts.joined(separator: ", ")
        detailLabel.lineBreakMode = .byTruncatingTail
        promptButton.target = self
        promptButton.action = #selector(copyPrompt)
        promptButton.toolTip = "Copies a message telling \(work.name) to pick up its tasks from Things"
        promptButton.isHidden = work.openCount == 0
        [nameLabel, detailLabel, promptButton].forEach(addSubview)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layout() {
        super.layout()
        var right = bounds.width
        if !promptButton.isHidden {
            let w = ceil(promptButton.intrinsicContentSize.width)
            right -= w
            promptButton.frame = NSRect(x: right, y: 14, width: w, height: 22)
            right -= 16
        }
        nameLabel.frame = NSRect(x: 40, y: 8, width: max(60, right - 44), height: 20)
        detailLabel.frame = NSRect(x: 40, y: 28, width: max(60, right - 44), height: 16)
    }

    override func draw(_ dirtyRect: NSRect) {
        let style = Agents.style(work.name)
        let circle = NSRect(x: 0, y: 11, width: 28, height: 28)
        style.color.withAlphaComponent(0.16).setFill()
        NSBezierPath(roundedRect: circle, xRadius: 8, yRadius: 8).fill()
        if let glyph = NSImage.symbol(style.symbol, size: 13, weight: .semibold, color: style.color) {
            let size = glyph.size
            glyph.draw(in: NSRect(x: circle.midX - size.width / 2, y: circle.midY - size.height / 2, width: size.width, height: size.height),
                       from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
        }
        Theme.separator.setFill()
        NSRect(x: 0, y: bounds.height - 1, width: bounds.width, height: 1).fill()
    }

    @objc private func copyPrompt() {
        AgentActions.copyPrompt(for: work.name)
        promptButton.title = "Copied"
        needsLayout = true
        copiedTimer?.invalidate()
        copiedTimer = Timer.scheduledTimer(withTimeInterval: 1.6, repeats: false) { [weak self] _ in
            self?.promptButton.title = "Copy Prompt"
            self?.needsLayout = true
        }
    }
}

/// A small caption over a group of rows ("Asked you", "Up next").
final class CaptionRowView: FlippedView {
    private let label = NSTextField.label("", font: Fonts.medium(12), color: Theme.secondary)

    init(_ text: String, color: NSColor = Theme.secondary) {
        super.init(frame: .zero)
        label.stringValue = text
        label.textColor = color
        addSubview(label)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layout() {
        super.layout()
        label.frame = NSRect(x: 40, y: 6, width: bounds.width - 40, height: 16)
    }
}

/// One comment in a to-do's card: who wrote it and when, then the text. An agent's open
/// question is tinted in its colour until you reply.
final class CommentView: FlippedView {
    let comment: TaskComment
    private let header = NSTextField.label("", font: Fonts.regular(11.5), color: Theme.secondary)
    private let body = NSTextField.wrappingLabel("", font: Fonts.regular(13), color: Theme.text)
    private static let bodyInset: CGFloat = 20
    private static let headerHeight: CGFloat = 18

    init(comment: TaskComment) {
        self.comment = comment
        super.init(frame: .zero)
        header.attributedStringValue = Self.headerText(comment)
        header.lineBreakMode = .byTruncatingTail
        body.attributedStringValue = Self.bodyText(comment)
        body.isSelectable = true
        [header, body].forEach(addSubview)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    private static func headerText(_ comment: TaskComment) -> NSAttributedString {
        let color = comment.isFromYou ? Theme.text : Agents.style(comment.authorName).color
        let out = NSMutableAttributedString(string: comment.authorName, attributes: [.font: Fonts.semibold(11.5), .foregroundColor: color])
        var rest = ""
        switch comment.kind {
        case .question: rest = comment.resolved ? "  asked" : "  asked you"
        case .update: rest = "  update"
        case .comment: break
        }
        rest += "  " + TaskEditorView.ago(comment.created)
        out.append(NSAttributedString(string: rest, attributes: [.font: Fonts.regular(11.5), .foregroundColor: Theme.tertiary]))
        return out
    }

    private static func bodyText(_ comment: TaskComment) -> NSAttributedString {
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 1.5
        return NSAttributedString(string: comment.body, attributes: [.font: Fonts.regular(13), .foregroundColor: Theme.text, .paragraphStyle: paragraph])
    }

    static func height(for comment: TaskComment, width: CGFloat) -> CGFloat {
        let text = bodyText(comment)
        let rect = text.boundingRect(with: NSSize(width: max(40, width - bodyInset - 4), height: 10_000),
                                     options: [.usesLineFragmentOrigin, .usesFontLeading])
        return headerHeight + ceil(rect.height) + 12
    }

    override func layout() {
        super.layout()
        let width = bounds.width
        header.frame = NSRect(x: Self.bodyInset, y: 2, width: width - Self.bodyInset, height: 16)
        body.frame = NSRect(x: Self.bodyInset - 2, y: Self.headerHeight + 1, width: width - Self.bodyInset, height: bounds.height - Self.headerHeight - 9)
    }

    override func draw(_ dirtyRect: NSRect) {
        let dot = NSRect(x: 2, y: 3, width: 14, height: 14)
        if comment.isFromYou {
            Theme.secondary.withAlphaComponent(0.22).setFill()
            NSBezierPath(ovalIn: dot).fill()
        } else {
            let style = Agents.style(comment.authorName)
            style.color.withAlphaComponent(0.16).setFill()
            NSBezierPath(roundedRect: dot, xRadius: 4, yRadius: 4).fill()
            if let glyph = NSImage.symbol(style.symbol, size: 8, weight: .bold, color: style.color) {
                let size = glyph.size
                glyph.draw(in: NSRect(x: dot.midX - size.width / 2, y: dot.midY - size.height / 2, width: size.width, height: size.height),
                           from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
            }
        }
        if comment.isOpenQuestion {
            Agents.style(comment.authorName).color.withAlphaComponent(0.55).setFill()
            NSRect(x: 8, y: 20, width: 2, height: bounds.height - 26).fill()
        }
    }
}
