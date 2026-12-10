import AppKit

/// Who's working right now, from Things itself: to-dos in progress with an agent, and agents'
/// open questions. Coding sessions count as Work; old "Plain" data is Dee.
struct AgentActivity: Equatable {
    var working: [String] = []   // oldest first; the last one is drawn in front
    var waiting: [(persona: String, question: TaskComment, task: TaskItem)] = []

    static func == (a: AgentActivity, b: AgentActivity) -> Bool {
        a.working == b.working && a.waiting.map(\.question.id) == b.waiting.map(\.question.id)
    }

    static let engines: Set<String> = ["Claude Code", "Codex", "Copilot", "Gemini"]
    static func persona(_ raw: String?) -> String? {
        guard let name = Agents.canonical(raw) else { return nil }
        return engines.contains(name) ? "Work" : name
    }

    static func now() -> AgentActivity {
        let store = TaskStore.shared
        var out = AgentActivity()
        let busy = store.tasks.filter { $0.isOpen && !$0.isProject && $0.stage.rawValue == "progress" && $0.agent != nil }
            .sorted { $0.modifiedAt < $1.modifiedAt }
        for t in busy { if let p = persona(t.agent), !out.working.contains(p) { out.working.append(p) } }
        for t in store.tasks where t.isOpen {
            for q in store.openQuestions(t.id) where !q.isFromYou {
                out.waiting.append((persona(q.author) ?? q.authorName, q, t))
            }
        }
        out.waiting.sort { $0.question.created > $1.question.created }
        return out
    }
}

/// Faces from the workspace's own images (Resources/web/faces).
enum AgentFaces {
    private static var cache: [String: NSImage] = [:]
    private static let files: [String: [String]] = ["Dee": ["plain"], "Plain": ["plain"], "Work": ["work", "codex"],
                                                    "School": ["school", "gemini"], "Career": ["career", "copilot"]]
    static func image(_ persona: String) -> NSImage? {
        if let hit = cache[persona] { return hit }
        let dir = Bundle.main.resourceURL?.appendingPathComponent("web/faces")
        for name in files[persona] ?? [persona.lowercased()] {
            if let url = dir?.appendingPathComponent(name + ".png"), let img = NSImage(contentsOf: url) { cache[persona] = img; return img }
        }
        return nil
    }
}

/// The menu bar item. Quiet: the Paper Cube 4 mark. Working: the agent's face with three dancing
/// dots (two agents overlap, newest in front). Waiting on you: the face held still with an
/// amber dot. Just finished: a green tick for 10 seconds. A focus session shows its countdown.
final class MenuBarController: NSObject, NSPopoverDelegate {
    static let shared = MenuBarController()

    private var item: NSStatusItem?
    private let popover = NSPopover()
    private let content = MenuBarListViewController()
    private var activity = AgentActivity()
    private var finishedUntil: Date?
    private var animation: Timer?
    private let started = Date()

    func start() {
        NotificationCenter.default.addObserver(self, selector: #selector(update), name: .storeDidChange, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(update), name: .focusTimerChanged, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(update), name: .preferencesChanged, object: nil)
        popover.behavior = .transient
        popover.contentViewController = content
        popover.delegate = self
        activity = AgentActivity.now()
        update()
    }

    @objc private func update() {
        guard Preferences.menuBarEnabled else {
            if let item { NSStatusBar.system.removeStatusItem(item); self.item = nil }
            animation?.invalidate(); animation = nil
            return
        }
        if item == nil {
            item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
            item?.button?.target = self
            item?.button?.action = #selector(toggle)
            item?.button?.imagePosition = .imageLeading
        }
        let next = AgentActivity.now()
        // An agent that just stopped working and finished something: a tick for 10 seconds.
        let stopped = activity.working.filter { !next.working.contains($0) }
        if !stopped.isEmpty, TaskStore.shared.tasks.contains(where: { $0.status == .completed && stopped.contains(AgentActivity.persona($0.agent) ?? "") && ($0.completedAt.map { Date().timeIntervalSince($0) < 120 } ?? false) }) {
            finishedUntil = Date().addingTimeInterval(10)
            DispatchQueue.main.asyncAfter(deadline: .now() + 10.1) { [weak self] in self?.redraw() }
        }
        activity = next
        redraw()
        if popover.isShown { content.reload() }
    }

    private func redraw() {
        guard let button = item?.button else { return }
        let timer = FocusTimer.shared
        let font = NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .medium)
        let moving = !activity.working.isEmpty
        if moving, animation == nil {
            animation = Timer.scheduledTimer(withTimeInterval: 1.0 / 20, repeats: true) { [weak self] _ in self?.drawIcon() }
        } else if !moving {
            animation?.invalidate(); animation = nil
        }
        if timer.isRunning {
            button.attributedTitle = NSAttributedString(string: " " + timer.remainingText, attributes: [.font: font])
        } else {
            button.attributedTitle = NSAttributedString(string: "")
        }
        drawIcon()
        let who = activity.working.isEmpty ? "" : activity.working.joined(separator: " and ") + (activity.working.count > 1 ? " are working" : " is working")
        let waits = activity.waiting.isEmpty ? "" : "\(activity.waiting.count) waiting on you"
        button.toolTip = [who, waits].filter { !$0.isEmpty }.joined(separator: " · ").nilIfEmpty ?? "Things 4"
    }

