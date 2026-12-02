import AppKit

enum PeopleActions {
    private static var store: TaskStore { .shared }

    /// The next calendar event in the coming week with this person in its title or guest list.
    static func nextMeeting(with name: String) -> CalendarService.Event? {
        let first = name.split(separator: " ").first.map(String.init)?.lowercased() ?? name.lowercased()
        guard first.count > 1 else { return nil }
        let now = Date()
        for offset in 0..<8 {
            let events = CalendarService.shared.events(on: now.startOfDay.addingDays(offset))
            if let event = events.first(where: { event in
                guard !event.isAllDay, event.end > now else { return false }
                let words = Set((event.title + " " + event.attendees.joined(separator: " ")).lowercased()
                    .components(separatedBy: CharacterSet.letters.inverted))
                return words.contains(first)
            }) { return event }
        }
        return nil
    }

    /// A 1:1 agenda in Markdown: what you owe them, then what you're waiting on.
    static func agenda(for person: TaskStore.Person) -> String {
        func line(_ task: TaskItem, waiting: Bool) -> String {
            var extras: [String] = []
            if let project = task.projectID.flatMap({ store.task($0)?.title }) { extras.append(project) }
            if let deadline = task.deadline { extras.append("due " + Format.relativeDay(deadline)) }
            if task.stage == .progress { extras.append("in progress") }
            if waiting { let days = store.waitingDays(task); if days > 0 { extras.append("\(days) day\(days == 1 ? "" : "s")") } }
            return "- " + task.title + (extras.isEmpty ? "" : " (" + extras.joined(separator: ", ") + ")")
        }
        var text = "## \(person.name)\n"
        if !person.owed.isEmpty { text += "\nFrom me\n" + person.owed.map { line($0, waiting: false) }.joined(separator: "\n") + "\n" }
        if !person.waiting.isEmpty { text += "\nFrom \(person.name)\n" + person.waiting.map { line($0, waiting: true) }.joined(separator: "\n") + "\n" }
        return text
    }

    static func copyAgenda(_ person: TaskStore.Person) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(agenda(for: person), forType: .string)
    }
}

/// A person's heading in People: initials, name, what's open each way, their next meeting,
/// and actions to copy a 1:1 agenda or follow up on old waits.
final class PersonHeaderView: FlippedView {
    private let person: TaskStore.Person
    private let nameLabel = NSTextField.label("", font: Fonts.semibold(15), color: Theme.text)
    private let detailLabel = NSTextField.label("", font: Fonts.regular(12), color: Theme.secondary)
    private let agendaButton = FlatButton(title: "Copy Agenda", symbol: "doc.on.doc", color: Theme.secondary, fontSize: 12)
    private let followButton = FlatButton(title: "", symbol: "arrow.uturn.forward", color: Theme.secondary, fontSize: 12)
    private var copiedTimer: Timer?
    /// Waits this old get a follow-up offer.
    static let nudgeAfterDays = 3

    init(person: TaskStore.Person) {
        self.person = person
        super.init(frame: .zero)
        nameLabel.stringValue = person.name
        var parts: [String] = []
        if !person.owed.isEmpty { parts.append("\(person.owed.count) for them") }
        if !person.waiting.isEmpty { parts.append("\(person.waiting.count) waiting on them") }
        if let meeting = PeopleActions.nextMeeting(with: person.name) {
            let time = DateFormatter.localizedString(from: meeting.start, dateStyle: .none, timeStyle: .short)
            parts.append("Meeting " + (meeting.start.isToday ? "today" : Format.relativeDay(meeting.start)) + " at " + time)
        }
        detailLabel.stringValue = parts.joined(separator: ", ")
        detailLabel.lineBreakMode = .byTruncatingTail
        agendaButton.target = self
        agendaButton.action = #selector(copyAgenda)
        agendaButton.toolTip = "Copies everything open with \(person.name) as a list for your next 1:1"
        let stale = staleWaits
        followButton.title = "Follow Up (\(stale.count))"
        followButton.isHidden = stale.isEmpty
        followButton.target = self
        followButton.action = #selector(followUp)
        followButton.toolTip = "Adds a follow-up to Today for each wait older than \(Self.nudgeAfterDays) days"
        [nameLabel, detailLabel, agendaButton, followButton].forEach(addSubview)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    private var staleWaits: [TaskItem] {
        person.waiting.filter { TaskStore.shared.waitingDays($0) >= Self.nudgeAfterDays }
    }

    private var initials: String {
        let words = person.name.split(separator: " ").prefix(2)
        return words.compactMap(\.first).map { String($0).uppercased() }.joined()
    }

    override func layout() {
        super.layout()
        let width = bounds.width
        var right = width
        for button in [agendaButton, followButton] where !button.isHidden {
            let w = ceil(button.intrinsicContentSize.width)
            right -= w
            button.frame = NSRect(x: right, y: 14, width: w, height: 22)
            right -= 16
        }
        nameLabel.frame = NSRect(x: 40, y: 8, width: max(60, right - 44), height: 20)
        detailLabel.frame = NSRect(x: 40, y: 28, width: max(60, right - 44), height: 16)
    }

    override func draw(_ dirtyRect: NSRect) {
        let circle = NSRect(x: 0, y: 11, width: 28, height: 28)
        Theme.projectColor(for: person.name.lowercased()).withAlphaComponent(0.18).setFill()
        NSBezierPath(ovalIn: circle).fill()
        let attributes: [NSAttributedString.Key: Any] = [.font: Fonts.semibold(11.5), .foregroundColor: Theme.projectColor(for: person.name.lowercased())]
        let size = (initials as NSString).size(withAttributes: attributes)
        (initials as NSString).draw(at: NSPoint(x: circle.midX - size.width / 2, y: circle.midY - size.height / 2), withAttributes: attributes)
        Theme.separator.setFill()
        NSRect(x: 0, y: bounds.height - 1, width: bounds.width, height: 1).fill()
    }

    @objc private func copyAgenda() {
        PeopleActions.copyAgenda(person)
        agendaButton.title = "Copied"
        needsLayout = true
        copiedTimer?.invalidate()
        copiedTimer = Timer.scheduledTimer(withTimeInterval: 1.6, repeats: false) { [weak self] _ in
            self?.agendaButton.title = "Copy Agenda"
            self?.needsLayout = true
        }
    }

    @objc private func followUp() {
        let waits = staleWaits
        TaskStore.shared.batch("Follow Up") { waits.forEach { TaskStore.shared.followUp($0.id) } }
    }
}
