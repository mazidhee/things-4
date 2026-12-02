import AppKit

// MARK: - Signals

/// What the reviews look for: to-dos that are really projects, work nobody has
/// touched in weeks, projects with nothing to do next, and waits gone quiet.
enum Review {
    private static var store: TaskStore { .shared }

    /// First words that make a title an action you can start on.
    static let verbs: Set<String> = [
        "add", "answer", "apply", "approve", "archive", "ask", "book", "build", "buy", "call", "cancel", "change", "check", "choose", "clean",
        "close", "collect", "compare", "confirm", "contact", "copy", "create", "debug", "decide", "delete", "deploy", "design", "document",
        "do", "download", "draft", "edit", "email", "export", "file", "finish", "fix", "follow", "get", "give", "go", "import", "install",
        "investigate", "invite", "join", "learn", "list", "look", "make", "map", "measure", "meet", "merge", "message", "migrate", "move",
        "order", "organise", "organize", "outline", "package", "pay", "pick", "ping", "plan", "post", "prepare", "present", "print",
        "publish", "pull", "push", "put", "read", "record", "refactor", "register", "reply", "remove", "rename", "renew", "repair", "report",
        "request", "research", "reserve", "respond", "review", "rewrite", "run", "schedule", "send", "set", "settle", "share", "ship", "sign",
        "sketch", "sort", "start", "submit", "summarise", "summarize", "sync", "talk", "tell", "test", "text", "think", "tidy", "track",
        "train", "transfer", "try", "turn", "update", "upgrade", "upload", "verify", "visit", "wash", "watch", "write"
    ]

    /// A to-do whose title names a topic or an activity rather than a next step:
    /// "Internal reporting for Feyikemi", "Integrating mixpanel into metabase".
    static func isVague(_ task: TaskItem) -> Bool {
        guard task.isTodo, task.isOpen, task.checklist.isEmpty, task.stage != .waiting else { return false }
        let words = task.title.lowercased().split { !$0.isLetter && $0 != "'" }.map(String.init)
        guard let first = words.first else { return false }
        if first.hasSuffix("ing") && first.count > 5 { return true }
        if !verbs.contains(first) && words.count >= 2 { return true }
        // "Draft the doc and send it to legal and book the room": several steps in one.
        let actions = words.dropFirst().filter { verbs.contains($0) }.count
        return task.title.lowercased().contains(" and ") && actions >= 2
    }

    /// Open, not parked, and untouched for this many days.
    static func isStale(_ task: TaskItem, days: Int = 14) -> Bool {
        guard task.isTodo, task.isOpen, task.bucket != .someday, task.stage != .backlog, task.stage != .waiting else { return false }
        if let start = task.startDate, start > Date() { return false }
        return (Calendar.current.dateComponents([.day], from: task.modifiedAt, to: Date()).day ?? 0) >= days
    }

    /// Open projects with nothing you can do next: no open to-do that isn't waiting or parked.
    static var stuckProjects: [TaskItem] {
        store.openProjects.filter { project in
            project.bucket != .someday && project.stage != .backlog && project.stage != .waiting &&
            !store.children(of: project.id).contains { $0.isTodo && $0.isOpen && ($0.stage == .todo || $0.stage == .progress) }
        }
    }

    // MARK: - Breaking down

