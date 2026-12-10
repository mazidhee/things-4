import AppKit
import EventKit

/// The settings the workspace's Settings sheet reads and changes (GET/PATCH /v1/settings), and
/// the honest status of what Dee reads on this Mac (GET /v1/settings/connections).
enum SettingsAPI {
    static func get() -> [String: Any] {
        [
            "appearance": Preferences.appearance.rawValue,
            "darkTheme": Preferences.darkTheme.rawValue,
            "textScale": Double(Preferences.textScale),
            "logImmediately": Preferences.logImmediately,
            "groupToday": Preferences.groupToday,
            "askWhereLeftOff": Preferences.askWhereLeftOff,
            "quickEntry": Preferences.quickEntryEnabled,
            "dockBadge": Preferences.showDockBadge,
            "menuBar": Preferences.menuBarEnabled,
            "calendars": Preferences.calendarsEnabled,
            "remindersSync": Preferences.remindersSync,
            "apiEnabled": Preferences.apiEnabled,
            "apiPort": Int(Preferences.apiPort),
            "database": TaskStore.shared.databaseURL.path,
            "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
            "build": Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
        ]
    }

    static func patch(_ body: [String: Any]) throws -> [String: Any] {
        for (key, value) in body {
            switch key {
            case "appearance":
                guard let v = value as? String, let mode = AppearanceMode(rawValue: v) else { throw ThingsAPI.Failure("appearance is system, light or dark.") }
                Preferences.appearance = mode
            case "darkTheme":
                guard let v = value as? String, let theme = DarkTheme(rawValue: v) else { throw ThingsAPI.Failure("darkTheme is graphite, midnight, slate or espresso.") }
                Preferences.darkTheme = theme
            case "textScale":
                guard let v = value as? Double, (0.8...1.4).contains(v) else { throw ThingsAPI.Failure("textScale is between 0.8 and 1.4.") }
                Preferences.textScale = CGFloat(v)
            case "logImmediately": Preferences.logImmediately = value as? Bool ?? true
            case "groupToday": Preferences.groupToday = value as? Bool ?? false
            case "askWhereLeftOff": Preferences.askWhereLeftOff = value as? Bool ?? true
            case "quickEntry": Preferences.quickEntryEnabled = value as? Bool ?? true
            case "dockBadge": Preferences.showDockBadge = value as? Bool ?? true
            case "menuBar": Preferences.menuBarEnabled = value as? Bool ?? true
            case "calendars": Preferences.calendarsEnabled = value as? Bool ?? false
            case "remindersSync": Preferences.remindersSync = value as? Bool ?? false
            default: throw ThingsAPI.Failure("Unknown setting \(key).")
            }
        }
        NotificationCenter.default.post(name: .preferencesChanged, object: nil)
        return get()
    }

    private static func installed(_ bundleID: String) -> Bool {
        NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) != nil
    }

    private static func access(_ status: EKAuthorizationStatus) -> (String, String) {
        switch status {
        case .fullAccess, .authorized: return ("ok", "Allowed")
        case .denied, .restricted: return ("off", "Not allowed. Change it in System Settings › Privacy & Security.")
        case .writeOnly: return ("warn", "Can add, can't read")
        default: return ("off", "Not asked yet")
        }
    }

    /// Each source Dee reads, with a dot (ok / warn / off) and a line saying why.
    static func connections() -> [[String: Any]] {
        let fda = EngineSupervisor.shared.hasFullDiskAccess
        let calendar = access(EKEventStore.authorizationStatus(for: .event))
        let reminders = access(EKEventStore.authorizationStatus(for: .reminder))
        var out: [[String: Any]] = [
            ["name": "Mail", "state": fda ? "ok" : "off", "detail": fda ? "Dee reads Apple Mail on this Mac" : "Needs Full Disk Access for Things 4", "fix": fda ? "" : "fda"],
            ["name": "Calendar", "state": calendar.0, "detail": calendar.1, "fix": calendar.0 == "ok" ? "" : "calendar"],
            ["name": "Reminders", "state": reminders.0, "detail": reminders.0 == "ok" ? (Preferences.remindersSync ? "Allowed · syncing with Things 4" : "Allowed · sync is off") : reminders.1, "fix": reminders.0 == "ok" ? "" : "reminders"]
        ]
        for (name, ids) in [("WhatsApp", ["net.whatsapp.WhatsApp", "desktop.WhatsApp"]), ("Microsoft Teams", ["com.microsoft.teams2", "com.microsoft.teams"]),
                            ("Outlook", ["com.microsoft.Outlook"]), ("Tide", ["com.tide.app", "app.tide.mac"])] {
            let has = ids.contains(where: installed)
            out.append(["name": name, "state": has ? (fda ? "ok" : "warn") : "off",
                        "detail": has ? (fda ? "Installed · Dee can read it" : "Installed · Dee needs Full Disk Access to read it") : "Not installed on this Mac",
                        "fix": has && !fda ? "fda" : ""])
        }
        return out
    }
}