    private func drawIcon() {
        guard let button = item?.button else { return }
        let timer = FocusTimer.shared
        let finished = (finishedUntil.map { $0 > Date() } ?? false)
        if activity.working.isEmpty && activity.waiting.isEmpty && !finished {
            if timer.isRunning {
                button.image = NSImage(systemSymbolName: timer.isPaused ? "pause.circle" : "timer", accessibilityDescription: "Things 4")
            } else {
                button.image = Self.cubeMark
            }
            button.image?.isTemplate = true
            return
        }
        if finished && activity.working.isEmpty && activity.waiting.isEmpty {
            let tick = NSImage(systemSymbolName: "checkmark.circle.fill", accessibilityDescription: "Finished")?
                .withSymbolConfiguration(.init(paletteColors: [.white, NSColor.systemGreen]))
            button.image = tick
            button.image?.isTemplate = false
            return
        }
        let faces = activity.working.isEmpty ? [activity.waiting[0].persona] : Array(activity.working.suffix(2))
        let face: CGFloat = 16, overlap: CGFloat = 6
        let facesWidth = face + CGFloat(faces.count - 1) * (face - overlap)
        let tail: CGFloat = activity.working.isEmpty ? 0 : 15
        let size = NSSize(width: facesWidth + tail + (activity.working.isEmpty ? 0 : 1), height: 18)
        let t = Date().timeIntervalSince(started)
        let image = NSImage(size: size, flipped: false) { _ in
            for (n, persona) in faces.enumerated() {
                let r = NSRect(x: CGFloat(n) * (face - overlap), y: 1, width: face, height: face)
                if n > 0 {  // a ring separates overlapping faces
                    NSColor.windowBackgroundColor.setFill(); NSBezierPath(ovalIn: r.insetBy(dx: -1, dy: -1)).fill()
                }
                NSGraphicsContext.saveGraphicsState()
                NSBezierPath(ovalIn: r).addClip()
                NSColor.white.setFill(); r.fill()
                if let img = AgentFaces.image(persona) { img.draw(in: r) }
                else {
                    let s = NSAttributedString(string: String(persona.prefix(1)), attributes: [.font: NSFont.systemFont(ofSize: 10, weight: .semibold), .foregroundColor: NSColor.darkGray])
                    s.draw(at: NSPoint(x: r.midX - s.size().width / 2, y: r.midY - s.size().height / 2))
                }
                NSGraphicsContext.restoreGraphicsState()
            }
            if self.activity.working.isEmpty {
                // Waiting on you: still, with an amber dot.
                let dot = NSRect(x: facesWidth - 6, y: 11, width: 7, height: 7)
                NSColor.windowBackgroundColor.setFill(); NSBezierPath(ovalIn: dot.insetBy(dx: -1, dy: -1)).fill()
                NSColor.systemOrange.setFill(); NSBezierPath(ovalIn: dot).fill()
            } else {
                // Notion's dancing dots: yellow, red, blue; 2px, .5s alternate, staggered .2/.4/.6s.
                let colors = [NSColor(srgbRed: 0.96, green: 0.76, blue: 0.20, alpha: 1), NSColor(srgbRed: 0.92, green: 0.34, blue: 0.34, alpha: 1),
                              NSColor(srgbRed: 0.18, green: 0.50, blue: 0.93, alpha: 1)]
                for (n, color) in colors.enumerated() {
                    let phase = (t - 0.2 * Double(n + 1)).truncatingRemainder(dividingBy: 1.0)
                    let lift = CGFloat(phase < 0.5 ? phase / 0.5 : (1 - phase) / 0.5) * 2
                    color.setFill()
                    NSBezierPath(ovalIn: NSRect(x: facesWidth + 3 + CGFloat(n) * 4.5, y: 6 + lift, width: 3, height: 3)).fill()
                }
                if !self.activity.waiting.isEmpty {
                    NSColor.systemOrange.setFill()
                    NSBezierPath(ovalIn: NSRect(x: facesWidth - 6, y: 11, width: 6, height: 6)).fill()
                }
            }
            return true
        }
        image.isTemplate = false
        button.image = image
    }