    /// Steps that can be read straight from the title: "Draft the doc, send it to legal and book the room".
    static func stepsFromTitle(_ title: String) -> [String] {
        guard let regex = try? NSRegularExpression(pattern: #"\s*(?:,|;|\band then\b|\bthen\b|\band\b)\s*"#, options: .caseInsensitive) else { return [] }
        let marked = regex.stringByReplacingMatches(in: title, range: NSRange(title.startIndex..., in: title), withTemplate: "|")
        let parts = marked.components(separatedBy: "|").map { Scratchpad.clean($0) }.filter { !$0.isEmpty }
        // Only a real list of actions splits; "Bank and card statements" stays whole.
        guard parts.count >= 2, parts.filter({ verbs.contains($0.lowercased().split(separator: " ").first.map(String.init) ?? "") }).count >= 2 else { return [] }
        return parts
    }

    struct Breakdown {
        var title: String?
        var steps: [String]
    }

    @MainActor
    static func suggest(for task: TaskItem) async -> Breakdown {
        let fromTitle = stepsFromTitle(task.title)
        guard DayPlanner.aiUsable else { return Breakdown(title: nil, steps: fromTitle) }
        let project = task.projectID.flatMap { store.task($0)?.title }
        let system = """
        Break a vague to-do into the concrete next steps a busy person can act on. Return ONLY JSON, no prose:
        {"title":"a clearer verb-first title, or null if it's already clear","steps":["Verb-first step", "..."]}
        3 to 6 steps, in order, each small enough to do in one sitting. Use only what the to-do and its notes imply; don't invent tools or people.
        """
        var prompt = "To-do: \(task.title)"
        if let project { prompt += "\nProject: \(project)" }
        if !task.notes.isEmpty { prompt += "\nNotes:\n\(task.notes.prefix(1500))" }
        guard let reply = try? await AIClient.complete(system: system, messages: [AIMessage(role: "user", content: prompt)], maxTokens: 700),
              let object = AIJSON.object(from: reply) else { return Breakdown(title: nil, steps: fromTitle) }
        let steps = ((object["steps"] as? [Any]) ?? []).compactMap { $0 as? String }.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        let title = (object["title"] as? String).flatMap { $0.isEmpty || $0 == task.title ? nil : $0 }
        return Breakdown(title: title, steps: steps.isEmpty ? fromTitle : steps)
    }

    /// Adds the steps as a checklist, or turns the to-do into a project of its own
    /// (when it isn't in one already) whose first step lands where the to-do was.
    static func applyBreakdown(_ id: String, title: String?, steps: [String], asProject: Bool) {
        guard let task = store.task(id) else { return }
        let steps = steps.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        store.batch("Break Down") {
            if asProject, task.projectID == nil {
                let project = store.createProject(title: title ?? task.title, notes: task.notes, areaID: task.areaID)
                for (index, step) in steps.enumerated() {
                    let made = store.createTask(title: step, bucket: .anytime, projectID: project.id, areaID: task.areaID)
                    if index == 0 {
                        if let start = task.startDate { store.setBucket(made.id, bucket: .scheduled, date: start) }
                        if task.stage == .progress { store.setStage(made.id, .progress) }
                        if let person = task.person { store.setPerson(made.id, person) }
                    }
                }
                if let deadline = task.deadline { store.setDeadline(project.id, date: deadline) }
                store.moveToTrash(id)
            } else {
                if let title, !title.isEmpty { store.setTitle(id, title) }
                steps.forEach { store.addChecklistItem(id, title: $0) }
            }
        }
    }
}

// MARK: - Shared panel

/// A floating sheet with a heading, a scrolling body and buttons along the bottom.
class ReviewPanel: NSWindowController {
    let heading = NSTextField.label("", font: Fonts.semibold(16), color: Theme.text)
    let subtitle = NSTextField.wrappingLabel("", font: Fonts.regular(12.5), color: Theme.secondary)
    let scroll = NSScrollView()
    let body = FlippedView()
    let primary = NSButton(title: "", target: nil, action: nil)
    let secondary = NSButton(title: "Cancel", target: nil, action: nil)
    let pad: CGFloat = 26

    private final class Root: FlippedView {
        var onLayout: (() -> Void)?
        override func layout() { super.layout(); onLayout?() }
    }

