import AppKit
import Quartz

/// Opens files the workspace shows (chat file cards): Quick Look for a file on the Mac, Finder to
/// reveal it, and engine files downloaded into ~/Downloads first. Only files in the home folder.
final class FileOpener: NSObject, QLPreviewPanelDataSource {
    static let shared = FileOpener()
    private var previewing: URL?

    /// A path inside the home folder, with ~ expanded and symlinks resolved; nil otherwise.
    static func safeURL(_ raw: String) -> URL? {
        let expanded = (raw as NSString).expandingTildeInPath
        guard expanded.hasPrefix("/") else { return nil }
        let url = URL(fileURLWithPath: expanded).standardizedFileURL.resolvingSymlinksInPath()
        let home = FileManager.default.homeDirectoryForCurrentUser.standardizedFileURL.resolvingSymlinksInPath().path
        guard url.path == home || url.path.hasPrefix(home + "/") else { return nil }
        return url
    }

    func open(path: String, reveal: Bool) -> (Int, [String: Any]) {
        guard let url = Self.safeURL(path) else { return (403, ["error": "Only files in your home folder can be opened."]) }
        guard FileManager.default.fileExists(atPath: url.path) else { return (404, ["error": "There's no file at \(path)."]) }
        show(url, reveal: reveal)
        return (200, ["ok": true, "path": url.path])
    }

    func show(_ url: URL, reveal: Bool) {
        var isDir: ObjCBool = false
        FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir)
        if reveal { NSWorkspace.shared.activateFileViewerSelecting([url]); return }
        if isDir.boolValue || url.pathExtension == "app" { NSWorkspace.shared.open(url); return }
        guard let panel = QLPreviewPanel.shared() else { NSWorkspace.shared.open(url); return }
        previewing = url
        panel.dataSource = self
        panel.reloadData()
        panel.makeKeyAndOrderFront(nil)
    }

    /// An engine file (plain-embed://app/api/artifacts/<id>): saved to ~/Downloads under its
    /// own name (" 2" on a clash), then opened or revealed.
    func download(url: String, name: String?, reveal: Bool, via embed: PlainEmbedSchemeHandler, done: @escaping (Int, [String: Any]) -> Void) {
        guard let parsed = URL(string: url), parsed.scheme == "plain-embed", parsed.path.hasPrefix("/api/") else {
            done(400, ["error": "That isn't a file from Dee."]); return
        }
        embed.fetchData(path: parsed.path + (parsed.query.map { "?" + $0 } ?? "")) { status, data in
            guard status < 300, let data else { done(status >= 300 ? status : 502, ["error": "Couldn't get the file from Dee."]); return }
            let downloads = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Downloads")
            let base = (name?.isEmpty == false ? name! : parsed.lastPathComponent).replacingOccurrences(of: "/", with: "-")
            var target = downloads.appendingPathComponent(base)
            var n = 2
            let stem = (base as NSString).deletingPathExtension, ext = (base as NSString).pathExtension
            while FileManager.default.fileExists(atPath: target.path) {
                target = downloads.appendingPathComponent(ext.isEmpty ? "\(stem) \(n)" : "\(stem) \(n).\(ext)"); n += 1
            }
            do { try data.write(to: target) } catch { done(500, ["error": "Couldn't save it to Downloads."]); return }
            self.show(target, reveal: reveal)
            done(200, ["ok": true, "path": target.path])
        }
    }

    func numberOfPreviewItems(in panel: QLPreviewPanel!) -> Int { previewing == nil ? 0 : 1 }
    func previewPanel(_ panel: QLPreviewPanel!, previewItemAt index: Int) -> QLPreviewItem! { previewing as NSURL? }
}
