import AppKit

/// The automation layer other apps and AI agents use to talk to Things 4. Three
/// front doors share these commands:
///  • the URL scheme `things4:///add?title=…`, with Things 3's commands and parameter names
///  • a local HTTP API on 127.0.0.1 (APIServer), JSON in and out, bearer token in api.json
///  • `Things4 --mcp`, an MCP server for agents, and `Things4 --cli` (AgentBridge)
/// Parameter names are Things 3's kebab-case ("checklist-items"); snake_case works too.
enum ThingsAPI {
    struct Failure: Error {
        let message: String
        var status = 400
        init(_ message: String, status: Int = 400) { self.message = message; self.status = status }
    }

    typealias Params = [String: Any]

    static var version: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.1.0" }

    // MARK: - Parameters

    /// "append_notes" and "appendNotes" both become "append-notes".
    static func normalize(_ params: Params) -> Params {
        var out: Params = [:]
        for (key, value) in params {
            var name = ""
            for character in key {
                if character == "_" { name.append("-") }
                else if character.isUppercase { name.append("-"); name.append(Character(character.lowercased())) }
                else { name.append(character) }
            }
            out[name] = value
        }
        for (alias, canonical) in ["checklist": "checklist-items", "todos": "to-dos", "items": "to-dos", "project": "list",
                                   "project-id": "list-id", "tag": "tags", "due": "deadline", "remind": "reminder",
                                   "append-checklist": "append-checklist-items", "prepend-checklist": "prepend-checklist-items"]
        where out[canonical] == nil && out[alias] != nil {
            out[canonical] = out[alias]
        }
        return out
    }

    static func string(_ params: Params, _ key: String) -> String? {
        switch params[key] {
        case let value as String: return value
        case let value as NSNumber: return value.stringValue
        default: return nil
        }
    }

    static func bool(_ params: Params, _ key: String) -> Bool? {
        switch params[key] {
        case let value as Bool: return value
        case let value as NSNumber: return value.boolValue
        case let value as String: return ["true", "yes", "1"].contains(value.lowercased()) ? true : (["false", "no", "0"].contains(value.lowercased()) ? false : nil)
        default: return nil
        }
    }

    /// An array, or a string split on newlines (or commas, for tags).
    static func strings(_ params: Params, _ key: String, commas: Bool = false) -> [String]? {
        let raw: [String]
        switch params[key] {
        case let value as [Any]: raw = value.compactMap { ($0 as? String) ?? (($0 as? [String: Any])?["title"] as? String) }
        case let value as String: raw = value.components(separatedBy: commas ? CharacterSet(charactersIn: ",\n") : .newlines)
        default: return nil
        }
        return raw.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }

    // MARK: - Dates