    init(title: String, size: NSSize) {
        let panel = NSPanel(contentRect: NSRect(origin: .zero, size: size),
                            styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        panel.title = title
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.standardWindowButton(.miniaturizeButton)?.isHidden = true
        panel.standardWindowButton(.zoomButton)?.isHidden = true
        panel.isFloatingPanel = true
        panel.isReleasedWhenClosed = false
        panel.backgroundColor = Theme.cardElevated
        panel.hidesOnDeactivate = false
        panel.minSize = NSSize(width: 480, height: 360)
        super.init(window: panel)
        let root = Root(fill: Theme.cardElevated)
        panel.contentView = root
        heading.stringValue = title
        scroll.documentView = body
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        scroll.drawsBackground = false
        scroll.borderType = .noBorder
        primary.bezelStyle = .rounded
        primary.keyEquivalent = "\r"
        primary.keyEquivalentModifierMask = .command
        primary.target = self
        primary.action = #selector(primaryTapped)
        secondary.bezelStyle = .rounded
        secondary.keyEquivalent = "\u{1b}"
        secondary.target = self
        secondary.action = #selector(secondaryTapped)
        [heading, subtitle, scroll, primary, secondary].forEach(root.addSubview)
        root.onLayout = { [weak self] in self?.layoutPanel() }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func present() {
        guard let window else { return }
        if !window.isVisible { window.center() }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        layoutPanel()
    }

    var contentWidth: CGFloat { scroll.contentSize.width }

    func layoutPanel() {
        guard let root = window?.contentView else { return }
        let width = root.bounds.width, height = root.bounds.height
        heading.frame = NSRect(x: pad, y: 34, width: width - pad * 2, height: 22)
        let subtitleHeight = subtitle.stringValue.isEmpty ? 0 : ceil(subtitle.sizeThatFits(NSSize(width: width - pad * 2, height: 200)).height)
        subtitle.frame = NSRect(x: pad, y: 60, width: width - pad * 2, height: subtitleHeight)
        let top = 60 + subtitleHeight + 16
        scroll.frame = NSRect(x: pad, y: top, width: width - pad * 2, height: height - top - 62)
        let primaryWidth = max(120, ceil(primary.intrinsicContentSize.width) + 12)
        primary.frame = NSRect(x: width - pad - primaryWidth + 6, y: height - 46, width: primaryWidth, height: 30)
        let secondaryWidth = max(90, ceil(secondary.intrinsicContentSize.width) + 12)
        secondary.frame = NSRect(x: primary.frame.minX - secondaryWidth - 2, y: height - 46, width: secondaryWidth, height: 30)
        layoutBody()
    }

    /// Subclasses lay out `body` here and return its height.
    func layoutBody() {}

    @objc func primaryTapped() {}
    @objc func secondaryTapped() { window?.orderOut(nil) }

    func debugSnapshot(_ path: String) {
        guard let view = window?.contentView, let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return }
        view.cacheDisplay(in: view.bounds, to: rep)
        try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
    }

    /// A small grey section label inside the body.
    static func sectionLabel(_ text: String) -> NSTextField {
        NSTextField.label(text, font: Fonts.semibold(12.5), color: Theme.secondary)
    }
}

// MARK: - Break Down

/// Turns one vague to-do into steps: edit the suggestions, then add them as a checklist
/// or make the to-do a project of its own.
final class BreakDownController: ReviewPanel, NSTextFieldDelegate {
    static let shared = BreakDownController()

    private var taskID: String?
    private let titleField = NSTextField()
    private var stepFields: [NSTextField] = []
    private let addStepButton = FlatButton(title: "Add Step", symbol: "plus", color: Theme.secondary, fontSize: 12.5)
    private let asProject = NSButton(checkboxWithTitle: "Make it a project, with these as its to-dos", target: nil, action: nil)
    private let spinner = NSProgressIndicator()
    var onFinish: (() -> Void)?

    private convenience init() {
        self.init(title: "Break It Down", size: NSSize(width: 560, height: 520))
        primary.title = "Add Steps"
        titleField.font = Fonts.regular(14)
        titleField.placeholderString = "A clear, verb-first title"
        addStepButton.target = self
        addStepButton.action = #selector(addStep)
        asProject.font = Fonts.regular(12.5)
        spinner.style = .spinning
        spinner.controlSize = .small
        spinner.isDisplayedWhenStopped = false
        [titleField, addStepButton, asProject, spinner].forEach(body.addSubview)
    }