    /// The cube from the app icon, as a menu bar template: the front tile with the 4 cut out of it,
    /// the depth behind it (top face lighter than the side). tools/icon/render.swift has the artwork.
    static let cubeMark: NSImage = {
        let image = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { _ in
            // The icon's cube is a 400 tile with 92 of depth and 74 corners (in 1024 units); 15 pt across here.
            let k: CGFloat = 15 / 492, side = 400 * k, depth = 92 * k, corner = 74 * k
            let front = NSRect(x: 1.5, y: 1.5 + depth, width: side, height: side)
            guard let graphics = NSGraphicsContext.current else { return false }
            func tile(_ r: NSRect) -> NSBezierPath { NSBezierPath(roundedRect: r, xRadius: corner, yRadius: corner) }
            // The depth: the tile swept up and to the right.
            let sweep = NSBezierPath()
            for i in 0...12 { let t = depth * CGFloat(i) / 12; sweep.append(tile(front.offsetBy(dx: t, dy: -t))) }
            NSColor.black.withAlphaComponent(0.75).setFill(); sweep.fill()
            // The top face, above the diagonal through the tile's top-right corner, lighter.
            let s = front.maxX + front.minY
            graphics.saveGraphicsState()
            let top = NSBezierPath()
            top.move(to: NSPoint(x: -50, y: s + 50)); top.line(to: NSPoint(x: s + 50, y: -50)); top.line(to: NSPoint(x: -50, y: -50)); top.close()
            top.addClip()
            graphics.compositingOperation = .copy
            NSColor.black.withAlphaComponent(0.42).setFill(); sweep.fill()
            graphics.restoreGraphicsState()
            // A hairline gap, then the front tile with the 4 (SF Rounded Heavy) cut out.
            graphics.compositingOperation = .clear
            tile(front.insetBy(dx: -0.6, dy: -0.6)).fill()
            graphics.compositingOperation = .sourceOver
            let face = tile(front)
            let base = NSFont.systemFont(ofSize: 10, weight: .heavy)
            let font = NSFont(descriptor: base.fontDescriptor.withDesign(.rounded) ?? base.fontDescriptor, size: 10) ?? base
            var glyph = CGGlyph(0), char: UniChar = 0x34
            if CTFontGetGlyphsForCharacters(font as CTFont, &char, &glyph, 1), let raw = CTFontCreatePathForGlyph(font as CTFont, glyph, nil) {
                let bounds = raw.boundingBoxOfPath, height = side * 0.62, scale = height / bounds.height
                var t = CGAffineTransform(translationX: front.midX - bounds.width * scale / 2 + side * 0.012, y: front.midY + height / 2)
                    .scaledBy(x: scale, y: -scale).translatedBy(x: -bounds.minX, y: -bounds.minY)
                if let four = raw.copy(using: &t) { face.append(NSBezierPath(cgPath: four)) }
            }
            face.windingRule = .evenOdd
            NSColor.black.setFill(); face.fill()
            return true
        }
        image.isTemplate = true
        image.accessibilityDescription = "Things 4"
        return image
    }()

