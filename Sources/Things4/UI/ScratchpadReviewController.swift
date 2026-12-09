import AppKit

/// Review what the scratchpad turns into before anything is created: untick, rename,
/// re-file or re-prioritise each suggestion, then add them all in one step.
final class ScratchpadReviewController: NSWindowController {
    static let shared = ScratchpadReviewController()

    private let heading = NSTextField.label("Turn into Tasks", font: Fonts.semibold(16), color: Theme.text)
    private let statusLabel = NSTextField.label("", font: Fonts.regular(12.5), color: Theme.secondary)
    private let spinner = NSProgressIndicator()
    private let listScroll = NSScrollView()
    private let listView = FlippedView()
    private let emptyLabel = NSTextField.wrappingLabel("", font: Fonts.regular(13), color: Theme.tertiary)
    private let applyButton = NSButton(title: "Add to Things", target: nil, action: nil)
    private let cancelButton = NSButton(title: "Cancel", target: nil, action: nil)

    private var items: [ScratchItem] = []
    private var sourceText = ""
    private var working = false

    private static let size = NSSize(width: 720, height: 620)

    private convenience init() {
        let panel = NSPanel(contentRect: NSRect(origin: .zero, size: Self.size),
                            styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        panel.title = "Turn into Tasks"
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.standardWindowButton(.miniaturizeButton)?.isHidden = true
        panel.standardWindowButton(.zoomButton)?.isHidden = true
        panel.isFloatingPanel = true
        panel.isReleasedWhenClosed = false
        panel.backgroundColor = Theme.cardElevated
        panel.hidesOnDeactivate = false
        panel.minSize = NSSize(width: 560, height: 420)
        self.init(window: panel)
        buildUI()
    }

    func show() {
        guard let window else { return }
        if !window.isVisible { window.center() }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        read(TaskStore.shared.scratchpad)
    }

    private final class Root: FlippedView {
        var onLayout: (() -> Void)?
        override func layout() { super.layout(); onLayout?() }
    }

    private func buildUI() {
        guard let window else { return }
        let root = Root(fill: Theme.cardElevated)
        window.contentView = root
        [heading, statusLabel, spinner, listScroll, emptyLabel, applyButton, cancelButton].forEach(root.addSubview)

        statusLabel.lineBreakMode = .byTruncatingTail
        spinner.style = .spinning
        spinner.controlSize = .small
        spinner.isDisplayedWhenStopped = false

        listScroll.documentView = listView
        listScroll.hasVerticalScroller = true
        listScroll.autohidesScrollers = true
        listScroll.drawsBackground = false
        listScroll.borderType = .noBorder
        emptyLabel.alignment = .center

        applyButton.bezelStyle = .rounded
        applyButton.target = self
        applyButton.action = #selector(applyTapped)
        applyButton.keyEquivalent = "\r"
        applyButton.keyEquivalentModifierMask = .command
        cancelButton.bezelStyle = .rounded
        cancelButton.target = self
        cancelButton.action = #selector(cancelTapped)
        cancelButton.keyEquivalent = "\u{1b}"
        root.onLayout = { [weak self] in self?.layout() }
    }

    private func layout() {
        guard let root = window?.contentView else { return }
        let width = root.bounds.width, height = root.bounds.height, pad: CGFloat = 26
        heading.frame = NSRect(x: pad, y: 34, width: 300, height: 22)
        spinner.frame = NSRect(x: pad, y: 63, width: 16, height: 16)
        statusLabel.frame = NSRect(x: working ? pad + 22 : pad, y: 62, width: width - pad * 2 - 22, height: 18)
        listScroll.frame = NSRect(x: pad, y: 96, width: width - pad * 2, height: height - 96 - 62)
        emptyLabel.frame = NSRect(x: pad + 60, y: height / 2 - 40, width: width - pad * 2 - 120, height: 60)
        let applyWidth = max(130, ceil(applyButton.intrinsicContentSize.width) + 12)
        applyButton.frame = NSRect(x: width - pad - applyWidth + 6, y: height - 46, width: applyWidth, height: 30)
        cancelButton.frame = NSRect(x: applyButton.frame.minX - 92, y: height - 46, width: 90, height: 30)
        rebuildRows()
    }

    // MARK: - Reading

    private func read(_ text: String) {
        sourceText = text
        items = []
        working = true
        statusLabel.stringValue = DayPlanner.aiUsable ? "Reading your scratchpad…" : ""
        spinner.startAnimation(nil)
        refresh()
        Task { @MainActor in
            let result = await Scratchpad.read(text)
            self.working = false
            self.spinner.stopAnimation(nil)
            self.items = result.items
            let existing = result.items.filter { $0.taskID != nil }.count
            var status = result.items.isEmpty ? "" : "\(result.items.count) suggestion\(result.items.count == 1 ? "" : "s")"
            if existing > 0 { status += ", \(existing) already in Things and will be updated" }
            status += "."
            if let problem = result.problem { status = problem }
            else if !result.usedAI && !result.items.isEmpty { status += " Read on this Mac." }
            self.statusLabel.stringValue = result.items.isEmpty ? "" : status
            self.refresh()
        }
    }

    private func refresh() {
        let chosen = items.filter(\.include).count
        applyButton.isEnabled = !working && chosen > 0
        applyButton.title = chosen > 0 ? "Add \(chosen) to Things" : "Add to Things"
        emptyLabel.isHidden = !items.isEmpty || working
        emptyLabel.stringValue = Scratchpad.openLineCount(sourceText) == 0
            ? "The scratchpad has nothing new. Write a line per thing on your mind, then come back."
            : "Nothing there reads like something to do yet."
        layout()
    }

    private func rebuildRows() {
        listView.removeAllSubviews()
        let width = listScroll.contentSize.width
        var y: CGFloat = 0
        for (index, item) in items.enumerated() {
            let row = ScratchRowView(item: item)
            let height = ScratchRowView.height(for: item)
            row.frame = NSRect(x: 0, y: y, width: width, height: height)
            row.onChange = { [weak self] updated in
                guard let self, index < self.items.count else { return }
                self.items[index] = updated
                DispatchQueue.main.async { self.refresh() }
            }
            listView.addSubview(row)
            y += height
        }
        listView.frame = NSRect(x: 0, y: 0, width: width, height: max(y, listScroll.contentSize.height))
    }

    // MARK: - Actions

    @objc private func applyTapped() {
        guard !working, items.contains(where: \.include) else { return }
        window?.makeFirstResponder(nil)
        // The scratchpad may have been edited since it was read; only apply to the text the lines came from.
        let current = TaskStore.shared.scratchpad
        let applied = current == sourceText ? items : items.filter { item in
            let lines = current.components(separatedBy: "\n")
            return item.line < lines.count && lines[item.line] == item.source
        }
        Scratchpad.apply(applied, to: current)
        items = []
        window?.orderOut(nil)
    }

    var debugItems: [ScratchItem] { items }
    var debugWorking: Bool { working }
    func debugApply() { applyTapped() }

    @objc private func cancelTapped() { window?.orderOut(nil) }
}

/// One suggestion: include box, priority, editable title, and underneath where it goes and
/// what was read from the line (status, who, dates, steps).
final class ScratchRowView: FlippedView, NSTextFieldDelegate {
    var onChange: ((ScratchItem) -> Void)?
    private var item: ScratchItem
    private let include = NSButton(checkboxWithTitle: "", target: nil, action: nil)
    private let priorityButton = NSButton()
    private let titleField = NSTextField.inlineField(placeholder: "To-do", font: Fonts.regular(14))
    private let projectButton = FlatButton(title: "", symbol: nil, color: Theme.secondary, fontSize: 12)
    private let statusButton = FlatButton(title: "", symbol: nil, color: Theme.secondary, fontSize: 12)
    private let detail = NSTextField.label("", font: Fonts.regular(12), color: Theme.secondary)
    private let source = NSTextField.label("", font: Fonts.regular(11.5), color: Theme.tertiary)