    func show(taskID: String, onFinish: (() -> Void)? = nil) {
        guard let task = TaskStore.shared.task(taskID) else { return }
        self.taskID = taskID
        self.onFinish = onFinish
        titleField.stringValue = task.title
        asProject.state = .off
        asProject.isHidden = task.projectID != nil
        subtitle.stringValue = "Write the next few concrete steps. Each should start with a verb and be doable in one sitting."
        setSteps(Review.stepsFromTitle(task.title))
        present()
        window?.makeFirstResponder(stepFields.first)
        if DayPlanner.aiUsable {
            spinner.startAnimation(nil)
            Task { @MainActor in
                let suggestion = await Review.suggest(for: task)
                self.spinner.stopAnimation(nil)
                guard self.taskID == taskID, self.stepFields.allSatisfy({ $0.stringValue.isEmpty }) || !suggestion.steps.isEmpty else { return }
                if let title = suggestion.title { self.titleField.stringValue = title }
                if !suggestion.steps.isEmpty { self.setSteps(suggestion.steps) }
            }
        }
    }

    private func setSteps(_ steps: [String]) {
        stepFields.forEach { $0.removeFromSuperview() }
        stepFields = []
        for step in steps.isEmpty ? ["", "", ""] : steps { appendField(step) }
        layoutBody()
    }

    private func appendField(_ text: String) {
        let field = NSTextField()
        field.font = Fonts.regular(13.5)
        field.placeholderString = stepFields.isEmpty ? "First step, e.g. “List the five events we need from Mixpanel”" : "Next step"
        field.stringValue = text
        field.delegate = self
        body.addSubview(field)
        stepFields.append(field)
    }

    @objc private func addStep() {
        appendField("")
        layoutBody()
        window?.makeFirstResponder(stepFields.last)
    }

    override func layoutBody() {
        let width = contentWidth
        var y: CGFloat = 0
        let label = body.subviews.first { ($0 as? NSTextField)?.stringValue == "Title" } as? NSTextField ?? {
            let made = ReviewPanel.sectionLabel("Title"); body.addSubview(made); return made
        }()
        label.frame = NSRect(x: 0, y: y, width: 200, height: 16)
        y += 20
        titleField.frame = NSRect(x: 0, y: y, width: width, height: 26)
        y += 40
        let stepsLabel = body.subviews.first { ($0 as? NSTextField)?.stringValue == "Steps" } as? NSTextField ?? {
            let made = ReviewPanel.sectionLabel("Steps"); body.addSubview(made); return made
        }()
        stepsLabel.frame = NSRect(x: 0, y: y, width: 200, height: 16)
        spinner.frame = NSRect(x: 48, y: y, width: 16, height: 16)
        y += 20
        for field in stepFields {
            field.frame = NSRect(x: 0, y: y, width: width, height: 26)
            y += 32
        }
        addStepButton.frame = NSRect(x: -2, y: y, width: ceil(addStepButton.intrinsicContentSize.width), height: 22)
        y += 36
        asProject.frame = NSRect(x: 0, y: y, width: width, height: 20)
        y += asProject.isHidden ? 0 : 30
        body.frame = NSRect(x: 0, y: 0, width: width, height: max(y, scroll.contentSize.height))
    }

    /// Return in the last step adds another.
    func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        if selector == #selector(NSResponder.insertNewline(_:)), let field = control as? NSTextField, field === stepFields.last, !field.stringValue.isEmpty {
            addStep()
            return true
        }
        return false
    }

    override func primaryTapped() {
        guard let taskID else { return }
        window?.makeFirstResponder(nil)
        let steps = stepFields.map(\.stringValue)
        let original = TaskStore.shared.task(taskID)?.title
        let title = titleField.stringValue.trimmingCharacters(in: .whitespaces)
        Review.applyBreakdown(taskID, title: title.isEmpty || title == original ? nil : title, steps: steps, asProject: asProject.state == .on)
        window?.orderOut(nil)
        onFinish?()
        onFinish = nil
    }