/// The Calendar page: events for any range, and the calendars to show or hide.
enum CalendarAPI {
    static func events(from: String?, to: String?) throws -> [[String: Any]] {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.timeZone = .current
        guard let start = from.flatMap(f.date(from:)) ?? Optional(Date().startOfDay),
              let end = to.flatMap(f.date(from:)) ?? Optional(Date().startOfDay.addingDays(7)) else { throw ThingsAPI.Failure("from and to are YYYY-MM-DD.") }
        let days = Calendar.current.dateComponents([.day], from: start, to: end).day ?? 0
        guard days >= 0, days <= 45 else { throw ThingsAPI.Failure("Ask for at most 45 days at a time.") }
        if let fake = ProcessInfo.processInfo.environment["THINGS4_FAKE_EVENTS"] {
            let today = Date().startOfDay
            var out = [("Standup", 570, 585, "#337EA9"), ("1:1 with Feyikemi", 840, 870, "#9065B0"), ("Ops review prep", 960, 1020, "#448361")].map { (title, s, e, color) -> [String: Any] in
                ["id": title, "title": title, "start": ThingsAPI.timestamp(today.addingTimeInterval(Double(s) * 60)) ?? "",
                 "end": ThingsAPI.timestamp(today.addingTimeInterval(Double(e) * 60)) ?? "", "all-day": false, "calendar": "Work", "color": color]
            }
            // THINGS4_FAKE_EVENTS=tide adds a study block as Wren writes it: its notes carry the Tide link.
            if fake == "tide" {
                let notes = "Booleans and None\ntide://agenda?item=l-a1b2c3&block=b-77\n\nPlanned with Plain"
                out.append(["id": "study-1", "title": "Tide Learn · Python", "start": ThingsAPI.timestamp(today.addingTimeInterval(660 * 60)) ?? "",
                            "end": ThingsAPI.timestamp(today.addingTimeInterval(705 * 60)) ?? "", "all-day": false, "calendar": "Plan", "color": "#D9730D",
                            "tide": TideLink.find(notes) ?? ""])
            }
            return out
        }
        guard Preferences.calendarsEnabled else { return [] }
        var out: [[String: Any]] = []
        for offset in 0...days {
            for event in CalendarService.shared.events(on: start.addingDays(offset)) {
                var row: [String: Any] = ["id": event.id, "title": event.title, "start": ThingsAPI.timestamp(event.start) ?? "", "end": ThingsAPI.timestamp(event.end) ?? "",
                                          "all-day": event.isAllDay, "calendar": event.calendarTitle, "color": event.color.hexString]
                if let link = event.tideLink { row["tide"] = link }
                out.append(row)
            }
        }
        return out
    }

    static func calendars() -> [[String: Any]] {
        let hidden = Preferences.hiddenCalendarIDs
        return CalendarService.shared.calendarsBySource().flatMap { group in
            group.calendars.map { cal -> [String: Any] in
                ["id": cal.calendarIdentifier, "title": cal.title, "account": group.source,
                 "color": NSColor(cgColor: cal.cgColor)?.hexString ?? "#888888", "shown": !hidden.contains(cal.calendarIdentifier)]
            }
        }
    }

    static func setShown(_ id: String, _ shown: Bool) -> [[String: Any]] {
        var hidden = Preferences.hiddenCalendarIDs
        if shown { hidden.remove(id) } else { hidden.insert(id) }
        Preferences.hiddenCalendarIDs = hidden
        return calendars()
    }
}