    static func height(for item: ScratchItem) -> CGFloat { 72 }

    init(item: ScratchItem) {
        self.item = item
        super.init(frame: .zero)
        let store = TaskStore.shared
        include.state = item.include ? .on : .off
        include.target = self
        include.action = #selector(includeChanged)

        priorityButton.isBordered = false
        priorityButton.image = item.isIdea ? NSImage.symbol("lightbulb.fill", size: 12, color: Theme.idea) : WorkflowIcons.priorityImage(item.priority, size: 16)
        priorityButton.toolTip = item.isIdea ? "Goes to Ideas" : item.priority.title
        priorityButton.target = self
        priorityButton.action = #selector(priorityTapped)

        titleField.stringValue = item.title
        titleField.isEditable = item.taskID == nil
        titleField.isSelectable = true
        titleField.textColor = item.include ? Theme.text : Theme.tertiary
        titleField.lineBreakMode = .byTruncatingTail
        titleField.delegate = self

        let place: String = {
            if item.isIdea { return "Ideas" }
            if let project = item.projectID.flatMap({ store.task($0) }) { return project.title }
            if let area = item.areaID.flatMap({ store.area($0) }) { return area.title }
            return item.taskID == nil ? "Inbox" : (store.task(item.taskID!)?.projectID.flatMap { store.task($0)?.title } ?? "Anytime")
        }()
        projectButton.title = place
        let placeSymbol = item.isIdea ? "lightbulb" : item.projectID != nil ? "circle" : item.areaID != nil ? "things.area.plain" : "tray"
        projectButton.image = NSImage.symbol(placeSymbol, size: 10, color: Theme.tertiary)
        projectButton.imagePosition = .imageLeading
        projectButton.target = self
        projectButton.action = #selector(projectTapped)
        projectButton.toolTip = "Where it goes"

        let flow = Flow(rawValue: item.stage.rawValue) ?? .todo
        statusButton.title = item.stage.title
        statusButton.image = WorkflowIcons.flowImage(flow, size: 12)
        statusButton.imagePosition = .imageLeading
        statusButton.target = self
        statusButton.action = #selector(statusTapped)
        statusButton.isHidden = item.isIdea

        var bits: [String] = []
        if item.taskID != nil { bits.append("Already in Things") }
        if let waiting = item.waitingOn { bits.append("Waiting on " + waiting) }
        if let person = item.person { bits.append("For " + person) }
        if let start = item.start { bits.append(item.evening ? "This Evening" : (start.isToday ? "Today" : Format.relativeDay(start))) }
        if let deadline = item.deadline { bits.append("Due " + (deadline.isToday ? "today" : Format.relativeDay(deadline))) }
        if item.estimate > 0 { bits.append(Duration.text(seconds: item.estimate * 60)) }
        if !item.checklist.isEmpty { bits.append("\(item.checklist.count) step\(item.checklist.count == 1 ? "" : "s")") }
        bits += item.tags.map { "#" + $0 }
        if let note = item.note { bits.append(note) }
        detail.stringValue = bits.joined(separator: "   ")
        detail.lineBreakMode = .byTruncatingTail

        source.stringValue = item.source.trimmingCharacters(in: .whitespaces)
        source.lineBreakMode = .byTruncatingTail
        source.toolTip = "From your scratchpad"
        [include, priorityButton, titleField, projectButton, statusButton, detail, source].forEach(addSubview)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func layout() {
        super.layout()
        let width = bounds.width
        include.frame = NSRect(x: 2, y: 10, width: 20, height: 20)
        priorityButton.frame = NSRect(x: 28, y: 10, width: 22, height: 20)
        titleField.frame = NSRect(x: 58, y: 10, width: width - 58, height: 20)
        var x: CGFloat = 56
        for button in [projectButton, statusButton] where !button.isHidden {
            let w = min(200, ceil(button.intrinsicContentSize.width) + 4)
            button.frame = NSRect(x: x, y: 33, width: w, height: 18)
            x += w + 12
        }
        detail.frame = NSRect(x: x, y: 34, width: max(40, width - x), height: 16)
        source.frame = NSRect(x: 58, y: 52, width: width - 58, height: 14)
    }

    override func draw(_ dirtyRect: NSRect) {
        Theme.separator.setFill()
        NSRect(x: 0, y: bounds.height - 1, width: bounds.width, height: 1).fill()
    }

    @objc private func includeChanged() {
        item.include = include.state == .on
        onChange?(item)
    }

    @objc private func priorityTapped() {
        let menu = NSMenu()
        for priority in Priority.allCases.reversed() {
            let entry = ClosureMenuItem(priority.title, checked: !item.isIdea && item.priority == priority) { [weak self] in
                guard let self else { return }
                self.item.priority = priority
                self.item.isIdea = false
                self.onChange?(self.item)
            }
            entry.image = WorkflowIcons.priorityImage(priority)
            menu.addItem(entry)
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: priorityButton.bounds.height + 4), in: priorityButton)
    }

