import Foundation

/// Keeps Notification Center (and the Dock) showing the current app icon.
///
/// Notification Center asks IconServices for the icon *by bundle ID*. That cache entry's key is
/// only a hash of "com.tanay.things4" (a name-based UUID), so it survives every rebuild: a
/// new icon in a new build replaced some sizes, but the ones notifications use (26–32 pt @2x) kept
/// the old artwork. Killing usernoted or re-registering with lsregister doesn't clear it.
/// IconServices' own eviction request does, without admin rights; it's sent once whenever the
/// icon files in the bundle change (and by `Things4 --refresh-icon-cache`, which install runs).
enum IconCache {
    private static let key = "iconFingerprint"

    /// The bundle's icon files: names, sizes and modification dates.
    static var fingerprint: String {
        guard let resources = Bundle.main.resourceURL else { return "" }
        return ["AppIcon.icns", "Assets.car"].map { name -> String in
            let attrs = try? FileManager.default.attributesOfItem(atPath: resources.appendingPathComponent(name).path)
            let size = (attrs?[.size] as? NSNumber)?.intValue ?? 0
            let date = (attrs?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0
            return "\(name):\(size):\(Int(date))"
        }.joined(separator: "|")
    }

    /// At launch: evict IconServices' cache when this bundle's icon differs from the last one seen.
    static func refreshIfIconChanged() {
        guard Bundle.main.bundleIdentifier != nil else { return }
        let now = fingerprint
        guard !now.isEmpty, UserDefaults.standard.string(forKey: key) != now else { return }
        if evict() { UserDefaults.standard.set(now, forKey: key) }
    }

    /// Asks iconservicesd to drop its cached icons (all apps; they're re-rendered on demand).
    @discardableResult
    static func evict() -> Bool {
        guard let handle = dlopen("/System/Library/PrivateFrameworks/IconServices.framework/IconServices", RTLD_NOW),
              let symbol = dlsym(handle, "_ISInvalidateCacheEntries") else { return false }
        typealias Invalidate = @convention(c) () -> Void
        unsafeBitCast(symbol, to: Invalidate.self)()
        return true
    }
}
