import Foundation

/// One suggested to-do from the scratchpad, tied to the lines it came from.
struct ScratchItem: Equatable {
    /// The line it came from, and any indented lines under it (its checklist).
    var line: Int
    var childLines: [Int] = []
    var source: String
    /// The open to-do this line already describes; it is updated rather than duplicated.
    var taskID: String?
    var title: String
    var projectID: String?
    var areaID: String?
    var stage: Stage = .todo
    var priority: Priority = .none
    var estimate: Int = 0
    var start: Date?
    var evening = false
    var deadline: Date?
    var waitingOn: String?
    var person: String?
    var tags: [String] = []
    var checklist: [String] = []
    var isIdea = false
    var include = true
    /// Why a line is left out by default ("Looks like a question").
    var note: String?
}

/// The scratchpad: dump work thoughts in any shape, then turn them into to-dos.
/// Each line becomes one suggestion; headings and "Label:" lines set the project
/// for the lines under them, and indented lines become the checklist.
enum Scratchpad {
    private static var store: TaskStore { .shared }

    /// Lines already turned into to-dos end with a link back to the to-do.
    static let doneMarker = "](things4:///show?id="

    struct Result {
        var items: [ScratchItem]
        var usedAI: Bool
        var problem: String?
    }

    @MainActor
    static func read(_ text: String) async -> Result {
        let offline = self.offline(text)
        guard DayPlanner.aiUsable, !offline.isEmpty else { return Result(items: offline, usedAI: false, problem: nil) }
        do {
            let reply = try await AIClient.complete(system: systemPrompt(), messages: [AIMessage(role: "user", content: numbered(text))], maxTokens: 2400)
            if let object = AIJSON.object(from: reply) {
                let items = parse(object, text: text)
                if !items.isEmpty { return Result(items: items, usedAI: true, problem: nil) }
            }
            return Result(items: offline, usedAI: false, problem: "The model's answer could not be read, so this was read on your Mac.")
        } catch {
            return Result(items: offline, usedAI: false, problem: error.localizedDescription + " Read on your Mac instead.")
        }
    }

    // MARK: - Lines

    struct Line {
        var index: Int
        var raw: String
        var indent: Int
        /// The text with list markers removed.
        var content: String
        var isHeading: Bool
        var isDone: Bool
    }

