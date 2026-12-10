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