    override func secondaryTapped() {
        super.secondaryTapped()
        onFinish = nil
    }
}

// MARK: - Shutdown

/// End of the day: see what got done, note where each started to-do is up to,
/// and move what's left in Today to tomorrow.
final class ShutdownController: ReviewPanel {
    static let shared = ShutdownController()

    private var started: [(TaskItem, NSTextField, NSTextField)] = []
    private var leftovers: [(TaskItem, NSButton)] = []
    private var doneRows: [NSTextField] = []
    private let startedLabel = ReviewPanel.sectionLabel("Where did you leave off?")
    private let leftLabel = ReviewPanel.sectionLabel("Still in Today: tick what moves to tomorrow")
    private let doneLabel = ReviewPanel.sectionLabel("Done today")

    private convenience init() {
        self.init(title: "Shut Down the Day", size: NSSize(width: 600, height: 620))
        primary.title = "Close the Day"
    }

    func show() {
        let store = TaskStore.shared
        body.removeAllSubviews()
        started = []
        leftovers = []
        doneRows = []
        let done = store.tasks.filter { $0.isTodo && $0.status == .completed && ($0.completedAt?.isToday ?? false) }
        subtitle.stringValue = done.isEmpty
            ? "Nothing ticked off today. Note where things stand so tomorrow starts quickly."
            : "You finished \(done.count) to-do\(done.count == 1 ? "" : "s") today. Note where things stand so tomorrow starts quickly."

        let inProgress = store.tasks.filter { $0.isTodo && $0.isOpen && $0.stage == .progress }.sorted { $0.index < $1.index }
        for task in inProgress {
            let title = NSTextField.label(task.title, font: Fonts.medium(13.5), color: Theme.text)
            title.lineBreakMode = .byTruncatingTail
            let field = NSTextField()
            field.font = Fonts.regular(13)
            field.placeholderString = "Next step, or what you were in the middle of"
            field.stringValue = task.resumeNote ?? ""
            started.append((task, title, field))
        }
        let rest = store.tasks(in: .builtin(.today)).filter { $0.stage != .progress }
        for task in rest {
            let box = NSButton(checkboxWithTitle: task.title, target: nil, action: nil)
            box.font = Fonts.regular(13)
            box.lineBreakMode = .byTruncatingTail
            // A deadline that's here stays put; the rest move to tomorrow unless you untick them.
            let due = task.deadline.map { $0 < Date().startOfDay.addingDays(1) } ?? false
            box.state = due ? .off : .on
            box.toolTip = due ? "Due today, so it stays" : "Moves to tomorrow"
            leftovers.append((task, box))
        }
        for task in done.prefix(12) {
            let label = NSTextField.label("✓  " + task.title, font: Fonts.regular(13), color: Theme.secondary)
            label.lineBreakMode = .byTruncatingTail
            doneRows.append(label)
        }
        startedLabel.isHidden = started.isEmpty
        leftLabel.isHidden = leftovers.isEmpty
        doneLabel.isHidden = doneRows.isEmpty
        [startedLabel, leftLabel, doneLabel].forEach(body.addSubview)
        started.forEach { body.addSubview($0.1); body.addSubview($0.2) }
        leftovers.forEach { body.addSubview($0.1) }
        doneRows.forEach(body.addSubview)
        primary.title = leftovers.contains { $0.1.state == .on } ? "Close the Day" : "Save Notes"
        present()
        window?.makeFirstResponder(started.first?.2)
    }