    private static func dayFormatter() -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }

    static func day(_ date: Date?) -> String? { date.map { dayFormatter().string(from: $0) } }
    static func timestamp(_ date: Date?) -> String? {
        date.map { ISO8601DateFormatter.string(from: $0, timeZone: .current, formatOptions: [.withInternetDateTime]) }
    }

    /// "2026-11-20@14:30" (Things 3), "2026-11-20 14:30", or full ISO 8601.
    static func dateTime(_ raw: String) -> Date? {
        let text = raw.trimmingCharacters(in: .whitespaces)
        if let date = ISO8601DateFormatter().date(from: text) { return date }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        for format in ["yyyy-MM-dd'@'HH:mm", "yyyy-MM-dd HH:mm", "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd'T'HH:mm:ss"] {
            formatter.dateFormat = format
            if let date = formatter.date(from: text) { return date }
        }
        if let at = text.firstIndex(of: "@"), let time = WhenPicker.parseTime(String(text[text.index(after: at)...])) {
            let dayPart = String(text[..<at])
            let base: Date?
            switch WhenPicker.parse(dayPart) {
            case .date(let d)?: base = d
            case .today?, .evening?: base = Date().startOfDay
            default: base = dayFormatter().date(from: dayPart)
            }
            if let base { return TaskStore.combine(day: base, timeOf: time) }
        }
        return nil
    }

    static func when(_ raw: String) throws -> WhenPicker.Choice {
        let text = raw.trimmingCharacters(in: .whitespaces)
        if let at = dateTime(text) { return .reminder(at) }
        if let day = dayFormatter().date(from: text) { return .date(day) }
        if let choice = WhenPicker.parse(text) { return choice }
        throw Failure("Couldn't understand when “\(raw)”. Use today, tomorrow, evening, anytime, someday, a date (2026-11-20, friday, in 3 days) or a date and time (tomorrow 9am, 2026-11-20@14:30).")
    }

    static func deadline(_ raw: String) throws -> Date? {
        let text = raw.trimmingCharacters(in: .whitespaces)
        if text.isEmpty { return nil }
        if let day = dayFormatter().date(from: text) { return day }
        if let at = dateTime(text) { return at.startOfDay }
        switch WhenPicker.parse(text, mode: .deadline) {
        case .date(let d)?: return d
        case .today?, .evening?: return Date().startOfDay
        default: throw Failure("Couldn't understand deadline “\(raw)”. Use a date like 2026-11-20, friday or in 2 weeks.")
        }
    }

    static func reminder(_ raw: String) throws -> Date? {
        let text = raw.trimmingCharacters(in: .whitespaces)
        if text.isEmpty { return nil }
        if let at = dateTime(text) ?? RemindPicker.parse(text) { return at }
        throw Failure("Couldn't understand reminder “\(raw)”. Use a time like 3pm, tomorrow 9am, in 20 min or 2026-11-20@14:30.")
    }

    // MARK: - Lookups

    private static var store: TaskStore { TaskStore.shared }

    /// A project or area, by id or (case-insensitive) title.
    /// With `create`, a missing name becomes a new project (inside `area`, made if needed).
    static func container(id: String?, name: String?, create: Bool = false, area: String? = nil) throws -> (projectID: String?, areaID: String?)? {
        if let id, !id.isEmpty {
            if let project = store.task(id), project.isProject { return (project.id, project.areaID) }
            if let area = store.area(id) { return (nil, area.id) }
            throw Failure("No project or area has the id \(id).", status: 404)
        }
        guard let name = name?.trimmingCharacters(in: .whitespaces), !name.isEmpty else { return nil }
        if let builtin = BuiltinList(rawValue: name.lowercased()), builtin == .inbox { return nil }
        if let project = store.tasks.first(where: { $0.isProject && $0.isOpen && $0.title.caseInsensitiveCompare(name) == .orderedSame }) {
            return (project.id, project.areaID)
        }
        if let area = store.areas.first(where: { $0.title.caseInsensitiveCompare(name) == .orderedSame }) { return (nil, area.id) }
        guard create else {
            throw Failure("No project or area is called “\(name)”. Create it with add-project, or leave list empty for the Inbox.", status: 404)
        }
        let areaID = try self.area(area, create: true)
        return (store.createProject(title: name, areaID: areaID).id, areaID)
    }

    /// An area by id or title; with `create`, a missing title becomes a new area.
    static func area(_ key: String?, create: Bool) throws -> String? {
        guard let key = key?.trimmingCharacters(in: .whitespaces), !key.isEmpty else { return nil }
        if let area = store.area(key) ?? store.areas.first(where: { $0.title.caseInsensitiveCompare(key) == .orderedSame }) { return area.id }
        if store.task(key)?.isProject == true { throw Failure("area must be an area, not a project.") }
        guard create else { throw Failure("No area is called “\(key)”.", status: 404) }
        return store.createArea(title: key).id
    }

    // MARK: - Source

    /// Who asked for a to-do: an agent's name ("tutor", "claude-code"), from the
    /// `source` parameter or the X-Things-Source header. It becomes a tag so you
    /// can filter one agent's work, plus an "Added by" line in the notes.
    static func source(_ params: Params) -> String? {
        guard let raw = string(params, "source")?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty, raw.lowercased() != "none" else { return nil }
        return String(raw.prefix(40))
    }

    private static func addedBy(_ notes: String, _ source: String?) -> String {
        guard let source else { return notes }
        return notes + (notes.isEmpty ? "" : "\n\n") + "Added by \(source)"
    }

    private static func tagged(_ tags: [String], _ source: String?) -> [String] {
        guard let source, !tags.contains(where: { $0.caseInsensitiveCompare(source) == .orderedSame }) else { return tags }
        return tags + [source]
    }

    static func heading(id: String?, name: String?, projectID: String?, areaID: String?, create: Bool) -> String? {
        if let id, let heading = store.task(id), heading.isHeading { return heading.id }
        guard let name = name?.trimmingCharacters(in: .whitespaces), !name.isEmpty, projectID != nil || areaID != nil else { return nil }
        let headings = projectID.map { store.headings(of: $0) } ?? areaID.map { store.headings(inArea: $0) } ?? []
        if let heading = headings.first(where: { $0.title.caseInsensitiveCompare(name) == .orderedSame }) { return heading.id }
        return create ? store.createHeading(title: name, projectID: projectID, areaID: projectID == nil ? areaID : nil).id : nil
    }

    static func item(_ id: String) throws -> TaskItem {
        guard let task = store.task(id) else { throw Failure("No to-do or project has the id \(id).", status: 404) }
        return task
    }

    // MARK: - Commands

    /// `add`: one or more to-dos. Returns what was created.
    static func add(_ raw: Params) throws -> [TaskItem] {
        let params = normalize(raw)
        let titles = strings(params, "titles") ?? string(params, "title").map { [$0] } ?? []
        guard !titles.isEmpty, titles.contains(where: { !$0.isEmpty }) else { throw Failure("A to-do needs a title.") }
        let when = try string(params, "when").flatMap { $0.isEmpty ? nil : try Self.when($0) }
        let deadline = try string(params, "deadline").flatMap { try Self.deadline($0) }
        let reminder = try string(params, "reminder").flatMap { try Self.reminder($0) }
        let source = Self.source(params)
        let tags = kindTags(params, tagged(strings(params, "tags", commas: true) ?? [], source))
        let checklist = strings(params, "checklist-items") ?? []
        let notes = bool(params, "in-project") == true ? (string(params, "notes") ?? "") : addedBy(string(params, "notes") ?? "", source)
        let target = try container(id: string(params, "list-id"), name: string(params, "list"),
                                   create: bool(params, "create-list") != false, area: string(params, "area"))

        var created: [TaskItem] = []
        store.batch("Add To-Do") {
            let headingID = heading(id: string(params, "heading-id"), name: string(params, "heading"),
                                    projectID: target?.projectID, areaID: target?.areaID, create: true)
            for title in titles {
                let task = store.createTask(title: title, notes: notes, bucket: target == nil ? .inbox : .anytime,
                                            deadline: deadline, projectID: target?.projectID, areaID: target?.areaID,
                                            headingID: headingID, tags: tags, checklist: checklist)
                created.append(task)
            }
            let ids = created.map(\.id)
            for tag in tags { store.addTagName(tag) }
            when?.applyWhen(to: ids)
            if let reminder { for id in ids { store.setReminder(id, at: reminder) } }
            if let priority = string(params, "priority").flatMap(Priority.named) { ids.forEach { store.setPriority($0, priority) } }
            if let minutes = string(params, "estimate").flatMap(WorkflowMenus.parseMinutes) { ids.forEach { store.setEstimate($0, minutes: minutes) } }
            if let on = string(params, "waiting-on"), !on.isEmpty { ids.forEach { store.setWaiting($0, on: on) } }
            if let person = string(params, "person"), !person.isEmpty { ids.forEach { store.setPerson($0, person) } }
            if let agent = string(params, "agent"), !agent.isEmpty { ids.forEach { store.setAgent($0, agent) } }
            if let link = string(params, "link") ?? string(params, "source-url"), !link.isEmpty { ids.forEach { store.setLink($0, link) } }
            if let flow = string(params, "state").flatMap(Flow.named) { ids.forEach { store.setFlow($0, flow) } }
            if bool(params, "completed") == true { ids.forEach(store.toggleCompletion) }
            else if bool(params, "canceled") == true { ids.forEach(store.cancel) }
        }
        if reminder != nil { ReminderService.shared.requestAuthorization() }
        return created.compactMap { store.task($0.id) }
    }

    /// `add-project`: a project, optionally with to-dos (strings or objects) and headings.
    static func addProject(_ raw: Params) throws -> [TaskItem] {
        let params = normalize(raw)
        guard let title = string(params, "title"), !title.trimmingCharacters(in: .whitespaces).isEmpty else {
            throw Failure("A project needs a title.")
        }
        let when = try string(params, "when").flatMap { $0.isEmpty ? nil : try Self.when($0) }
        let deadline = try string(params, "deadline").flatMap { try Self.deadline($0) }
        let source = Self.source(params)
        let tags = tagged(strings(params, "tags", commas: true) ?? [], source)
        let areaID = try area(string(params, "area-id") ?? string(params, "area"), create: true)

        var todoParams: [Params] = []
        switch params["to-dos"] {
        case let list as [Any]:
            for entry in list {
                if let text = entry as? String { todoParams.append(["title": text]) }
                else if let object = entry as? [String: Any] {
                    // Things 3 JSON nests {type, attributes}.
                    let attributes = (object["attributes"] as? [String: Any]) ?? object
                    var item = normalize(attributes)
                    if (object["type"] as? String) == "heading" { item["is-heading"] = true }
                    todoParams.append(item)
                }
            }
        case let text as String:
            todoParams = text.components(separatedBy: .newlines).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }.map { ["title": $0] }
        default: break
        }

        var made: [String] = []
        var failure: Failure?
        store.batch("New Project") {
            let project = store.createProject(title: title, notes: addedBy(string(params, "notes") ?? "", source), areaID: areaID)
            made.append(project.id)
            if !tags.isEmpty { store.setTags(project.id, tags); tags.forEach(store.addTagName) }
            when?.applyWhen(to: [project.id])
            if let deadline { store.setDeadline(project.id, date: deadline) }
            var currentHeading: String?
            for var item in todoParams {
                if bool(item, "is-heading") == true {
                    currentHeading = string(item, "title").map { store.createHeading(title: $0, projectID: project.id).id }
                    continue
                }
                item["list-id"] = project.id
                item["in-project"] = true
                if let source { item["source"] = source }
                if item["heading"] == nil, item["heading-id"] == nil, let currentHeading { item["heading-id"] = currentHeading }
                do { made += try add(item).map(\.id) } catch let error as Failure { failure = error } catch {}
            }
            if bool(params, "completed") == true { store.toggleCompletion(project.id) }
        }
        if let failure { throw failure }
        return made.compactMap { store.task($0) }
    }

    // MARK: - Scratchpad and people

    static func scratchpad() -> [String: Any] {
        ["text": store.scratchpad, "open-lines": Scratchpad.openLineCount(store.scratchpad)]
    }

    /// Adds text to the end of the scratchpad, or replaces it with `text`.
    static func writeScratchpad(_ raw: Params) throws -> [String: Any] {
        let params = normalize(raw)
        if let text = string(params, "text") {
            store.setScratchpad(text, undoable: true)
        } else if let append = string(params, "append"), !append.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let current = store.scratchpad.trimmingCharacters(in: .newlines)
            store.setScratchpad(current + (current.isEmpty ? "" : "\n\n") + append, undoable: true)
        } else {
            throw Failure("Send append (text added at the end) or text (replaces the scratchpad).")
        }
        return scratchpad()
    }

    static func people() -> [[String: Any]] {
        store.people.map { person in
            ["name": person.name, "for-them": person.owed.map(encode), "waiting-on-them": person.waiting.map(encode)]
        }
    }

    // MARK: - Agents

    /// `kind: bug | feature | chore` files the to-do with that tag, so bugs are one filter away.
    static let kinds = ["bug": "Bug", "feature": "Feature", "chore": "Chore", "design": "Design", "copy": "Copy", "research": "Research"]

    private static func kindTags(_ params: Params, _ tags: [String]) -> [String] {
        guard let raw = string(params, "kind")?.lowercased(), let tag = kinds[raw] ?? kinds[String(raw.dropLast())] else { return tags }
        return tags.contains { $0.caseInsensitiveCompare(tag) == .orderedSame } ? tags : tags + [tag]
    }

    static func encode(_ comment: TaskComment) -> [String: Any] {
        var out: [String: Any] = ["id": comment.id, "author": comment.isFromYou ? comment.authorName : (Agents.canonical(comment.authorName) ?? comment.authorName), "from-user": comment.isFromYou,
                                  "kind": comment.kind.rawValue, "text": comment.body, "created": timestamp(comment.created) ?? ""]
        if comment.kind == .question { out["answered"] = comment.resolved }
        return out
    }

    /// A to-do with everything an agent needs to work on it: comments, and its project's brief.
    static func detail(_ task: TaskItem) -> [String: Any] {
        var out = encode(task)
        out["comments"] = store.comments(task.id).map(encode)
        if let projectID = task.projectID, let project = store.task(projectID) {
            out["project"] = ["id": project.id, "title": project.title, "brief": project.notes]
        }
        return out
    }

    /// Who's writing: the `agent` parameter, else the caller's X-Things-Source.
    static func author(_ params: Params, source: String?) -> String? {
        Agents.canonical(string(params, "agent") ?? string(params, "author") ?? source)
    }

    static func addComment(_ id: String, _ raw: Params, source: String?) throws -> [String: Any] {
        let params = normalize(raw)
        let task = try item(id)
        guard let text = string(params, "text") ?? string(params, "body"), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw Failure("A comment needs text.")
        }
        guard let kind = TaskComment.Kind.named(string(params, "kind")) else { throw Failure("kind must be comment, question or update.") }
        // Comments sent through the API come from an agent unless it says it's the user.
        let fromUser = bool(params, "from-user") == true
        let who = fromUser ? nil : (author(params, source: source) ?? "Agent")
        guard let comment = store.addComment(task.id, body: text, author: who, kind: kind) else { throw Failure("Couldn't add the comment.") }
        return encode(comment)
    }

    /// An agent picks up a to-do: it's assigned to them and moves to In Progress.
    static func start(_ id: String, _ raw: Params, source: String?) throws -> [String: Any] {
        let params = normalize(raw)
        let task = try item(id)
        guard task.isOpen else { throw Failure("“\(task.title)” is already \(task.status.rawValue).") }
        let who = author(params, source: source)
        store.batch("Start") {
            if let who, task.agent == nil { store.setAgent(id, who) }
            if task.isTodo { store.setFlow(id, .progress) }
            if let note = string(params, "note"), !note.isEmpty { store.addComment(id, body: note, author: who ?? "Agent", kind: .update) }
        }
        return detail(try item(id))
    }

    /// An agent finishes: a summary comment, then the to-do is completed, or left open for your review.
    static func finish(_ id: String, _ raw: Params, source: String?) throws -> [String: Any] {
        let params = normalize(raw)
        let task = try item(id)
        let who = author(params, source: source) ?? task.agent ?? "Agent"
        let summary = string(params, "summary") ?? string(params, "text") ?? ""
        let review = bool(params, "review") == true
        store.batch("Finish") {
            if review {
                let text = summary.isEmpty ? "Ready for your review." : "Ready for your review. " + summary
                store.addComment(id, body: text, author: who, kind: .question)
            } else {
                if !summary.isEmpty { store.addComment(id, body: summary, author: who, kind: .update) }
                if store.task(id)?.isOpen == true { store.toggleCompletion(id) }
            }
        }
        return detail(try item(id))
    }

    /// What's been handed to one agent: open to-dos with their comments and project briefs,
    /// those with your newest replies first.
    static func agentTasks(_ name: String, project: String?) throws -> [String: Any] {
        guard let agent = Agents.canonical(name) else { throw Failure("Name the agent, e.g. Claude Code.") }
        var items = store.tasks.filter { $0.isOpen && $0.agent == agent && ($0.isTodo || $0.isProject) }
        if let project, !project.isEmpty {
            guard let target = try container(id: store.task(project) != nil ? project : nil, name: store.task(project) != nil ? nil : project),
                  let projectID = target.projectID else { throw Failure("No project called “\(project)”.", status: 404) }
            items = items.filter { $0.projectID == projectID || $0.id == projectID }
        }
        func lastFromUser(_ task: TaskItem) -> Date { store.comments(task.id).last(where: \.isFromYou)?.created ?? .distantPast }
        items.sort { (lastFromUser($0), $0.priority.rawValue) > (lastFromUser($1), $1.priority.rawValue) }
        return [
            "agent": agent,
            "count": items.count,
            "tasks": items.map(detail),
            "hint": items.isEmpty ? "Nothing is assigned to \(agent). Ask the user, or look at project_overview for unassigned work."
                : "start_task when you begin one, comment with kind question if you're blocked, finish_task with a summary when done."
        ]
    }

    static func agents() -> [[String: Any]] {
        store.agentWork.map { work in
            ["name": work.name,
             "waiting-on-user": work.questions.map(encode),
             "in-progress": work.working.map(encode),
             "up-next": work.queue.map(encode),
             "done-this-week": work.done.map(encode)]
        }
    }

    /// A project as an agent should read it: the brief (its notes), open work by state, bugs, recent work and open questions.
    static func overview(_ key: String) throws -> [String: Any] {
        let isID = store.task(key) != nil
        guard let target = try container(id: isID ? key : nil, name: isID ? nil : key),
              let projectID = target.projectID, let project = store.task(projectID) else {
            throw Failure("No project called “\(key)”. list_projects shows them.", status: 404)
        }
        let todos = store.children(of: projectID).filter { $0.isTodo && $0.status != .trashed }
        let open = todos.filter(\.isOpen)
        func isBug(_ task: TaskItem) -> Bool { task.tags.contains { $0.caseInsensitiveCompare("Bug") == .orderedSame } }
        var byState: [String: [[String: Any]]] = [:]
        for task in open where !isBug(task) {
            byState[task.flow == .progress ? "in-progress" : task.flow.rawValue, default: []].append(encode(task))
        }
        let weekAgo = Date().addingTimeInterval(-14 * 86_400)
        let recent = todos.filter { $0.status == .completed && ($0.completedAt ?? .distantPast) >= weekAgo }
            .sorted { ($0.completedAt ?? .distantPast) > ($1.completedAt ?? .distantPast) }
        let headings = store.headings(of: projectID).map(\.title)
        return [
            "project": encode(project),
            "brief": project.notes,
            "headings": headings,
            "open": byState,
            "bugs": open.filter(isBug).map(encode),
            "done-recently": recent.prefix(20).map { task -> [String: Any] in
                var out = encode(task)
                if let update = store.comments(task.id).last(where: { $0.kind == .update }) { out["summary"] = update.body }
                return out
            },
            "open-questions": open.filter { !store.openQuestions($0.id).isEmpty }.map(detail)
        ]
    }

    // MARK: - Pages

    static func encode(_ d: TaskStore.Doc, full: Bool = false) -> [String: Any] {
        var out: [String: Any] = ["id": d.id, "title": d.title, "section": d.section, "index": d.index,
                                  "created": timestamp(d.created) ?? "", "modified": timestamp(d.modified) ?? "",
                                  "url": "things4:///show?page=\(d.id)"]
        if let parent = d.parentID { out["parent"] = parent }
        if let icon = d.icon { out["icon"] = icon }
        if let cover = d.cover { out["cover"] = cover }
        if let by = d.modifiedBy { out["modified-by"] = by }
        if d.trashed { out["trashed"] = true }
        if d.fullWidth { out["full-width"] = true }
        let props = store.docProps(d)
        if !props.isEmpty { out["props"] = props }
        if full {
            out["markdown"] = d.markdown
            out["blocks"] = d.blocks.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) } ?? NSNull()
            out["children"] = store.docs().filter { $0.parentID == d.id }.map { encode($0) }
            var path: [[String: Any]] = [], cursor = d.parentID
            while let id = cursor, let p = store.doc(id), path.count < 20 { path.insert(["id": p.id, "title": p.title, "icon": p.icon ?? ""], at: 0); cursor = p.parentID }
            out["path"] = path
        }
        return out
    }

    static func page(_ key: String) throws -> TaskStore.Doc {
        if let d = store.doc(key) { return d }
        // A project is a page too: its body is made the first time something refers to it.
        if let t = store.task(key), t.isProject { return store.projectBody(t) }
        if let d = store.docs().first(where: { $0.title.caseInsensitiveCompare(key) == .orderedSame }) { return store.doc(d.id)! }
        throw Failure("No page with the id or title “\(key)”.", status: 404)
    }

    // MARK: - Databases

    /// Who made a change: the agent named in the body, else the caller.
    private static func who(_ object: Params, _ source: String?) -> String? {
        Agents.canonical((object["agent"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? source)
    }

    static func databaseID(_ ref: String, page: String? = nil) throws -> String {
        let pageID = try page.flatMap { $0.isEmpty ? nil : try self.page($0).id }
        let key = ref.removingPercentEncoding ?? ref
        guard let id = store.databaseID(key, pageID: pageID) else { throw Failure("No database with the id or title “\(key)”.", status: 404) }
        return id
    }

    static func row(_ ref: String, _ rowRef: String, _ object: Params) throws -> [String: Any] {
        let id = try databaseID(ref, page: object["page"] as? String)
        let key = rowRef.removingPercentEncoding ?? rowRef
        guard let row = store.rowID(id, key), let out = store.row(id, row) else { throw Failure("No row “\(key)” in that database.", status: 404) }
        return out
    }

    static func database(_ ref: String, _ object: Params) throws -> [String: Any] {
        store.database(try databaseID(ref, page: object["page"] as? String)) ?? [:]
    }

    /// {page, title, columns?:[{name, type?, options?}], rows?:[{column: value}]}
    static func addDatabase(_ object: Params, source: String?) throws -> [String: Any] {
        guard let pageRef = object["page"] as? String, !pageRef.isEmpty else { throw Failure("Say which page the database goes on (page: id or title).") }
        let page = try self.page(pageRef)
        let by = who(object, source)
        let made = store.addDatabase(pageID: page.id, title: object["title"] as? String ?? "", columns: object["columns"] as? [[String: Any]] ?? [], by: by)
        let id = made["id"] as? String ?? ""
        for r in object["rows"] as? [[String: Any]] ?? [] { _ = store.addRow(id, values: r, by: by) }
        return store.database(id) ?? made
    }

    /// {title?, columns? (the full list), add-columns?, page? (move it)}
    static func updateDatabase(_ ref: String, _ object: Params, source: String?) throws -> [String: Any] {
        let id = try databaseID(ref)
        let move = try (object["move-to"] as? String).map { try page($0).id }
        var templates = object["templates"] as? [Any]
        // Agents add one template at a time: add-template {name, values, markdown} (replaces one with that name).
        if let t = (object["add-template"] ?? object["addTemplate"]) as? [String: Any] {
            var list = (store.database(id)?["templates"] as? [[String: Any]] ?? []).filter { ($0["name"] as? String)?.caseInsensitiveCompare(t["name"] as? String ?? "") != .orderedSame }
            list.append(t); templates = list
        }
        if let gone = object["remove-template"] as? String {
            templates = (templates ?? store.database(id)?["templates"] as? [Any] ?? []).filter { t in
                let t = t as? [String: Any] ?? [:]
                return t["id"] as? String != gone && (t["name"] as? String)?.caseInsensitiveCompare(gone) != .orderedSame
            }
        }
        return store.updateDatabase(id, title: object["title"] as? String, columns: object["columns"] as? [[String: Any]],
                                    addColumns: (object["add-columns"] ?? object["addColumns"]) as? [[String: Any]], pageID: move,
                                    views: object["views"] as? [Any], templates: templates, by: who(object, source)) ?? [:]
    }

    static func deleteDatabase(_ ref: String, _ object: Params, source: String?) throws -> [String: Any] {
        let id = try databaseID(ref)
        return ["ok": true, "change": store.deleteDatabase(id, by: who(object, source)) ?? NSNull()]
    }

    static func deleteRow(_ ref: String, _ rowRef: String, _ object: Params, source: String?) throws -> [String: Any] {
        let id = try databaseID(ref)
        let key = rowRef.removingPercentEncoding ?? rowRef
        guard let row = store.rowID(id, key) else { throw Failure("No row “\(key)” in that database.", status: 404) }
        return ["ok": true, "change": store.deleteRow(id, row, by: who(object, source)) ?? NSNull()]
    }

    /// The change log, newest first: {id, who, at, kind: add|update|delete|page|schema, row-id, row-title, before, after}.
    static func databaseChanges(_ ref: String, limit: Int?) throws -> [[String: Any]] {
        store.databaseChanges(try databaseID(ref), limit: max(1, min(limit ?? 200, 1000)))
    }

    /// Puts back what one change replaced (a deleted row or database comes back).
    static func undoDatabaseChange(_ changeID: String, _ object: Params, source: String?) throws -> [String: Any] {
        guard let dbID = store.undoChange(changeID, by: who(object, source)) else { throw Failure("Nothing to undo for that change.", status: 404) }
        return store.database(dbID) ?? ["ok": true]
    }

    /// {values: {column: value}} for one row, or {rows: [{column: value}]} for several.
    static func addRows(_ ref: String, _ object: Params, source: String?) throws -> [String: Any] {
        let id = try databaseID(ref, page: object["page"] as? String)
        let by = who(object, source)
        let list = (object["rows"] as? [[String: Any]]) ?? [(object["values"] as? [String: Any]) ?? object.filter { !["agent", "page", "template"].contains($0.key) }]
        let template = (object["template"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        if let template, store.template(id, template) == nil { throw Failure("No template “\(template)” in that database.", status: 404) }
        let made = list.compactMap { store.addRow(id, values: $0, by: by, template: template) }
        return ["database": id, "rows": made]
    }

    /// The row by id or by its first column's value; {values: {column: value}} (null clears a cell).
    static func updateRow(_ ref: String, _ rowRef: String, _ object: Params, source: String?) throws -> [String: Any] {
        let id = try databaseID(ref, page: object["page"] as? String)
        let key = rowRef.removingPercentEncoding ?? rowRef
        if let position = object["position"] as? Double, let row = store.rowID(id, key) { store.moveRow(row, position: position) }
        // The row's own page: blocks from the editor, or Markdown from an agent (replace or append).
        let markdown = object["markdown"] as? String, append = object["append-markdown"] as? String
        if object["blocks"] != nil || markdown != nil || append != nil {
            var row = store.rowID(id, key)
            if row == nil, object["values"] == nil, let first = (store.database(id)?["columns"] as? [[String: Any]])?.first?["name"] as? String {
                row = store.addRow(id, values: [first: key], by: who(object, source))?["id"] as? String
            }
            guard let row else { throw Failure("No row “\(key)” in that database.", status: 404) }
            let current = store.rowPage(row)["markdown"] as? String ?? ""
            let blocks: Any? = object["blocks"].flatMap { $0 is NSNull ? nil : $0 }
            let text = markdown ?? append.map { current.isEmpty ? $0 : current + "\n\n" + $0 } ?? current
            store.setRowPage(id, row, blocks: blocks, markdown: text, by: blocks == nil ? who(object, source) : nil)
            if object["values"] == nil { return store.row(id, row) ?? [:] }
        }
        guard let values = object["values"] as? [String: Any] else {
            if object["position"] != nil { return ["ok": true] }
            throw Failure("Send values: {column: value}, or markdown for the row's page.")
        }
        guard let row = store.rowID(id, key) else {
            // Upsert for agents: a row named in the first column that isn't there yet is added.
            if object["create"] as? Bool ?? true, let first = (store.database(id)?["columns"] as? [[String: Any]])?.first?["name"] as? String {
                var v = values; if v[first] == nil { v[first] = key }
                return store.addRow(id, values: v, by: who(object, source)) ?? [:]
            }
            throw Failure("No row “\(key)” in that database.", status: 404)
        }
        return store.updateRow(id, row, values: values, by: who(object, source)) ?? [:]
    }

    static func addPage(_ raw: Params, source: String?) throws -> [String: Any] {
        let params = normalize(raw)
        let parent = try string(params, "parent").flatMap { $0.isEmpty ? nil : try page($0).id }
        let d = store.createDoc(title: string(params, "title") ?? "", parentID: parent, section: string(params, "section"),
                                markdown: string(params, "markdown") ?? "", icon: string(params, "icon"), by: Agents.canonical(source))
        if params["props"] != nil || params["tags"] != nil {
            var patch = params["props"] as? [String: Any] ?? [:]
            if let tags = params["tags"] { patch["tags"] = tags }
            store.updateDoc(d.id) { $0.props = TaskStore.mergeProps([:], patch) }
            return encode(store.doc(d.id)!, full: true)
        }
        return encode(d, full: true)
    }

    static func updatePage(_ id: String, _ raw: Params, source: String?) throws -> [String: Any] {
        let params = normalize(raw)
        let d = try page(id)
        // Typing in the editor saves blocks only; the editor keeps its own state, so no reload.
        let contentOnly = Set(params.keys).isSubset(of: ["blocks", "markdown"]) && params["blocks"] != nil
        let parent: String?? = try params["parent"].map { _ in try string(params, "parent").flatMap { $0.isEmpty ? nil : try page($0).id } }
        if let p = parent ?? nil {
            var cursor: String? = p
            while let c = cursor { if c == d.id { throw Failure("A page can't go inside itself.") }; cursor = store.doc(c)?.parentID }
        }
        // Keep the page's previous content in its history before it changes.
        if params["blocks"] != nil || params["markdown"] != nil || params["append-markdown"] != nil {
            let agentEdit = params["blocks"] == nil
            store.snapshotDoc(d, force: agentEdit)
        }
        store.updateDoc(d.id, notify: !contentOnly) { doc in
            if let title = string(params, "title") { doc.title = title }
            if params["icon"] != nil { doc.icon = string(params, "icon").flatMap { $0.isEmpty ? nil : $0 } }
            if params["cover"] != nil { doc.cover = string(params, "cover").flatMap { $0.isEmpty ? nil : $0 } }
            if let parent { doc.parentID = parent; if let p = parent.flatMap({ store.doc($0) }) { doc.section = store.childSection(p) } }
            if let section = string(params, "section"), parent == nil || parent! == nil { doc.section = section }
            if let index = params["index"] as? Double ?? (params["index"] as? Int).map(Double.init) { doc.index = index }
            if let wide = bool(params, "full-width") { doc.fullWidth = wide }
            if let props = params["props"] as? [String: Any] { doc.props = TaskStore.mergeProps(store.docProps(doc), props) }
            if let tags = params["tags"] { doc.props = TaskStore.mergeProps(store.docProps(doc), ["tags": tags]) }
            if let blocks = params["blocks"], !(blocks is NSNull), let data = try? JSONSerialization.data(withJSONObject: blocks) {
                doc.blocks = String(data: data, encoding: .utf8)
                if let md = string(params, "markdown") { doc.markdown = md }
                doc.modifiedBy = nil
            } else if let md = string(params, "markdown") {
                doc.markdown = md; doc.blocks = nil; doc.modifiedBy = Agents.canonical(source)
            } else if let more = string(params, "append-markdown"), !more.isEmpty {
                doc.markdown += (doc.markdown.isEmpty ? "" : "\n\n") + more; doc.blocks = nil; doc.modifiedBy = Agents.canonical(source)
            }
        }
        if let trashed = bool(params, "trashed") { store.trashDoc(d.id, trashed) }
        return encode(store.doc(d.id)!, full: true)
    }

    static func pageVersions(_ id: String) throws -> [[String: Any]] {
        let d = try page(id)
        return store.docVersions(d.id).map { v in
            var out: [String: Any] = ["id": v.id, "title": v.title, "markdown": v.markdown, "created": timestamp(v.created) ?? ""]
            if let a = v.author { out["author"] = a }
            return out
        }
    }

    /// Who has worked on a page and what each of them wrote: every saved version compared with the
    /// one before it, newest first, with the lines it added. "Plain" from old data is Dee; no author is you.
    static func pageActivity(_ id: String) throws -> [String: Any] {
        let d = try page(id)
        var versions = store.docVersions(d.id).reversed().map { (author: $0.author, at: $0.created, markdown: $0.markdown) }
        if versions.last.map({ $0.markdown != d.markdown }) ?? !d.markdown.isEmpty {
            versions.append((author: d.modifiedBy, at: d.modified, markdown: d.markdown))
        }
        func who(_ raw: String?) -> String {
            guard let raw, !raw.isEmpty, raw.lowercased() != "you", raw.lowercased() != "web" else { return "You" }
            return Agents.canonical(raw) ?? raw
        }
        func plain(_ line: Substring) -> String {
            var s = line.trimmingCharacters(in: .whitespaces)
            while let f = s.first, "#->*[] ".contains(f) { s.removeFirst() }
            return s.replacingOccurrences(of: "**", with: "").trimmingCharacters(in: .whitespaces)
        }
        var edits: [[String: Any]] = []
        var previous: Set<String> = []
        for v in versions {
            // Compared as plain text, so the editor re-saving the same words with other Markdown
            // (bold markers, list bullets, escapes) isn't counted as anyone's edit.
            let lines = v.markdown.split(separator: "\n").map(plain).map { $0.replacingOccurrences(of: "\\", with: "") }.filter { $0.count > 2 }
            let added = lines.filter { !previous.contains($0) }
            previous = Set(lines)
            if !edits.isEmpty && added.isEmpty { continue }
            edits.append(["who": who(v.author), "at": timestamp(v.at) ?? "", "added": Array(added.prefix(3)), "lines": added.count,
                          "first": edits.isEmpty])
        }
        // Consecutive saves by the same person within an hour read as one edit.
        var merged: [[String: Any]] = []
        for e in edits {
            if let last = merged.last, last["who"] as? String == e["who"] as? String,
               let a = ISO8601DateFormatter().date(from: last["at"] as? String ?? ""), let b = ISO8601DateFormatter().date(from: e["at"] as? String ?? ""),
               b.timeIntervalSince(a) < 3600 {
                var m = last
                m["at"] = e["at"]
                m["added"] = Array(((last["added"] as? [String] ?? []) + (e["added"] as? [String] ?? [])).prefix(3))
                m["lines"] = (last["lines"] as? Int ?? 0) + (e["lines"] as? Int ?? 0)
                merged[merged.count - 1] = m
            } else { merged.append(e) }
        }
        var people: [String] = []
        for e in merged.reversed() { if let w = e["who"] as? String, !people.contains(w) { people.append(w) } }
        return ["people": people, "edits": Array(merged.reversed().prefix(40))]
    }

    static func restoreVersion(_ id: String, _ versionID: String) throws -> [String: Any] {
        let d = try page(id)
        guard let v = store.docVersions(d.id).first(where: { $0.id == versionID }) else { throw Failure("No such version.", status: 404) }
        store.snapshotDoc(d, force: true)
        store.updateDoc(d.id) { doc in doc.title = v.title; doc.blocks = v.blocks; doc.markdown = v.markdown; doc.modifiedBy = nil }
        return encode(store.doc(d.id)!, full: true)
    }

    // MARK: - Daily brief

    /// PUT /v1/brief {date?, markdown, source?}: an agent's brief for a day (today if no date).
    /// The period a brief covers: a day (2026-12-10), an ISO week (2026-W50) or a month (2026-12).
    static func currentPeriod(_ kind: String, _ date: Date = Date()) -> String {
        if kind == "weekly" {
            var cal = Calendar(identifier: .iso8601); cal.timeZone = .current
            let c = cal.dateComponents([.yearForWeekOfYear, .weekOfYear], from: date)
            return String(format: "%04d-W%02d", c.yearForWeekOfYear ?? 0, c.weekOfYear ?? 0)
        }
        if kind == "monthly" { let f = DateFormatter(); f.dateFormat = "yyyy-MM"; return f.string(from: date) }
        return day(date)!
    }

    static func briefKey(_ kind: String, _ period: String) -> String { kind == "daily" ? "brief:" + period : "brief:\(kind):\(period)" }

    /// PUT /v1/brief {kind: daily|weekly|monthly, period, markdown, stats?, sections?, feedback?, next?, …}.
    /// Without kind it's today's daily brief, as before.
    static func putBrief(_ rawIn: Params, source: String?) throws -> [String: Any] {
        // Dee's engine may send its review as {kind, period, review: {letter, stats, …}} (or a JSON
        // string of it): flatten it, and take "letter" as the brief's Markdown.
        var raw = rawIn
        if let s = raw["review"] as? String, let obj = try? JSONSerialization.jsonObject(with: Data(s.utf8)) as? Params { raw["review"] = obj }
        if let review = raw["review"] as? Params { for (k, v) in review where raw[k] == nil { raw[k] = v } }
        if raw["markdown"] == nil, let letter = raw["letter"] { raw["markdown"] = letter }
        let params = normalize(raw)
        let kind = string(params, "kind") ?? "daily"
        guard ["daily", "weekly", "monthly"].contains(kind) else { throw Failure("kind is daily, weekly or monthly.") }
        guard let markdown = string(params, "markdown") ?? string(params, "text"), !markdown.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw Failure("A brief needs markdown.")
        }
        var period = string(params, "period") ?? currentPeriod(kind)
        if kind == "daily" {
            let raw = string(params, "date") ?? string(params, "period")
            period = try raw.map { r -> String in
                guard let d = dayFormatter().date(from: r) else { throw Failure("date is YYYY-MM-DD.") }
                return day(d)!
            } ?? day(Date())!
        } else if kind == "weekly", period.range(of: #"^\d{4}-W\d{2}$"#, options: .regularExpression) == nil {
            throw Failure("A weekly period is like 2026-W50.")
        } else if kind == "monthly", period.range(of: #"^\d{4}-\d{2}$"#, options: .regularExpression) == nil {
            throw Failure("A monthly period is like 2026-12.")
        }
        var object: [String: Any] = ["markdown": markdown, "source": Self.source(params) ?? source ?? "", "kind": kind, "period": period]
        for key in ["stats", "sections", "feedback", "next", "summary", "today", "waiting", "coming", "full", "handled", "basis", "note", "madeAt"] where raw[key] != nil && !(raw[key] is NSNull) {
            object[key] = raw[key]
        }
        store.setBriefObject(briefKey(kind, period), tidyBrief(object))
        return getBrief(kind: kind, period: period)
    }

    static func getBrief(_ date: String?) -> [String: Any] { getBrief(kind: "daily", period: date) }

    /// Writers name things differently: sections {label|name, minutes}, feedback {from|agent|who, note|text}.
    static func tidyBrief(_ object: [String: Any]) -> [String: Any] {
        var out = object
        if let sections = object["sections"] as? [[String: Any]] {
            out["sections"] = sections.map { s in var x = s; if x["name"] == nil { x["name"] = s["label"] ?? s["section"] ?? "" }; return x }
        }
        if let feedback = object["feedback"] as? [[String: Any]] {
            out["feedback"] = feedback.map { f in
                var x = f
                if x["agent"] == nil { x["agent"] = f["from"] ?? f["who"] ?? f["name"] ?? "" }
                if x["text"] == nil { x["text"] = f["note"] ?? f["body"] ?? "" }
                return x
            }
        }
        return out
    }

    static func getBrief(kind: String, period: String?) -> [String: Any] {
        let p = period ?? currentPeriod(kind)
        guard let brief = store.briefObject(briefKey(kind, p)) else {
            return ["kind": kind, "period": p, "date": p, "markdown": NSNull()]
        }
        var out = tidyBrief(brief.object)
        out["kind"] = kind; out["period"] = p; out["date"] = p
        out["written"] = timestamp(brief.modified) ?? ""
        return out
    }

    static func briefList(kind: String) -> [[String: Any]] {
        store.briefPeriods(kind: kind).map { ["period": $0.period, "written": timestamp($0.modified) ?? ""] }
    }

    // MARK: - In-app web interface

    /// Everything the web interface needs to draw, in one call. It's small (hundreds of rows)
    /// and the interface asks again whenever the store changes.
    static func uiState() -> [String: Any] {
        let items = store.tasks.filter { !$0.isHeading || $0.status != .trashed }
        var comments: [String: [[String: Any]]] = [:]
        for task in items where !store.comments(task.id).isEmpty { comments[task.id] = store.comments(task.id).map(encode) }
        let calendar = CalendarService.shared
        var events: [[String: Any]] = []
        if ProcessInfo.processInfo.environment["THINGS4_FAKE_EVENTS"] != nil {
            // Test fixture: the prototype's three meetings, today.
            let today = Date().startOfDay
            for (title, s, e, color) in [("Standup", 570, 585, "#337EA9"), ("1:1 with Feyikemi", 840, 870, "#9065B0"), ("Ops review prep", 960, 1020, "#448361")] {
                events.append(["id": title, "title": title, "start": timestamp(today.addingTimeInterval(Double(s) * 60)) ?? "",
                               "end": timestamp(today.addingTimeInterval(Double(e) * 60)) ?? "", "all-day": false, "calendar": "Work", "color": color])
            }
        } else if Preferences.calendarsEnabled {
            for offset in 0..<8 {
                let date = Date().startOfDay.addingDays(offset)
                for event in calendar.events(on: date) {
                    var row: [String: Any] = ["id": event.id, "title": event.title, "start": timestamp(event.start) ?? "", "end": timestamp(event.end) ?? "",
                                              "all-day": event.isAllDay, "calendar": event.calendarTitle, "color": event.color.hexString]
                    if let link = event.tideLink { row["tide"] = link }
                    events.append(row)
                }
            }
        }
        return [
            "today": day(Date()) ?? "",
            "tasks": items.map { task -> [String: Any] in
                var out = encode(task)
                if task.isHeading { out["type"] = "heading" }
                if let projectID = task.projectID { out["project-id"] = projectID }
                if let areaID = task.areaID { out["area-id"] = areaID }
                if let headingID = task.headingID { out["heading-id"] = headingID }
                return out
            },
            "areas": store.areas.sorted { $0.index < $1.index }.map(areaInfo),
            "tags": store.allTags.map { ["name": $0, "color": store.tagColorMap[$0]?.rawValue ?? "none"] },
            "comments": comments,
            "events": events,
            "agents": Agents.builtin.map { ["name": $0.name, "symbol": $0.symbol] },
            "scratchpad": store.scratchpad,
            "meta": store.workspaceMeta,
            "engine": ["installed": EngineSupervisor.shared.isInstalled, "full-disk-access": EngineSupervisor.shared.hasFullDiskAccess,
                       "problem": EngineSupervisor.shared.lastProblem ?? ""],
            "pages": store.docs().map { encode($0) },
            "brief": store.brief(for: day(Date()) ?? "").map { ["markdown": $0.markdown, "source": $0.source ?? "", "written": timestamp($0.modified) ?? ""] } as Any,
            "preferences": ["appearance": Preferences.appearance.rawValue, "ai": Preferences.aiEnabled]
        ]
    }

    // MARK: - Ideas

    /// `add-idea`: a page in Ideas with optional notes, area and stage (raw, researching, ready).
    static func addIdea(_ raw: Params) throws -> TaskItem {
        let params = normalize(raw)
        guard let title = string(params, "title"), !title.trimmingCharacters(in: .whitespaces).isEmpty else {
            throw Failure("An idea needs a title.")
        }
        let stage = try ideaStage(params) ?? .raw
        let areaID = try area(string(params, "area-id") ?? string(params, "area"), create: true)
        let source = Self.source(params)
        let tags = tagged(strings(params, "tags", commas: true) ?? [], source)
        var made: TaskItem?
        store.batch("New Idea") {
            let idea = store.createIdea(title: title, notes: string(params, "notes") ?? "", areaID: areaID, stage: stage)
            if !tags.isEmpty { store.setTags(idea.id, tags); tags.forEach(store.addTagName) }
            made = idea
        }
        return try item(made?.id ?? "")
    }

    static func ideaStage(_ params: Params) throws -> IdeaStage? {
        try string(params, "stage").map { raw in
            guard let stage = IdeaStage.named(raw) else { throw Failure("stage must be raw, researching or ready.") }
            return stage
        }
    }

    /// Promotes an idea to a project: Active now, or Planned in Someday.
    static func startIdea(_ id: String, someday: Bool) throws -> TaskItem {
        guard try item(id).isIdea else { throw Failure("Only an idea can be started; this is already a \(try item(id).isProject ? "project" : "to-do").") }
        guard let project = store.promoteIdea(id, startNow: !someday) else { throw Failure("Could not start this idea.") }
        return project
    }

    /// `update`: change an existing to-do or project. Empty values clear (when, deadline, reminder).
    static func update(_ raw: Params) throws -> TaskItem {
        let params = normalize(raw)
        guard let id = string(params, "id") else { throw Failure("update needs the id of a to-do or project.") }
        let task = try item(id)
        let when = try string(params, "when").map { $0.isEmpty ? WhenPicker.Choice.anytime : try Self.when($0) }
        let deadline = try string(params, "deadline").map { try Self.deadline($0) }
        let reminder = try string(params, "reminder").map { try Self.reminder($0) }
        let target = try (params["list-id"] != nil || params["list"] != nil)
            ? container(id: string(params, "list-id"), name: string(params, "list"), create: true, area: string(params, "area")) : nil
        let moveToInbox = string(params, "list")?.lowercased() == "inbox"
        let priority = try string(params, "priority").map { raw -> Priority in
            guard let value = Priority.named(raw) else { throw Failure("priority must be none, low, medium, high or urgent.") }
            return value
        }
        let estimate = try string(params, "estimate").map { raw -> Int in
            guard let value = raw.isEmpty ? 0 : WorkflowMenus.parseMinutes(raw) else { throw Failure("estimate is minutes (90) or hours (1.5h).") }
            return value
        }
        let flow = try string(params, "state").map { raw -> Flow in
            guard let value = Flow.named(raw) else { throw Failure("state must be backlog, todo, in-progress, waiting, done or canceled.") }
            return value
        }
        let blocker = try string(params, "blocked-by").flatMap { $0.isEmpty ? nil : try item($0).id }
        let ideaStage = try Self.ideaStage(params)
        if ideaStage != nil && !task.isIdea { throw Failure("stage applies to ideas; use state for a to-do.") }

        store.batch("Update") {
            if let title = string(params, "title"), !title.isEmpty {
                task.isProject ? store.renameProject(id, to: title) : store.setTitle(id, title)
            }
            var notes = string(params, "notes") ?? task.notes
            if let prepend = string(params, "prepend-notes") { notes = prepend + (notes.isEmpty ? "" : "\n") + notes }
            if let append = string(params, "append-notes") { notes += (notes.isEmpty ? "" : "\n") + append }
            if notes != task.notes { store.setNotes(id, notes) }

            if let tags = strings(params, "tags", commas: true) { store.setTags(id, tags); tags.forEach(store.addTagName) }
            if let more = strings(params, "add-tags", commas: true) {
                let current = store.task(id)?.tags ?? []
                store.setTags(id, current + more.filter { !current.contains($0) })
                more.forEach(store.addTagName)
            }
            if let items = strings(params, "checklist-items") {
                for item in store.task(id)?.checklist ?? [] { store.deleteChecklistItem(id, itemID: item.id) }
                items.forEach { store.addChecklistItem(id, title: $0) }
            }
            if let items = strings(params, "prepend-checklist-items") {
                for item in items.reversed() {
                    store.addChecklistItem(id, title: item)
                    if let count = store.task(id)?.checklist.count { store.moveChecklistItem(id, from: count - 1, to: 0) }
                }
            }
            strings(params, "append-checklist-items")?.forEach { store.addChecklistItem(id, title: $0) }
            if let item = string(params, "toggle-checklist-item") { store.toggleChecklistItem(id, itemID: item) }
            if let item = string(params, "delete-checklist-item") { store.deleteChecklistItem(id, itemID: item) }

            if let target {
                store.move(id, toProject: target.projectID, areaID: target.areaID)
                if store.task(id)?.bucket == .inbox { store.setBucket(id, bucket: .anytime) }
            } else if moveToInbox {
                store.move(id, toProject: nil, areaID: nil)
                store.setBucket(id, bucket: .inbox)
            }
            if params["heading"] != nil || params["heading-id"] != nil, let current = store.task(id) {
                let headingID = heading(id: string(params, "heading-id"), name: string(params, "heading"),
                                        projectID: current.projectID, areaID: current.areaID, create: true)
                store.setHeading(id, headingID: headingID)
            }

            when?.applyWhen(to: [id])
            if let deadline { store.setDeadline(id, date: deadline) }
            if let reminder { store.setReminder(id, at: reminder) }

            if let ideaStage { store.setIdeaStage(id, ideaStage) }
            if let priority { store.setPriority(id, priority) }
            if let estimate { store.setEstimate(id, minutes: estimate) }
            if let flow { store.setFlow(id, flow) }
            if params["person"] != nil { store.setPerson(id, string(params, "person")) }
            if params["agent"] != nil { store.setAgent(id, string(params, "agent")) }
            if task.isProject, let status = string(params, "status") {
                if ["active", "ongoing", "paused"].contains(status) { setMeta("projectStatus", id, status == "active" ? nil : status) }
            }
            if task.isProject, params["icon"] != nil { setMeta("icons", id, string(params, "icon")) }
            if params["repo"] != nil, task.isProject {
                var repos = store.workspaceMeta["repos"] as? [String: String] ?? [:]
                let value = string(params, "repo")?.trimmingCharacters(in: .whitespaces) ?? ""
                if value.isEmpty { repos.removeValue(forKey: id) } else { repos[id] = value }
                store.updateWorkspaceMeta(["repos": repos])
            }
            if params["link"] != nil || params["source-url"] != nil { store.setLink(id, string(params, "link") ?? string(params, "source-url")) }
            if params["left-off"] != nil { store.setResumeNote(id, string(params, "left-off")) }
            if params["waiting-on"] != nil || params["blocked-by"] != nil {
                let on = string(params, "waiting-on")
                if blocker == nil && (on ?? "").isEmpty {
                    if store.task(id)?.stage == .waiting { store.setStage(id, .todo) }
                } else {
                    store.setWaiting(id, on: on, blockedBy: blocker)
                }
            }

            let current = store.task(id) ?? task
            if let completed = bool(params, "completed") {
                if completed && current.isOpen { store.toggleCompletion(id) }
                if !completed && current.isCompleted { store.reopen(id) }
            }
            if bool(params, "canceled") == true, store.task(id)?.isOpen == true { store.cancel(id) }
        }
        if reminder != nil { ReminderService.shared.requestAuthorization() }
        return try item(id)
    }

    /// Things 3's `json` command: an array of {type: "to-do" | "project", operation?, id?, attributes}.
    static func json(_ data: Any, source: String? = nil) throws -> [TaskItem] {
        let entries: [Any]
        if let text = data as? String {
            guard let decoded = try? JSONSerialization.jsonObject(with: Data(text.utf8)) else { throw Failure("data is not valid JSON.") }
            entries = (decoded as? [Any]) ?? [decoded]
        } else {
            entries = (data as? [Any]) ?? [data]
        }
        var results: [TaskItem] = []
        for case let entry as [String: Any] in entries {
            let type = (entry["type"] as? String ?? "to-do").lowercased()
            var attributes = (entry["attributes"] as? [String: Any]) ?? entry.filter { $0.key != "type" && $0.key != "operation" }
            if let source, attributes["source"] == nil, (entry["operation"] as? String) != "update" { attributes["source"] = source }
            if (entry["operation"] as? String) == "update" {
                attributes["id"] = entry["id"] ?? attributes["id"]
                results.append(try update(attributes))
            } else if type == "project" {
                results += try addProject(attributes)
            } else {
                if let items = attributes["checklist-items"] as? [Any] {
                    attributes["checklist-items"] = items.compactMap { ($0 as? String) ?? ((($0 as? [String: Any])?["attributes"] as? [String: Any])?["title"] as? String) }
                }
                results += try add(attributes)
            }
        }
        return results
    }

    /// `add-area`: returns the area, reusing one with the same title.
    static func addArea(_ raw: Params) throws -> [String: Any] {
        let params = normalize(raw)
        guard let title = string(params, "title")?.trimmingCharacters(in: .whitespaces), !title.isEmpty else {
            throw Failure("An area needs a title.")
        }
        if store.task(title)?.isProject == true || store.tasks.contains(where: { $0.isProject && $0.isOpen && $0.title.caseInsensitiveCompare(title) == .orderedSame }) {
            throw Failure("A project is already called “\(title)”. Pick another name for the area.")
        }
        guard let id = try area(title, create: true) else { throw Failure("An area needs a title.") }
        if let section = string(params, "section"), ["work", "personal"].contains(section) { setMeta("areaSections", id, section) }
        if let icon = string(params, "icon") { setMeta("icons", id, icon) }
        return areas().first { ($0["id"] as? String) == id } ?? ["id": id, "title": title]
    }

    static func complete(_ id: String) throws -> TaskItem {
        let task = try item(id)
        if task.isOpen { store.toggleCompletion(id) }
        return try item(id)
    }

    // MARK: - Time

    /// Logs focused time against a to-do: {minutes | seconds, start, end, note}. With only start and end, the gap is the time.
    static func logTime(_ id: String, _ params: Params, source: String?) throws -> [String: Any] {
        let task = try item(id)
        guard !task.isHeading else { throw Failure("Time goes on a to-do or project, not a heading.") }
        let start = string(params, "start").flatMap(dateTime)
        let end = string(params, "end").flatMap(dateTime)
        var seconds = Int(string(params, "seconds") ?? "") ?? Int((Double(string(params, "minutes") ?? "") ?? 0) * 60)
        if seconds == 0, let start, let end { seconds = Int(end.timeIntervalSince(start)) }
        guard seconds > 0 else { throw Failure("Send minutes (or seconds, or a start and an end) greater than zero.") }
        guard seconds <= 24 * 3600 else { throw Failure("One entry can't be longer than 24 hours.") }
        guard let entry = store.logTime(id, seconds: seconds, start: start ?? end.map { $0.addingTimeInterval(TimeInterval(-seconds)) },
                                        end: end ?? start.map { $0.addingTimeInterval(TimeInterval(seconds)) },
                                        source: string(params, "source") ?? source, note: string(params, "note"))
        else { throw Failure("Couldn't save the time entry.", status: 500) }
        return ["entry": encode(entry), "task": encode(try item(id))]
    }

    static func time(_ id: String) throws -> [String: Any] {
        let task = try item(id)
        var ids = [task.id]
        if task.isProject { ids += store.tasks.filter { $0.projectID == task.id }.map(\.id) }
        let entries = ids.flatMap { store.timeEntries(for: $0) }.sorted { $0.start > $1.start }
        return ["id": task.id, "title": task.title, "tracked_minutes": store.trackedTime(task.id) / 60,
                "tracked": Duration.text(seconds: store.trackedTime(task.id)), "entries": entries.map(encode)]
    }

    /// Time logged since a date (default: today), grouped by to-do.
    static func timeReport(_ params: Params) throws -> [String: Any] {
        let since: Date
        if let raw = string(params, "since") {
            let date: Date?
            switch try? when(raw) {
            case .date(let day)?: date = day
            case .reminder(let moment)?: date = moment
            case .today?, .evening?: date = Date()
            default: date = dateTime(raw)
            }
            guard let date else { throw Failure("Couldn't understand since “\(raw)”. Use today, monday or 2026-11-01.") }
            // "since friday" means the last one, not the next.
            let day = Calendar.current.startOfDay(for: date)
            since = day > Date() ? day.addingTimeInterval(-7 * 86400) : day
        } else {
            since = Calendar.current.startOfDay(for: Date())
        }
        let entries = store.timeEntries(since: since)
        var byTask: [String: Int] = [:]
        for entry in entries { byTask[entry.taskID, default: 0] += entry.seconds }
        let tasks = byTask.sorted { $0.value > $1.value }.compactMap { id, seconds -> [String: Any]? in
            guard let task = store.task(id) else { return nil }
            return ["id": id, "title": task.title, "minutes": seconds / 60, "tracked": Duration.text(seconds: seconds)]
        }
        let total = entries.reduce(0) { $0 + $1.seconds }
        return ["since": timestamp(since) ?? "", "total_minutes": total / 60, "total": Duration.text(seconds: total),
                "tasks": tasks, "entries": entries.map(encode)]
    }

    static func encode(_ entry: TimeEntry) -> [String: Any] {
        var out: [String: Any] = ["id": entry.id, "task_id": entry.taskID, "start": timestamp(entry.start) ?? "",
                                  "end": timestamp(entry.end) ?? "", "minutes": entry.seconds / 60, "seconds": entry.seconds]
        if let source = entry.source { out["source"] = source }
        if let note = entry.note { out["note"] = note }
        return out
    }

    static func trash(_ id: String) throws -> TaskItem {
        _ = try item(id)
        store.moveToTrash(id)
        return try item(id)
    }

    // MARK: - Reading

    /// A built-in list (today, inbox…), or a project, area or tag by id or name.
    static func list(_ name: String) throws -> [TaskItem] {
        if let builtin = BuiltinList(rawValue: name.lowercased()) { return store.tasks(in: .builtin(builtin)) }
        if name.lowercased() == "evening" { return store.tasks(in: .builtin(.today)).filter(\.isEvening) }
        let isID = store.task(name) != nil || store.area(name) != nil
        if let target = try? container(id: isID ? name : nil, name: isID ? nil : name) {
            return target.projectID.map { store.tasks(in: .project($0)) } ?? target.areaID.map { store.tasks(in: .area($0)) } ?? []
        }
        if let tag = store.allTags.first(where: { $0.caseInsensitiveCompare(name) == .orderedSame }) { return store.tasks(in: .tag(tag)) }
        throw Failure("No list called “\(name)”. Use today, evening, inbox, upcoming, anytime, someday, ideas, logbook, or a project, area or tag.", status: 404)
    }

    /// Filters for GET /v1/tasks: q, status (open | completed | canceled | all), tag, completed-since, modified-since.
    static func query(_ raw: Params) throws -> [TaskItem] {
        let params = normalize(raw)
        var items: [TaskItem]
        if let q = string(params, "q") ?? string(params, "query"), !q.isEmpty { items = store.search(q) }
        else if let list = string(params, "list") { items = try Self.list(list) }
        else { items = store.tasks.filter { !$0.isHeading && $0.status != .trashed } }
        let status = string(params, "status")?.lowercased() ?? (params["completed-since"] != nil ? "completed" : "open")
        switch status {
        case "open": items = items.filter(\.isOpen)
        case "completed": items = items.filter { $0.status == .completed }
        case "canceled": items = items.filter(\.isCanceled)
        case "all": break
        default: throw Failure("status must be open, completed, canceled or all.")
        }
        if let raw = string(params, "state") {
            guard let flow = Flow.named(raw) else { throw Failure("state must be backlog, todo, in-progress, waiting, done or canceled.") }
            items = items.filter { $0.flow == flow && $0.isTodo }
        }
        if let raw = string(params, "priority") {
            guard let priority = Priority.named(raw) else { throw Failure("priority must be none, low, medium, high or urgent.") }
            items = items.filter { $0.priority == priority }
        }
        if let tag = string(params, "tags") { items = items.filter { $0.tags.contains { $0.caseInsensitiveCompare(tag) == .orderedSame } } }
        if let since = string(params, "completed-since") {
            guard let date = dateTime(since) ?? dayFormatter().date(from: since) else { throw Failure("completed-since must be an ISO date or date-time.") }
            items = items.filter { ($0.completedAt ?? .distantPast) >= date }.sorted { ($0.completedAt ?? .distantPast) > ($1.completedAt ?? .distantPast) }
        }
        if let since = string(params, "modified-since") {
            guard let date = dateTime(since) ?? dayFormatter().date(from: since) else { throw Failure("modified-since must be an ISO date or date-time.") }
            items = items.filter { $0.modifiedAt >= date }
        }
        if let limit = string(params, "limit").flatMap(Int.init) { items = Array(items.prefix(limit)) }
        return items
    }

    /// Where a to-do shows, in Things' words.
    static func whenLabel(_ task: TaskItem) -> String {
        if task.status == .trashed { return "trash" }
        if task.isCompleted { return "logbook" }
        if task.isDueToday && task.isTodo { return task.isEvening ? "evening" : "today" }
        switch task.bucket {
        case .inbox: return "inbox"
        case .anytime: return "anytime"
        case .someday: return "someday"
        case .scheduled: return "upcoming"
        }
    }

    static func encode(_ task: TaskItem) -> [String: Any] {
        var out: [String: Any] = [
            "id": task.id,
            "type": task.isProject ? "project" : (task.isHeading ? "heading" : (task.isIdea ? "idea" : "to-do")),
            "title": task.title,
            "notes": task.notes,
            "status": task.status.rawValue,
            "list": task.isIdea && task.isOpen ? "ideas" : whenLabel(task),
            "tags": task.tags,
            "checklist": task.checklist.sorted { $0.index < $1.index }.map { ["id": $0.id, "title": $0.title, "completed": $0.done] },
            "created": timestamp(task.createdAt) ?? "",
            "modified": timestamp(task.modifiedAt) ?? "",
            "url": "things4:///show?id=\(task.id)"
        ]
        out["index"] = task.index
        out["bucket"] = task.bucket.rawValue
        if task.isEvening { out["evening"] = true }
        if let start = task.startDate { out["start-date"] = day(start) }
        if let deadline = task.deadline { out["deadline"] = day(deadline) }
        if let reminder = task.reminder { out["reminder"] = timestamp(reminder) }
        if let completed = task.completedAt, task.isCompleted { out["completed-at"] = timestamp(completed) }
        if let repeatRule = task.repeatRule { out["repeat"] = repeatRule.summary }
        if let projectID = task.projectID, let project = store.task(projectID) { out["project"] = ["id": project.id, "title": project.title] }
        if let areaID = task.areaID, let area = store.area(areaID) { out["area"] = ["id": area.id, "title": area.title] }
        if let headingID = task.headingID, let heading = store.task(headingID) { out["heading"] = ["id": heading.id, "title": heading.title] }
        if task.isTodo {
            out["state"] = task.flow == .progress ? "in-progress" : task.flow.rawValue
            out["priority"] = task.priority == .none ? "none" : task.priority.title.lowercased()
            if task.estimate > 0 { out["estimate_minutes"] = task.estimate }
            if task.isOpen, task.stage == .waiting {
                if let on = task.waitingOn { out["waiting-on"] = on }
                out["waiting-days"] = store.waitingDays(task)
                if let blocker = task.blockedBy.flatMap({ store.task($0) }) { out["blocked-by"] = ["id": blocker.id, "title": blocker.title] }
            }
        }
        if let person = task.person { out["person"] = person }
        if let agent = task.agent {
            out["agent"] = Agents.canonical(agent) ?? agent  // old data says "Plain": it's Dee now
            // One word for an agent's to-do: queued, working, needs-you (an open question) or done.
            out["agent-state"] = !task.isOpen ? (task.status == .completed ? "done" : task.status.rawValue)
                : !store.openQuestions(task.id).isEmpty ? "needs-you" : task.flow == .progress || task.flow == .waiting ? "working" : "queued"
        }
        if let link = task.link { out["link"] = link }
        if task.isProject {
            out["project-status"] = metaMap("projectStatus")[task.id] ?? "active"
            if let icon = metaMap("icons")[task.id] { out["icon"] = icon }
        }
        // The folder a project's coding session works in; a to-do carries its project's.
        if let repos = store.workspaceMeta["repos"] as? [String: String], let repo = repos[task.isProject ? task.id : (task.projectID ?? "")] {
            out["repo"] = repo
        }
        let comments = store.comments(task.id)
        if !comments.isEmpty {
            out["comment-count"] = comments.count
            let open = comments.filter(\.isOpenQuestion).count
            if open > 0 { out["open-questions"] = open }
        }
        if let note = task.resumeNote {
            out["left-off"] = note
            out["left-off-at"] = timestamp(task.resumeAt)
        }
        let tracked = store.trackedTime(task.id)
        out["tracked_minutes"] = tracked / 60
        if tracked > 0 { out["tracked"] = Duration.text(seconds: tracked) }
        if task.isIdea {
            out["stage"] = task.ideaStage.rawValue
            out["steps"] = TaskStore.extractSteps(from: task.notes).steps
        }
        if task.isProject {
            let progress = store.projectProgress(task.id)
            out["progress"] = ["done": progress.done, "total": progress.total]
        }
        return out
    }

    static func projects() -> [[String: Any]] { store.openProjects.map(encode) }

    static func areas() -> [[String: Any]] {
        store.areas.sorted { $0.index < $1.index }.map { area in
            var out = areaInfo(area)
            out["projects"] = store.projects(inArea: area.id).filter(\.isOpen).map { ["id": $0.id, "title": $0.title] }
            return out
        }
    }

    // MARK: - Groups, project homes and meetings

    private static func metaMap(_ key: String) -> [String: String] { store.workspaceMeta[key] as? [String: String] ?? [:] }

    private static func setMeta(_ key: String, _ id: String, _ value: String?) {
        var map = metaMap(key)
        if let value, !value.isEmpty { map[id] = value } else { map.removeValue(forKey: id) }
        store.updateWorkspaceMeta([key: map])
    }

    /// An area is a group (Rank, My projects) inside a section (Work or Personal).
    static func areaInfo(_ area: Area) -> [String: Any] {
        var out: [String: Any] = ["id": area.id, "title": area.title, "index": area.index, "section": metaMap("areaSections")[area.id] ?? "personal"]
        if let icon = metaMap("icons")[area.id] { out["icon"] = icon }
        return out
    }

    static func patchArea(_ id: String, _ raw: Params) throws -> [String: Any] {
        let params = normalize(raw)
        guard let area = store.area(id) ?? store.areas.first(where: { $0.title.caseInsensitiveCompare(id) == .orderedSame }) else { throw Failure("No area \(id).", status: 404) }
        if let title = string(params, "title"), !title.isEmpty { store.renameArea(area.id, to: title) }
        if let section = string(params, "section") {
            guard ["work", "personal"].contains(section) else { throw Failure("section is work or personal.") }
            setMeta("areaSections", area.id, section)
        }
        if params["icon"] != nil { setMeta("icons", area.id, string(params, "icon")) }
        return areaInfo(store.area(area.id)!)
    }

    /// A project by id or (case-insensitive) title.
    static func project(_ key: String) throws -> TaskItem {
        if let t = store.task(key), t.isProject { return t }
        if let t = store.tasks.first(where: { $0.isProject && $0.status != .trashed && $0.title.caseInsensitiveCompare(key) == .orderedSame }) { return t }
        throw Failure("No project with the id or title “\(key)”.", status: 404)
    }

    static func projectHome(_ id: String) throws -> [String: Any] {
        let p = try project(id)
        guard p.isProject else { throw Failure("\(p.title) isn't a project.") }
        var out = store.projectHome(p.id)
        if let at = out["standing-at"] as? Double { out["standing-at"] = timestamp(Date(timeIntervalSince1970: at)) ?? "" }
        let body = store.projectBody(p)
        out["markdown"] = body.markdown
        out["blocks"] = body.blocks.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) } ?? NSNull()
        out["project"] = encode(p)
        out["pages"] = store.docs().filter { $0.parentID == p.id }.map { encode($0) }
        out["meetings"] = store.meetings(p.id)
        return out
    }

    static func updateProjectHome(_ id: String, _ raw: Params, source: String?) throws -> [String: Any] {
        let params = normalize(raw)
        let p = try project(id)
        guard p.isProject else { throw Failure("\(p.title) isn't a project.") }
        if params["priorities"] != nil || params["standing"] != nil {
            store.setProjectHome(p.id, priorities: string(params, "priorities"), standing: string(params, "standing"),
                                 by: Agents.canonical(string(params, "agent") ?? source))
        }
        if params["markdown"] != nil || params["append-markdown"] != nil || params["blocks"] != nil {
            _ = store.projectBody(p)
            _ = try updatePage(p.id, raw, source: source)
        }
        return try projectHome(p.id)
    }

    static func meetingFields(_ raw: Params) -> [String: String] {
        var out: [String: String] = [:]
        for key in ["title", "date", "url", "source", "summary", "status", "problem"] { if let v = string(normalize(raw), key) { out[key] = v } }
        // items: a list of {kind, text, who?, quote?, at?, sure}, kept as JSON.
        if let items = raw["items"] as? [Any], let data = try? JSONSerialization.data(withJSONObject: items) { out["items"] = String(data: data, encoding: .utf8) }
        return out
    }

    // MARK: - Areas

    static func tags() -> [String] { store.allTags }

    // MARK: - Showing

    /// Brings Things 4 forward on a list ("today", a project or area id/name) or a to-do.
    static func show(id: String?, query: String?) throws {
        let controller = MainWindowController.active ?? .shared
        controller.showWindow(nil)
        controller.window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        let key = (id ?? query ?? "").trimmingCharacters(in: .whitespaces)
        if key.isEmpty { return }
        if let builtin = BuiltinList(rawValue: key.lowercased()) { AppState.shared.selection = .builtin(builtin); return }
        if let area = store.area(key) ?? store.areas.first(where: { $0.title.caseInsensitiveCompare(key) == .orderedSame }) {
            AppState.shared.selection = .area(area.id); return
        }
        let task = store.task(key) ?? store.search(key).first
        guard let task else { throw Failure("Nothing called “\(key)”.", status: 404) }
        if task.isProject { AppState.shared.selection = .project(task.id); return }
        NotificationCenter.default.post(name: .openTask, object: task.id, userInfo: ["edit": true])
    }
}