    static func lines(_ text: String) -> [Line] {
        var inFence = false
        return text.components(separatedBy: "\n").enumerated().compactMap { index, raw in
            let trimmed = raw.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") { inFence.toggle(); return nil }
            guard !inFence, !trimmed.isEmpty, !trimmed.allSatisfy({ "-*_=".contains($0) }) else { return nil }
            var indent = 0
            for character in raw {
                if character == " " { indent += 1 } else if character == "\t" { indent += 4 } else { break }
            }
            var content = trimmed
            let isHeading = content.hasPrefix("#")
            if isHeading { content = content.drop { $0 == "#" }.trimmingCharacters(in: .whitespaces) }
            let checked = content.range(of: #"^[-*+]\s+\[[xX]\]"#, options: .regularExpression) != nil
            for pattern in [#"^[-*+•]\s+\[[ xX]?\]\s*"#, #"^\[[ xX]?\]\s*"#, #"^[-*+•]\s+"#, #"^\d+[.)]\s+"#, #"^(todo|to do|action|ai)\s*[:\-]\s*"#] {
                if let range = content.range(of: pattern, options: [.regularExpression, .caseInsensitive]) { content.removeSubrange(range) }
            }
            let done = checked || content.hasPrefix("~~") || content.contains(doneMarker)
            return Line(index: index, raw: raw, indent: indent, content: content.trimmingCharacters(in: .whitespaces), isHeading: isHeading, isDone: done)
        }
    }

    /// Lines still waiting to be turned into to-dos (not headings, not done).
    static func openLineCount(_ text: String) -> Int {
        lines(text).filter { !$0.isDone && !$0.isHeading && !($0.indent == 0 && $0.content.hasSuffix(":")) && $0.indent < 2 }.count
    }

    // MARK: - Offline reader

    private static func replacing(_ text: String, _ pattern: String, with template: String = "") -> String {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return text }
        return regex.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: template)
    }

    private static func firstMatch(_ text: String, _ pattern: String, caseSensitive: Bool = false) -> [String]? {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: caseSensitive ? [] : [.caseInsensitive]),
              let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
        return (0..<match.numberOfRanges).map { Range(match.range(at: $0), in: text).map { String(text[$0]) } ?? "" }
    }

    /// Words that look like names but aren't people.
    private static let notNames: Set<String> = [
        "i", "me", "the", "a", "an", "it", "this", "that", "them", "everyone", "team", "monday", "tuesday", "wednesday", "thursday",
        "friday", "saturday", "sunday", "today", "tomorrow", "tonight", "next", "january", "february", "march", "april", "may", "june",
        "july", "august", "september", "october", "november", "december", "slack", "email", "jira", "linear", "notion", "github", "eod", "asap"
    ]

    private static func isName(_ word: String) -> Bool {
        guard let first = word.first, first.isUppercase, word.count > 1 else { return false }
        let lower = word.lowercased()
        if notNames.contains(lower) { return false }
        // Product names that are also projects or areas aren't people.
        let known = store.openProjects.flatMap { DayPlanner.tokens($0.title) } + store.areas.flatMap { DayPlanner.tokens($0.title) }
        return !known.contains(lower)
    }

    /// The project or area a heading or "Label:" names, if it matches one.
    static func container(named name: String) -> (projectID: String?, areaID: String?)? {
        let key = name.trimmingCharacters(in: CharacterSet.whitespaces.union(CharacterSet(charactersIn: ":")))
        if let project = store.openProjects.first(where: { $0.title.caseInsensitiveCompare(key) == .orderedSame }) { return (project.id, project.areaID) }
        if let area = store.areas.first(where: { $0.title.caseInsensitiveCompare(key) == .orderedSame }) { return (nil, area.id) }
        let said = DayPlanner.tokens(key)
        guard !said.isEmpty else { return nil }
        if let project = store.openProjects.first(where: { let own = DayPlanner.tokens($0.title); return !own.isEmpty && (own.isSubset(of: said) || said.isSubset(of: own)) }) {
            return (project.id, project.areaID)
        }
        return nil
    }

    static func offline(_ text: String, now: Date = Date()) -> [ScratchItem] {
        let candidates = store.tasks.filter { $0.isTodo && $0.isOpen }
        var items: [ScratchItem] = []
        var used: Set<String> = []
        var context: (projectID: String?, areaID: String?)?
        var parentIndent: Int?

        for line in lines(text) {
            // Headings and short "Label:" lines set where the lines under them go.
            let isLabel = line.indent == 0 && line.content.hasSuffix(":") && line.content.split(separator: " ").count <= 5
            if line.isHeading || isLabel {
                context = container(named: line.content)
                parentIndent = nil
                continue
            }
            if line.isDone { parentIndent = nil; continue }
            // Indented under a suggestion: a checklist step.
            if let parent = parentIndent, line.indent > parent, !items.isEmpty {
                items[items.count - 1].checklist.append(clean(line.content))
                items[items.count - 1].childLines.append(line.index)
                continue
            }
            var item = read(line: line.content, now: now)
            item.line = line.index
            item.source = line.raw
            if item.title.isEmpty { continue }
            parentIndent = line.indent
            if let context {
                item.projectID = context.projectID
                item.areaID = context.areaID
            } else if let match = container(forTitle: item.title) {
                item.projectID = match.projectID
                item.areaID = match.areaID
            }
            if !item.isIdea, let existing = DayPlanner.match(item.title, among: candidates, excluding: used), tokensClose(existing.title, item.title) {
                used.insert(existing.id)
                item.taskID = existing.id
                item.title = existing.title
            }
            items.append(item)
        }
        return items
    }

    /// Only treat a line as an existing to-do when it says nearly the same thing.
    private static func tokensClose(_ a: String, _ b: String) -> Bool {
        let x = DayPlanner.tokens(a), y = DayPlanner.tokens(b)
        guard !x.isEmpty, !y.isEmpty else { return false }
        return Double(x.intersection(y).count) / Double(max(x.count, y.count)) >= 0.6
    }

    /// The project a line mentions by name, e.g. "Metabase: add the funnel chart" or "...in Metabase".
    private static func container(forTitle title: String) -> (projectID: String?, areaID: String?)? {
        let said = DayPlanner.tokens(title)
        guard let project = store.openProjects.first(where: { let own = DayPlanner.tokens($0.title); return !own.isEmpty && own.isSubset(of: said) && said.count > own.count })
        else { return nil }
        return (project.id, project.areaID)
    }

    /// Reads one line: what to do, for whom, by when, how urgent.
    static func read(line: String, now: Date = Date()) -> ScratchItem {
        var text = line
        var item = ScratchItem(line: 0, source: line, title: "")

        if let range = text.range(of: #"^idea\s*:\s*"#, options: [.regularExpression, .caseInsensitive]) {
            text.removeSubrange(range)
            item.isIdea = true
        }

        // #tags and @people.
        if let regex = try? NSRegularExpression(pattern: #"(?:^|\s)#([\p{L}\d][\p{L}\d_-]*)"#) {
            for match in regex.matches(in: text, range: NSRange(text.startIndex..., in: text)).reversed() {
                if let range = Range(match.range(at: 1), in: text) { item.tags.insert(String(text[range]), at: 0) }
                if let whole = Range(match.range, in: text) { text.replaceSubrange(whole, with: "") }
            }
        }
        if let parts = firstMatch(text, #"@([\p{L}][\p{L}'-]*)"#) {
            item.person = parts[1]
            text = replacing(text, #"@([\p{L}][\p{L}'-]*)"#, with: "$1")
        }

        // Priority marks: "!!", "(p1)", "urgent".
        if let parts = firstMatch(text, #"(?:^|\s)(!{1,3})(?=\s|$)"#) {
            item.priority = parts[1].count >= 2 ? .urgent : .high
            text = replacing(text, #"(?:^|\s)!{1,3}(?=\s|$)"#)
        } else if text.hasSuffix("!") {
            item.priority = .high
        }
        if let parts = firstMatch(text, #"\(?\bp([0-3])\b\)?"#) {
            item.priority = [.urgent, .high, .medium, .low][Int(parts[1]) ?? 2]
            text = replacing(text, #"\(?\bp[0-3]\b\)?"#)
        }
        if item.priority == .none {
            let spoken = DayPlanner.priority(in: text)
            // "need to" is how half of any work list is written; only strong words count here.
            item.priority = spoken == .high && !text.lowercased().contains("important") && !text.lowercased().contains("priority") ? .none : spoken
        }

        // Estimates: "30m", "2h", "about an hour".
        if let parts = firstMatch(text, #"(?:^|\s)\(?~?(\d+(?:\.\d+)?)\s*(h|hr|hrs|m|min|mins)\)?(?=\s|$|,)"#) {
            let value = Double(parts[1]) ?? 0
            item.estimate = Int((parts[2].hasPrefix("h") ? value * 60 : value).rounded())
            text = replacing(text, #"(?:^|\s)\(?~?\d+(?:\.\d+)?\s*(h|hr|hrs|m|min|mins)\)?(?=\s|$|,)"#)
        } else {
            item.estimate = DayPlanner.estimate(in: text)
        }

        // Status.
        let lower = text.lowercased()
        if lower.range(of: #"\b(wip|in progress|started|working on|halfway)\b"#, options: .regularExpression) != nil {
            item.stage = .progress
            text = replacing(text, #"\s*[\(\[]?\b(wip|in progress|started|halfway)\b[\)\]]?\s*[:\-–]?"#, with: " ")
            text = replacing(text, #"^\s*(i'm |i am )?working on\s+"#)
        } else if lower.range(of: #"\b(someday|backlog|later maybe|not now|low prio)\b"#, options: .regularExpression) != nil {
            item.stage = .backlog
            text = replacing(text, #"\s*[\(\[]?\b(someday|backlog|later maybe|not now|low prio)\b[\)\]]?"#)
        }

        // Waiting on someone: "waiting on Sam for the keys", "blocked by legal", "Sam to send the deck".
        if let parts = firstMatch(text, #"[\(\[]?(?i:\b(?:waiting\s+(?:on|for)|blocked\s+(?:on|by)|pending))\s+([\p{L}][\p{L}'-]*(?:\s+(?:(?i:team)|[\p{Lu}][\p{L}'-]*))?)[\)\]]?"#, caseSensitive: true) {
            item.stage = .waiting
            let who = parts[1].prefix(1).uppercased() + parts[1].dropFirst()
            item.waitingOn = who
            var rest = text
            if let range = rest.range(of: parts[0]) { rest.replaceSubrange(range, with: " ") }
            rest = replacing(rest, #"[\s,\-–]+$"#)
            rest = replacing(rest, #"^\s*(?:for|to)\s+"#)
            // "waiting on Henry for PowerBI access" → "PowerBI access from Henry"; a bare "waiting on Legal" keeps its words.
            if clean(rest).isEmpty { text = "Waiting on " + who } else { text = rest.trimmingCharacters(in: .whitespaces) + " from " + who }
        } else if let parts = firstMatch(text, #"^([\p{Lu}][\p{L}'-]+)\s+(?:to|will|should|needs to|owes me|is going to|said (?:he|she|they)'d)\s+(.+)$"#, caseSensitive: true),
                  isName(parts[1]) {
            item.stage = .waiting
            item.waitingOn = parts[1]
        }

        // Someone it's for: "ask Sam about…", "send Feyikemi the report", "sync with Ana".
        if item.person == nil, item.waitingOn == nil,
           let parts = firstMatch(text, #"(?i:\b(?:ask|tell|ping|email|message|dm|call|remind|chase|nudge|send|update|show|share with|sync with|meet with|check with|follow up with|reply to|get back to|for))\s+([\p{Lu}][\p{L}'-]+)"#, caseSensitive: true),
           isName(parts[1]) {
            item.person = parts[1]
        }

        // Dates: "by Friday" is a deadline; "today", "tomorrow", "Monday" are when to start.
        let calendar = Calendar.current
        if lower.range(of: #"\b(eod|end of day|by today|due today)\b"#, options: .regularExpression) != nil {
            item.deadline = now.startOfDay
            text = replacing(text, #"\s*\b(by\s+)?(eod|end of (the )?day|today|due today)\b"#)
        }
        if let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.date.rawValue),
           let match = detector.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
           let date = match.date, let range = Range(match.range, in: text) {
            let before = text[..<range.lowerBound].lowercased()
            let isDeadline = before.range(of: #"\b(by|due|before|until|deadline)\s*:?\s*$"#, options: .regularExpression) != nil
            let day = calendar.startOfDay(for: date)
            if isDeadline { item.deadline = day } else if item.deadline == nil || day != item.deadline { item.start = day }
            let phrase = String(text[range])
            if phrase.lowercased().contains("tonight") || phrase.lowercased().contains("this evening") { item.evening = true }
            text.removeSubrange(range)
            text = replacing(text, #"\s*\b(by|due|before|until|deadline|on)\s*:?\s*$"#)
            text = replacing(text, #"\s*\b(by|due|before|until|on)\s+(?=[,.;)]|$)"#)
        }
        if item.start == nil, lower.range(of: #"\b(today|this morning|this afternoon)\b"#, options: .regularExpression) != nil, item.deadline == nil {
            item.start = now.startOfDay
        }

        // Questions and long prose are kept but left unticked.
        let cleaned = clean(text)
        if cleaned.hasSuffix("?") { item.include = false; item.note = "A question" }
        else if cleaned.count > 140 { item.include = false; item.note = "Reads like a note" }
        item.title = cleaned
        return item
    }

    /// Tidies a line into a to-do title: no filler, no stray punctuation, capitalised.
    static func clean(_ text: String) -> String {
        var title = text.replacingOccurrences(of: "  ", with: " ")
        title = replacing(title, #"\s*(->|→|=>)\s*$"#)
        title = DayPlanner.title(from: title)
        title = title.trimmingCharacters(in: CharacterSet.whitespaces.union(CharacterSet(charactersIn: ",;:-–()[]")))
        while title.contains("  ") { title = title.replacingOccurrences(of: "  ", with: " ") }
        if title.hasSuffix(".") && !title.hasSuffix("..") { title.removeLast() }
        guard let first = title.first else { return "" }
        return first.uppercased() + title.dropFirst()
    }

    // MARK: - Model

    static func numbered(_ text: String) -> String {
        text.components(separatedBy: "\n").enumerated().map { "\($0.offset): \($0.element)" }.joined(separator: "\n")
    }

    static func systemPrompt() -> String {
        let open = store.tasks.filter { $0.isTodo && $0.isOpen }.sorted { $0.modifiedAt > $1.modifiedAt }.prefix(160)
        let list = open.map { "\($0.id) | \($0.title)" + ($0.projectID.flatMap { store.task($0)?.title }.map { " [\($0)]" } ?? "") }.joined(separator: "\n")
        let projects = store.openProjects.map(\.title).joined(separator: ", ")
        let people = store.people.map(\.name).joined(separator: ", ")
        return """
        The user keeps a work scratchpad: rough notes, half sentences, pasted messages. Turn it into clear to-dos. \
        Today is \(AIContext.todayDate()). Lines are numbered "n: text".

        Their open to-dos (id | title [project]):
        \(list.isEmpty ? "(none)" : list)

        Their projects: \(projects.isEmpty ? "(none)" : projects)
        People they work with: \(people.isEmpty ? "(none yet)" : people)

        Return ONLY a JSON object, no prose and no markdown fences:
        {"items":[{"line":0,"lines":[0],"id":null,"title":"Verb-first, specific next action","project":null,"state":"todo",\
        "priority":"none","start":null,"deadline":null,"estimate_minutes":null,"waiting_on":null,"person":null,"checklist":[],"idea":false}]}

        Rules:
        - One item per action. line is the line it came from; lines lists every line it used (including indented sub-points).
        - Skip headings, context, and lines already struck through or ending in a things4 link.
        - Titles start with a verb and say the concrete next step ("Send Feyikemi the staging checklist", not "staging checklist").
        - A line that is really several steps or a vague project becomes one item with those steps in checklist.
        - id: the open to-do this line clearly means, else null. Don't create duplicates of open to-dos.
        - project: an exact project name from the list when the line or its heading belongs to one, else null.
        - state: todo, in-progress (they've started), waiting (someone else has to act first; set waiting_on to who), or backlog (someday).
        - person: who the action is for or with, when a person is named.
        - priority from their words or marks (!!, urgent, asap, p1): urgent|high|medium|low|none.
        - start/deadline: YYYY-MM-DD. "by Friday" is a deadline; "Friday" or "tomorrow" alone is a start date.
        - idea: true for things they might do one day rather than actions ("idea: …", "what if we…").
        - Never invent work they didn't write.
        """
    }

    static func parse(_ object: [String: Any], text: String) -> [ScratchItem] {
        let raw = (object["items"] as? [[String: Any]]) ?? []
        let sourceLines = text.components(separatedBy: "\n")
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        var used: Set<String> = []
        return raw.compactMap { entry in
            let line = (entry["line"] as? Int) ?? (entry["line"] as? Double).map { Int($0) } ?? -1
            guard line >= 0, line < sourceLines.count else { return nil }
            let existing = (entry["id"] as? String).flatMap { store.task($0) }.flatMap { $0.isTodo && $0.isOpen && !used.contains($0.id) ? $0 : nil }
            let title = existing?.title ?? (entry["title"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !title.isEmpty else { return nil }
            if let existing { used.insert(existing.id) }
            var item = ScratchItem(line: line, source: sourceLines[line], taskID: existing?.id, title: title)
            let all = ((entry["lines"] as? [Any]) ?? []).compactMap { ($0 as? Int) ?? ($0 as? Double).map { Int($0) } }
            item.childLines = all.filter { $0 != line && $0 >= 0 && $0 < sourceLines.count }
            if let name = entry["project"] as? String, let project = store.openProjects.first(where: { $0.title.caseInsensitiveCompare(name) == .orderedSame }) {
                item.projectID = project.id
                item.areaID = project.areaID
            }
            item.stage = (entry["state"] as? String).flatMap(Flow.named)?.stage ?? .todo
            item.priority = (entry["priority"] as? String).flatMap(Priority.named) ?? .none
            item.start = (entry["start"] as? String).flatMap { formatter.date(from: $0) }
            item.deadline = (entry["deadline"] as? String).flatMap { formatter.date(from: $0) }
            item.estimate = (entry["estimate_minutes"] as? Int) ?? (entry["estimate_minutes"] as? Double).map { Int($0) } ?? 0
            item.waitingOn = (entry["waiting_on"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            if item.waitingOn != nil { item.stage = .waiting }
            item.person = (entry["person"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            item.checklist = ((entry["checklist"] as? [Any]) ?? []).compactMap { $0 as? String }.filter { !$0.isEmpty }
            item.isIdea = entry["idea"] as? Bool ?? false
            return item
        }
    }

    // MARK: - Applying

    /// Creates or updates the to-dos and strikes their lines through with a link to each.
    /// One undo takes both back.
    @discardableResult
    static func apply(_ items: [ScratchItem], to text: String) -> [String] {
        var ids: [String] = []
        var lines = text.components(separatedBy: "\n")
        store.batch("Turn into Tasks") {
            for item in items where item.include {
                let title = item.title.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !title.isEmpty else { continue }
                let id: String
                if item.isIdea {
                    let notes = item.checklist.map { "- [ ] " + $0 }.joined(separator: "\n")
                    id = store.createIdea(title: title, notes: notes, areaID: item.areaID).id
                } else {
                    if let existing = item.taskID.flatMap({ store.task($0) }) {
                        id = existing.id
                        if let projectID = item.projectID, existing.projectID == nil { store.move(id, toProject: projectID, areaID: item.areaID) }
                    } else {
                        let project = item.projectID.flatMap { store.task($0) }
                        id = store.createTask(title: title, bucket: .anytime, projectID: project?.id, areaID: project?.areaID ?? item.areaID).id
                    }
                    if let start = item.start {
                        store.setBucket(id, bucket: .scheduled, date: start)
                        if item.evening && start.isToday { store.setEvening(id, true) }
                    } else if item.stage == .backlog {
                        store.setBucket(id, bucket: .someday)
                    }
                    if let deadline = item.deadline { store.setDeadline(id, date: deadline) }
                    if item.priority != .none { store.setPriority(id, item.priority) }
                    if item.estimate > 0 { store.setEstimate(id, minutes: item.estimate) }
                    switch item.stage {
                    case .waiting: store.setWaiting(id, on: item.waitingOn)
                    case .progress, .backlog: store.setStage(id, item.stage)
                    case .todo: break
                    }
                    if let person = item.person { store.setPerson(id, person) }
                    for step in item.checklist { store.addChecklistItem(id, title: step) }
                }
                if !item.tags.isEmpty {
                    store.setTags(id, (store.task(id)?.tags ?? []) + item.tags)
                    item.tags.forEach(store.addTagName)
                }
                ids.append(id)
                strike(&lines, item.line, link: (store.task(id)?.title ?? title, id))
                for child in item.childLines { strike(&lines, child, link: nil) }
            }
            store.setScratchpad(lines.joined(separator: "\n"), undoable: true)
        }
        return ids
    }

    /// "- send the deck" → "- ~~send the deck~~ → [Send the deck](things4:///show?id=…)".
    static func strike(_ lines: inout [String], _ index: Int, link: (title: String, id: String)?) {
        guard index >= 0, index < lines.count else { return }
        let line = lines[index]
        guard !line.contains(doneMarker), !line.trimmingCharacters(in: .whitespaces).hasPrefix("~~") else { return }
        // Keep the indent and the bullet; drop an empty checkbox, since the line is now done.
        let indent = String(line.prefix { $0 == " " || $0 == "\t" })
        var rest = Substring(line.dropFirst(indent.count))
        var marker = ""
        if let range = rest.range(of: #"^([-*+•]|\d+[.)])\s+"#, options: .regularExpression) {
            marker = String(rest[range])
            rest = rest[range.upperBound...]
        }
        if let box = rest.range(of: #"^\[ ?\]\s*"#, options: .regularExpression) { rest = rest[box.upperBound...] }
        let body = rest.trimmingCharacters(in: .whitespaces)
        guard !body.isEmpty else { return }
        var out = indent + marker + "~~" + body + "~~"
        if let link {
            let safe = link.title.replacingOccurrences(of: "]", with: ")").replacingOccurrences(of: "[", with: "(")
            out += " → [" + safe + "](things4:///show?id=" + link.id + ")"
        }
        lines[index] = out
    }
}