    @objc private func toggle() {
        guard let button = item?.button else { return }
        if popover.isShown {
            popover.performClose(nil)
        } else {
            content.reload()
            popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
            NSApp.activate(ignoringOtherApps: true)
        }
    }

    func close() { popover.performClose(nil) }
}

private extension String { var nilIfEmpty: String? { isEmpty ? nil : self } }

/// The popover: the few seconds between other apps. Now (Done / Not now), Waiting on you
/// (Answer), a capture line ("@Work …" hands it over) and Open Things 4. No lists, no chat.
final class MenuBarListViewController: NSViewController, NSTextFieldDelegate {
    private let stack = NSStackView()
    private let width: CGFloat = 340
    private let capture = NSTextField()

    override func loadView() {
        let root = FlippedView(fill: Theme.window)
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 0
        stack.edgeInsets = NSEdgeInsets(top: 10, left: 0, bottom: 8, right: 0)
        stack.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            stack.topAnchor.constraint(equalTo: root.topAnchor),
            root.widthAnchor.constraint(equalToConstant: width)
        ])
        view = root
        reload()
    }

    /// What you're on: the focus session's to-do, else the first open to-do in Today.
    private var nowTask: TaskItem? {
        if let t = FocusTimer.shared.task, FocusTimer.shared.isRunning { return t }
        return TaskStore.shared.tasks(in: .builtin(.today)).first { $0.isOpen }
    }

    func reload() {
        guard isViewLoaded else { return }
        stack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        if FocusTimer.shared.isRunning { add(FocusPanel(), height: 118); add(divider(), height: 9) }

        if let now = nowTask {
            add(heading("Now"), height: 22)
            let row = FlippedView()
            let title = NSTextField.label(now.title, font: Fonts.medium(13.5), color: Theme.text)
            title.lineBreakMode = .byTruncatingTail
            title.frame = NSRect(x: 16, y: 4, width: width - 32, height: 18)
            let done = button("Done", #selector(nowDone)); done.frame = NSRect(x: 14, y: 28, width: 64, height: 24)
            let later = button("Not now", #selector(nowLater)); later.frame = NSRect(x: 84, y: 28, width: 80, height: 24)
            [title, done, later].forEach(row.addSubview)
            add(row, height: 58)
            add(divider(), height: 9)
        }

        let waiting = AgentActivity.now().waiting
        if !waiting.isEmpty {
            add(heading("Waiting on you"), height: 22)
            for (n, w) in waiting.prefix(5).enumerated() {
                let row = FlippedView()
                let face = NSImageView(); face.image = AgentFaces.image(w.persona); face.imageScaling = .scaleProportionallyUpOrDown
                face.wantsLayer = true; face.layer?.cornerRadius = 8; face.layer?.masksToBounds = true
                face.frame = NSRect(x: 16, y: 6, width: 16, height: 16)
                let text = NSTextField.label(w.question.body.replacingOccurrences(of: "\n", with: " "), font: Fonts.regular(13), color: Theme.text)
                text.lineBreakMode = .byTruncatingTail
                text.toolTip = "\(w.persona) on “\(w.task.title)”: \(w.question.body)"
                text.frame = NSRect(x: 40, y: 5, width: width - 40 - 84, height: 18)
                let answer = button("Answer", #selector(answer(_:))); answer.tag = n
                answer.frame = NSRect(x: width - 80, y: 2, width: 68, height: 24)
                [face, text, answer].forEach(row.addSubview)
                add(row, height: 28)
            }
            add(divider(), height: 9)
        }

        let jot = FlippedView()
        capture.placeholderString = "Jot something, or @Work…"
        capture.font = Fonts.regular(13)
        capture.bezelStyle = .roundedBezel
        capture.focusRingType = .none
        capture.delegate = self
        capture.target = self
        capture.action = #selector(captureLine)
        capture.frame = NSRect(x: 14, y: 4, width: width - 28 - 56, height: 24)
        let hint = NSTextField.label("⌃Space", font: Fonts.regular(11.5), color: Theme.tertiary)
        hint.toolTip = "Quick Entry from anywhere"
        hint.frame = NSRect(x: width - 62, y: 8, width: 52, height: 16)
        [capture, hint].forEach(jot.addSubview)
        add(jot, height: 32)
        add(divider(), height: 9)

        let footer = FlippedView()
        let open = FlatButton(title: "Open Things 4 ›", symbol: nil, color: Theme.secondary, fontSize: 12.5)
        open.target = self; open.action = #selector(openApp)
        open.frame = NSRect(x: 12, y: 2, width: 130, height: 22)
        footer.addSubview(open)
        add(footer, height: 26)
        view.layoutSubtreeIfNeeded()
        preferredContentSize = NSSize(width: width, height: stack.fittingSize.height)
    }

    private func heading(_ text: String) -> NSView {
        let host = FlippedView()
        let l = NSTextField.label(text, font: Fonts.medium(11.5), color: Theme.tertiary)
        l.frame = NSRect(x: 16, y: 3, width: 200, height: 16)
        host.addSubview(l)
        return host
    }

    private func button(_ title: String, _ action: Selector) -> NSButton {
        let b = NSButton(title: title, target: self, action: action)
        b.bezelStyle = .rounded
        b.controlSize = .small
        b.font = Fonts.medium(11.5)
        return b
    }

    private func add(_ view: NSView, height: CGFloat) {
        view.translatesAutoresizingMaskIntoConstraints = false
        stack.addArrangedSubview(view)
        view.widthAnchor.constraint(equalToConstant: width).isActive = true
        view.heightAnchor.constraint(equalToConstant: height).isActive = true
    }

    private func divider() -> NSView {
        let host = FlippedView()
        let line = FillView(fill: Theme.separator)
        line.frame = NSRect(x: 12, y: 4, width: width - 24, height: 1)
        host.addSubview(line)
        return host
    }

    @objc private func nowDone() {
        guard let t = nowTask else { return }
        if FocusTimer.shared.isRunning, FocusTimer.shared.task?.id == t.id { FocusTimer.shared.completeTask() }
        else { TaskStore.shared.toggleCompletion(t.id) }
    }

    /// Not now: off today, to tomorrow (Dee re-plans around it).
    @objc private func nowLater() {
        guard let t = nowTask else { return }
        if FocusTimer.shared.isRunning, FocusTimer.shared.task?.id == t.id { FocusTimer.shared.stop() }
        _ = try? ThingsAPI.update(["id": t.id, "when": "tomorrow"])
    }

    @objc private func answer(_ sender: NSButton) {
        let waiting = AgentActivity.now().waiting
        guard sender.tag < waiting.count else { return }
        let id = waiting[sender.tag].task.id
        MenuBarController.shared.close()
        MainWindowController.shared.showWindow(nil)
        NSApp.activate(ignoringOtherApps: true)
        NotificationCenter.default.post(name: .openTask, object: id)
    }

    /// One line to the Inbox; "@Work fix the alerts" hands it to Work.
    @objc private func captureLine() {
        var text = capture.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        var agent: String?
        if text.hasPrefix("@"), let space = text.firstIndex(of: " ") {
            let name = String(text[text.index(after: text.startIndex)..<space])
            if let who = Agents.canonical(name), Agents.builtin.contains(where: { $0.name == who }) {
                agent = who
                text = String(text[space...]).trimmingCharacters(in: .whitespaces)
            }
        }
        guard !text.isEmpty else { return }
        let made = TaskStore.shared.createTask(title: text)
        if let agent { TaskStore.shared.setAgent(made.id, agent) }
        capture.stringValue = ""
        MenuBarController.shared.close()
    }

    @objc private func openApp() {
        MenuBarController.shared.close()
        MainWindowController.shared.showWindow(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
}

/// A to-do in the menu bar list: checkbox, title, parent, ▶ to start a focus session.
private final class MiniTaskRow: HoverRowView {
    private let task: TaskItem
    private let checkbox = CheckboxView()
    private let title = NSTextField.label("", font: Fonts.regular(13), color: Theme.text)
    private let parent = NSTextField.label("", font: Fonts.regular(11), color: Theme.tertiary)
    private let focus = IconButton(symbol: "play.circle", size: 13, color: Theme.accent, tooltip: "Start a 25-minute focus session")
    override var isFlipped: Bool { true }

    init(task: TaskItem) {
        self.task = task
        super.init(frame: .zero)
        checkbox.isSquare = true
        checkbox.onToggle = { [task] _ in TaskStore.shared.toggleCompletion(task.id) }
        title.stringValue = task.title
        parent.stringValue = task.projectID.flatMap { TaskStore.shared.task($0)?.title } ?? task.areaID.flatMap { TaskStore.shared.area($0)?.title } ?? ""
        focus.target = self
        focus.action = #selector(startFocus)
        focus.isHidden = true
        [checkbox, title, parent, focus].forEach(addSubview)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var isHovered: Bool { didSet { focus.isHidden = !isHovered } }

    override func layout() {
        super.layout()
        checkbox.frame = NSRect(x: 16, y: 8, width: 14, height: 14)
        let parentWidth = parent.stringValue.isEmpty ? 0 : min(110, parent.fittingWidth)
        title.frame = NSRect(x: 40, y: 6, width: bounds.width - 40 - parentWidth - 44, height: 18)
        parent.frame = NSRect(x: bounds.width - parentWidth - 40, y: 8, width: parentWidth, height: 15)
        focus.frame = NSRect(x: bounds.width - 32, y: 4, width: 22, height: 22)
    }

    override func draw(_ dirtyRect: NSRect) {
        if isHovered {
            Theme.rowHover.setFill()
            NSBezierPath(roundedRect: bounds.insetBy(dx: 6, dy: 1), xRadius: 6, yRadius: 6).fill()
        }
    }

    override func mouseDown(with event: NSEvent) {
        MenuBarController.shared.close()
        MainWindowController.shared.showWindow(nil)
        NSApp.activate(ignoringOtherApps: true)
        NotificationCenter.default.post(name: .openTask, object: task.id)
    }

    @objc private func startFocus() { FocusTimer.shared.start(taskID: task.id) }
}

/// Timer controls shown at the top of the menu bar popover while a session runs.
private final class FocusPanel: FlippedView {
    private let ring = ProgressRing()
    private let time = NSTextField.label("", font: .monospacedDigitSystemFont(ofSize: 26, weight: .semibold), color: Theme.text)
    private let title = NSTextField.label("", font: Fonts.medium(13), color: Theme.secondary)
    private var buttons: [NSButton] = []

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        let timer = FocusTimer.shared
        ring.color = Theme.accent
        ring.lineWidth = 2.5
        ring.progress = timer.progress
        time.stringValue = timer.remainingText + (timer.isPaused ? "  paused" : "")
        title.stringValue = timer.task?.title ?? ""
        [ring, time, title].forEach(addSubview)
        let specs: [(String, Selector)] = [(timer.isPaused ? "Resume" : "Pause", #selector(pauseResume)), ("+5 min", #selector(plusFive)),
                                           ("Complete", #selector(completeTodo)), ("Stop", #selector(stop))]
        for (label, action) in specs {
            let b = NSButton(title: label, target: self, action: action)
            b.bezelStyle = .rounded
            b.controlSize = .small
            b.font = Fonts.medium(11.5)
            addSubview(b)
            buttons.append(b)
        }
        NotificationCenter.default.addObserver(self, selector: #selector(refresh), name: .focusTimerChanged, object: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    deinit { NotificationCenter.default.removeObserver(self) }

    @objc private func refresh() {
        let timer = FocusTimer.shared
        ring.progress = timer.progress
        time.stringValue = timer.remainingText + (timer.isPaused ? "  paused" : "")
    }

    override func layout() {
        super.layout()
        ring.frame = NSRect(x: 14, y: 10, width: 44, height: 44)
        time.frame = NSRect(x: 68, y: 10, width: 220, height: 32)
        title.frame = NSRect(x: 70, y: 42, width: bounds.width - 84, height: 17)
        var x: CGFloat = 14
        for b in buttons {
            let w = b.intrinsicContentSize.width + 6
            b.frame = NSRect(x: x, y: 74, width: w, height: 26)
            x += w + 6
        }
    }

    @objc private func pauseResume() { FocusTimer.shared.isPaused ? FocusTimer.shared.resume() : FocusTimer.shared.pause() }
    @objc private func plusFive() { FocusTimer.shared.addMinutes(5) }
    @objc private func completeTodo() { FocusTimer.shared.completeTask() }
    @objc private func stop() { FocusTimer.shared.stop() }
}