    @objc private func projectTapped() {
        let store = TaskStore.shared
        let menu = NSMenu()
        func set(_ projectID: String?, _ areaID: String?, idea: Bool = false) {
            item.projectID = projectID
            item.areaID = areaID
            item.isIdea = idea
            onChange?(item)
        }
        menu.addItem(ClosureMenuItem("Inbox", symbol: "tray", checked: !item.isIdea && item.projectID == nil && item.areaID == nil) { set(nil, nil) })
        if item.taskID == nil {
            menu.addItem(ClosureMenuItem("Ideas", symbol: "lightbulb", checked: item.isIdea) { set(nil, nil, idea: true) })
        }
        menu.addItem(.separator())
        for project in store.openProjects {
            menu.addItem(ClosureMenuItem(project.title, symbol: "circle", checked: item.projectID == project.id) { set(project.id, project.areaID) })
        }
        if !store.areas.isEmpty { menu.addItem(.separator()) }
        for area in store.areas.sorted(by: { $0.index < $1.index }) {
            menu.addItem(ClosureMenuItem(area.title, symbol: "things.area.plain", checked: item.projectID == nil && item.areaID == area.id) { set(nil, area.id) })
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: projectButton.bounds.height + 4), in: projectButton)
    }

    @objc private func statusTapped() {
        let menu = NSMenu()
        for stage in [Stage.backlog, .todo, .progress, .waiting] {
            let entry = ClosureMenuItem(stage.title, checked: item.stage == stage) { [weak self] in
                guard let self else { return }
                self.item.stage = stage
                if stage == .waiting, self.item.waitingOn == nil,
                   let who = Prompt.text(title: "Waiting on whom?", message: "", placeholder: "Sam, Legal, the design team…", initial: "", button: "Set") {
                    self.item.waitingOn = who
                }
                if stage != .waiting { self.item.waitingOn = nil }
                self.onChange?(self.item)
            }
            entry.image = WorkflowIcons.flowImage(Flow(rawValue: stage.rawValue) ?? .todo)
            menu.addItem(entry)
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: statusButton.bounds.height + 4), in: statusButton)
    }

    func controlTextDidEndEditing(_ notification: Notification) {
        let title = titleField.stringValue.trimmingCharacters(in: .whitespaces)
        guard !title.isEmpty, title != item.title else { return }
        item.title = title
        onChange?(item)
    }
}

// MARK: - Snapshot hooks

extension ScratchpadReviewController {
    func debugSnapshot(_ path: String) {
        guard let view = window?.contentView, let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return }
        view.cacheDisplay(in: view.bounds, to: rep)
        try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
    }
}