    override func layoutBody() {
        let width = contentWidth
        var y: CGFloat = 0
        if !started.isEmpty {
            startedLabel.frame = NSRect(x: 0, y: y, width: width, height: 16); y += 24
            for (_, title, field) in started {
                title.frame = NSRect(x: 0, y: y, width: width, height: 18); y += 22
                field.frame = NSRect(x: 0, y: y, width: width, height: 26); y += 38
            }
            y += 8
        }
        if !leftovers.isEmpty {
            leftLabel.frame = NSRect(x: 0, y: y, width: width, height: 16); y += 24
            for (_, box) in leftovers { box.frame = NSRect(x: 0, y: y, width: width, height: 20); y += 26 }
            y += 16
        }
        if !doneRows.isEmpty {
            doneLabel.frame = NSRect(x: 0, y: y, width: width, height: 16); y += 24
            for row in doneRows { row.frame = NSRect(x: 0, y: y, width: width, height: 18); y += 24 }
        }
        body.frame = NSRect(x: 0, y: 0, width: width, height: max(y, scroll.contentSize.height))
    }

    override func primaryTapped() {
        window?.makeFirstResponder(nil)
        let store = TaskStore.shared
        let tomorrow = Date().startOfDay.addingDays(1)
        store.batch("Shut Down") {
            for (task, _, field) in started where field.stringValue.trimmingCharacters(in: .whitespaces) != (task.resumeNote ?? "") {
                store.setResumeNote(task.id, field.stringValue)
            }
            for (task, box) in leftovers where box.state == .on {
                store.setBucket(task.id, bucket: .scheduled, date: tomorrow)
            }
        }
        window?.orderOut(nil)
    }
}

// MARK: - Weekly Review

/// One card at a time through what needs a decision: waits gone quiet, projects with
/// no next step, vague to-dos, work untouched for weeks, and ideas that are ready.
final class WeeklyReviewController: ReviewPanel {
    static let shared = WeeklyReviewController()

    enum Card {
        case waiting(TaskItem), stuck(TaskItem), vague(TaskItem), stale(TaskItem), idea(TaskItem)

        var id: String {
            switch self { case .waiting(let t), .stuck(let t), .vague(let t), .stale(let t), .idea(let t): return t.id }
        }
    }

    private var cards: [Card] = []
    private var position = 0
    private var actionButtons: [NSButton] = []
    private let kindLabel = NSTextField.label("", font: Fonts.semibold(12), color: Theme.secondary)
    private let titleLabel = NSTextField.wrappingLabel("", font: Fonts.bold(20), color: Theme.text)
    private let contextLabel = NSTextField.label("", font: Fonts.regular(12.5), color: Theme.secondary)
    private let notesLabel = NSTextField.wrappingLabel("", font: Fonts.regular(13), color: Theme.secondary)
    private let progressLabel = NSTextField.label("", font: Fonts.regular(12), color: Theme.tertiary)
    private let doneLabel = NSTextField.wrappingLabel("", font: Fonts.regular(14), color: Theme.secondary)

    private convenience init() {
        self.init(title: "Weekly Review", size: NSSize(width: 620, height: 470))
        primary.title = "Skip"
        primary.keyEquivalent = "\u{f703}"
        primary.keyEquivalentModifierMask = []
        secondary.title = "Done"
        [kindLabel, titleLabel, contextLabel, notesLabel, progressLabel, doneLabel].forEach(body.addSubview)
        contextLabel.lineBreakMode = .byTruncatingTail
        notesLabel.maximumNumberOfLines = 4
        titleLabel.maximumNumberOfLines = 3
    }

    static func makeCards() -> [Card] {
        let store = TaskStore.shared
        let open = store.tasks.filter { $0.isTodo && $0.isOpen }
        var seen: Set<String> = []
        var cards: [Card] = []
        func add(_ card: Card) { if seen.insert(card.id).inserted { cards.append(card) } }
        open.filter { store.waitingDays($0) >= 7 }.sorted { store.waitingDays($0) > store.waitingDays($1) }.forEach { add(.waiting($0)) }
        Review.stuckProjects.forEach { add(.stuck($0)) }
        // Only filed work counts: loose Inbox jottings and personal notes aren't tasks to break down.
        open.filter { Review.isVague($0) && ($0.projectID != nil || $0.areaID != nil) && $0.bucket != .someday && $0.stage != .backlog }
            .sorted { $0.modifiedAt < $1.modifiedAt }.prefix(12).forEach { add(.vague($0)) }
        open.filter { Review.isStale($0) }.sorted { $0.modifiedAt < $1.modifiedAt }.prefix(15).forEach { add(.stale($0)) }
        store.ideas.filter { $0.ideaStage == .ready }.forEach { add(.idea($0)) }
        return cards
    }

    func show() {
        cards = Self.makeCards()
        position = 0
        subtitle.stringValue = ""
        render()
        present()
    }

    private var current: Card? { position < cards.count ? cards[position] : nil }

    private func render() {
        actionButtons.forEach { $0.removeFromSuperview() }
        actionButtons = []
        let store = TaskStore.shared
        guard let card = current else {
            [kindLabel, titleLabel, contextLabel, notesLabel, progressLabel].forEach { $0.isHidden = true }
            doneLabel.isHidden = false
            doneLabel.stringValue = cards.isEmpty
                ? "Nothing needs a decision this week: no quiet waits, stuck projects, vague or forgotten to-dos."
                : "That's everything. \(cards.count) item\(cards.count == 1 ? "" : "s") reviewed."
            primary.isHidden = true
            secondary.title = "Done"
            layoutPanel()
            return
        }
        [kindLabel, titleLabel, contextLabel, notesLabel, progressLabel].forEach { $0.isHidden = false }
        doneLabel.isHidden = true
        primary.isHidden = false
        progressLabel.stringValue = "\(position + 1) of \(cards.count)"

        let task: TaskItem
        var actions: [(String, () -> Void)] = []
        switch card {
        case .waiting(let t):
            task = t
            kindLabel.stringValue = "Waiting \(store.waitingDays(t)) days" + (t.waitingOn.map { " on " + $0 } ?? "")
            kindLabel.textColor = Theme.flowColor(.waiting)
            actions = [("Follow Up Today", { store.followUp(t.id) }),
                       ("They Got Back", { store.setStage(t.id, .todo) }),
                       ("Keep Waiting", { store.touch(t.id) })]
        case .stuck(let t):
            task = t
            kindLabel.stringValue = "Project with no next step"
            kindLabel.textColor = Theme.urgent
            actions = [("Add Next Step…", {
                            if let step = Prompt.text(title: "What's the next step for “\(t.title)”?", message: "Something you can start on.",
                                                      placeholder: "Draft the outline", button: "Add") {
                                store.createTask(title: step, bucket: .anytime, projectID: t.id, areaID: t.areaID)
                            }
                        }),
                       ("Pause Project", { var p = t; p.stage = .waiting; store.update(p) }),
                       ("Move to Someday", { var p = t; p.stage = .backlog; p.bucket = .someday; store.update(p) }),
                       ("Complete", { store.toggleCompletion(t.id) })]
        case .vague(let t):
            task = t
            kindLabel.stringValue = "Reads like a project, not a next step"
            kindLabel.textColor = Theme.flowColor(.progress)
            actions = [("Break It Down…", { [weak self] in
                            BreakDownController.shared.show(taskID: t.id) { self?.advance() }
                        }),
                       ("Rename…", {
                            if let title = Prompt.text(title: "Rename", message: "Start with a verb: what's the very next thing to do?",
                                                       placeholder: "Send…", initial: t.title, button: "Rename") {
                                store.setTitle(t.id, title)
                            }
                        }),
                       ("It's Fine", { store.touch(t.id) })]
        case .stale(let t):
            task = t
            let days = Calendar.current.dateComponents([.day], from: t.modifiedAt, to: Date()).day ?? 0
            kindLabel.stringValue = "Untouched for \(days) days"
            kindLabel.textColor = Theme.secondary
            actions = [("Do Today", { store.setBucket(t.id, bucket: .scheduled, date: Date().startOfDay) }),
                       ("Someday", { store.setBucket(t.id, bucket: .someday) }),
                       ("Keep", { store.touch(t.id) }),
                       ("Drop", { store.cancel(t.id) })]
        case .idea(let t):
            task = t
            kindLabel.stringValue = "Idea marked Ready"
            kindLabel.textColor = Theme.idea
            actions = [("Start Now", { store.promoteIdea(t.id, startNow: true) }),
                       ("Save for Someday", { store.promoteIdea(t.id, startNow: false) }),
                       ("Not Yet", { store.touch(t.id) })]
        }
        titleLabel.stringValue = task.title
        var context: [String] = []
        if let project = task.projectID.flatMap({ store.task($0)?.title }) { context.append(project) }
        if let area = task.areaID.flatMap({ store.area($0)?.title }) { context.append(area) }
        if let person = task.person { context.append("For " + person) }
        if let deadline = task.deadline { context.append("Due " + Format.relativeDay(deadline)) }
        if task.isProject { let p = store.projectProgress(task.id); context.append("\(p.done) of \(p.total) done") }
        contextLabel.stringValue = context.joined(separator: "   ")
        // Links (mail messages, web pages) are noise in a preview; the words around them are what matter.
        let notes = (task.notes as NSString).replacingOccurrences(of: #"<?[a-z][a-z0-9+.-]*://\S+>?"#, with: "", options: .regularExpression, range: NSRange(location: 0, length: (task.notes as NSString).length))
        notesLabel.stringValue = Markdown.plainPreview(task.resumeNote.map { "Left off: " + $0 + "\n" + notes } ?? notes, limit: 280)

        for (index, action) in actions.enumerated() {
            let button = NSButton(title: action.0, target: self, action: #selector(actionTapped(_:)))
            button.bezelStyle = .rounded
            button.tag = index
            button.keyEquivalent = "\(index + 1)"
            button.toolTip = "Press \(index + 1)"
            body.addSubview(button)
            actionButtons.append(button)
        }
        pendingActions = actions.map(\.1)
        layoutPanel()
    }

    private var pendingActions: [() -> Void] = []

    @objc private func actionTapped(_ sender: NSButton) {
        guard sender.tag < pendingActions.count else { return }
        let opensSheet = sender.title == "Break It Down…"
        pendingActions[sender.tag]()
        if !opensSheet { advance() }
    }

    private func advance() {
        position += 1
        render()
    }

    override func primaryTapped() { advance() }

    override func layoutBody() {
        let width = contentWidth
        var y: CGFloat = 4
        if !doneLabel.isHidden {
            doneLabel.frame = NSRect(x: 0, y: 40, width: width, height: 60)
            body.frame = NSRect(x: 0, y: 0, width: width, height: scroll.contentSize.height)
            return
        }
        kindLabel.frame = NSRect(x: 0, y: y, width: width - 80, height: 16)
        progressLabel.alignment = .right
        progressLabel.frame = NSRect(x: width - 80, y: y, width: 80, height: 16)
        y += 26
        let titleHeight = ceil(titleLabel.sizeThatFits(NSSize(width: width, height: 200)).height)
        titleLabel.frame = NSRect(x: 0, y: y, width: width, height: titleHeight)
        y += titleHeight + 6
        contextLabel.frame = NSRect(x: 0, y: y, width: width, height: contextLabel.stringValue.isEmpty ? 0 : 17)
        y += contextLabel.stringValue.isEmpty ? 0 : 26
        let notesHeight = notesLabel.stringValue.isEmpty ? 0 : min(80, ceil(notesLabel.sizeThatFits(NSSize(width: width, height: 200)).height))
        notesLabel.frame = NSRect(x: 0, y: y, width: width, height: notesHeight)
        y += notesHeight + (notesHeight > 0 ? 20 : 8)
        var x: CGFloat = -6
        for button in actionButtons {
            let w = ceil(button.intrinsicContentSize.width) + 14
            if x + w > width + 6 { x = -6; y += 36 }
            button.frame = NSRect(x: x, y: y, width: w, height: 30)
            x += w + 4
        }
        y += 40
        body.frame = NSRect(x: 0, y: 0, width: width, height: max(y, scroll.contentSize.height))
    }
}
