import AppKit
import WebKit

/// The new workspace design: a web interface (things4/web) shown inside the Things window.
/// It reads and writes through the same API routes as agents, in-process and without a
/// token, so every change goes through TaskStore: one source of truth, with undo.
final class WorkspaceViewController: NSViewController, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private(set) var webView: WKWebView!
    /// Plain's chat, served into the page (⌘J and agents' Chat tabs).
    let plainEmbed = PlainEmbedSchemeHandler()
    private var changeTimer: Timer?

    /// The built interface inside the app bundle, or a dev server from THINGS4_WEB_URL.
    static var entryURL: URL? {
        if let dev = ProcessInfo.processInfo.environment["THINGS4_WEB_URL"], let url = URL(string: dev) { return url }
        return Bundle.main.resourceURL?.appendingPathComponent("web/index.html")
    }

    static var isAvailable: Bool {
        guard let url = entryURL else { return false }
        return !url.isFileURL || FileManager.default.fileExists(atPath: url.path)
    }

    override func loadView() {
        let config = WKWebViewConfiguration()
        let controller = WKUserContentController()
        controller.add(WeakHandler(self), name: "things")
        // The interface knows it's inside the app before any of its scripts run.
        controller.addUserScript(WKUserScript(source: "window.__THINGS_NATIVE__ = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController = controller
        config.setURLSchemeHandler(plainEmbed, forURLScheme: PlainEmbedSchemeHandler.scheme)
        config.setURLSchemeHandler(FileSchemeHandler.shared, forURLScheme: FileSchemeHandler.scheme)
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        let web = WorkspaceWebView(frame: NSRect(x: 0, y: 0, width: 1240, height: 800), configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        web.allowsBackForwardNavigationGestures = false
        webView = web
        view = web
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        NotificationCenter.default.addObserver(self, selector: #selector(storeChanged), name: .storeDidChange, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(storeChanged), name: .preferencesChanged, object: nil)
        guard let url = Self.entryURL else { return }
        if url.isFileURL {
            webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        } else {
            webView.load(URLRequest(url: url))
        }
    }

    deinit { NotificationCenter.default.removeObserver(self) }

    /// Tells the interface to refetch; several quick changes become one refresh.
    @objc private func storeChanged() {
        changeTimer?.invalidate()
        changeTimer = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: false) { [weak self] _ in
            self?.webView.evaluateJavaScript("window.__thingsChanged && window.__thingsChanged()")
        }
    }

    /// Messages: {id, method, path, body} → the API → window.__thingsReply(id, status, body).
    /// {native: "…"} asks the app to do something only it can (Quick Entry, settings, the old design).
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let object = message.body as? [String: Any] else { return }
        if let action = object["native"] as? String {
            native(action, object)
            return
        }
        guard let id = object["id"] as? Int, let method = object["method"] as? String, let path = object["path"] as? String else { return }
        // An agent's new message while Things 4 is in the background: a desktop notification.
        if method.uppercased() == "POST", path.hasSuffix("/ui/notify") {
            let body = object["body"] as? [String: Any] ?? [:]
            let r = AgentNotifier.post(title: body["title"] as? String ?? "Things 4", body: body["body"] as? String ?? "",
                                       page: body["page"] as? String, id: body["id"] as? String)
            let payload = (try? JSONSerialization.data(withJSONObject: r.1)).flatMap { String(data: $0, encoding: .utf8) } ?? "null"
            webView.evaluateJavaScript("window.__thingsReply(\(id), \(r.0), \(payload))")
            return
        }
        // Opening a file card: Quick Look, Finder, or download from Dee first.
        if method.uppercased() == "POST", path.hasSuffix("/ui/open") {
            let body = object["body"] as? [String: Any] ?? [:]
            let reveal = body["reveal"] as? Bool ?? false
            let reply: (Int, [String: Any]) -> Void = { [weak self] status, json in
                let payload = (try? JSONSerialization.data(withJSONObject: json)).flatMap { String(data: $0, encoding: .utf8) } ?? "null"
                self?.webView.evaluateJavaScript("window.__thingsReply(\(id), \(status), \(payload))")
            }
            if let path = body["path"] as? String { let r = FileOpener.shared.open(path: path, reveal: reveal); reply(r.0, r.1) }
            else if let url = body["url"] as? String { FileOpener.shared.download(url: url, name: body["name"] as? String, reveal: reveal, via: plainEmbed, done: reply) }
            else { reply(400, ["error": "Send path or url."]) }
            return
        }
        // /plain/… goes to Plain's own API (Claude Code sessions), answered when Plain replies.
        if path.hasPrefix("/plain/") {
            let body = object["body"].flatMap { $0 is NSNull ? nil : try? JSONSerialization.data(withJSONObject: $0) }
            plainEmbed.callPlain(method: method.uppercased(), path: String(path.dropFirst("/plain".count)), body: body) { [weak self] status, json in
                let payload = json.flatMap { try? JSONSerialization.data(withJSONObject: $0, options: [.fragmentsAllowed]) }.flatMap { String(data: $0, encoding: .utf8) } ?? "null"
                self?.webView.evaluateJavaScript("window.__thingsReply(\(id), \(status), \(payload))")
            }
            return
        }
        // Tide's "studying now": answered when Tide replies, never holding the main thread.
        if method.uppercased() == "GET", path == "/tide/now" {
            let request = HTTPRequest(method: "GET", path: path, query: [:], headers: [:], body: Data())
            APIServer.shared.respondLater(to: request, trusted: true) { [weak self] response in
                let payload = response.body.flatMap { try? JSONSerialization.data(withJSONObject: $0, options: [.fragmentsAllowed]) }
                    .flatMap { String(data: $0, encoding: .utf8) } ?? "null"
                DispatchQueue.main.async { self?.webView.evaluateJavaScript("window.__thingsReply(\(id), \(response.status), \(payload))") }
            }
            return
        }
        var bodyData = Data()
        if let body = object["body"], !(body is NSNull) {
            bodyData = (try? JSONSerialization.data(withJSONObject: body, options: [.fragmentsAllowed])) ?? Data()
        }
        var query: [String: Any] = [:]
        var cleanPath = path
        if let mark = path.firstIndex(of: "?") {
            cleanPath = String(path[..<mark])
            for pair in path[path.index(after: mark)...].split(separator: "&") {
                let bits = pair.split(separator: "=", maxSplits: 1).map { String($0).removingPercentEncoding ?? String($0) }
                if bits.count == 2 { query[bits[0]] = bits[1] }
            }
        }
        let request = HTTPRequest(method: method.uppercased(), path: cleanPath, query: query, headers: [:], body: bodyData)
        let response = APIServer.shared.respond(to: request, trusted: true)
        let payload = response.body.flatMap { try? JSONSerialization.data(withJSONObject: $0, options: [.fragmentsAllowed, .withoutEscapingSlashes]) }
            .flatMap { String(data: $0, encoding: .utf8) } ?? "null"
        webView.evaluateJavaScript("window.__thingsReply(\(id), \(response.status), \(payload))")
    }

    /// The workspace's own Settings sheet (Notion-style), from ⌘, and ⋯ › Settings.
    func openSettings(section: String? = nil) {
        webView.evaluateJavaScript("window.__thingsSettings && window.__thingsSettings(\(section.map { AppDelegate.jsString($0) } ?? "null"))")
    }

    /// Shows a page of the workspace ("agent:Work", "project:…").
    func open(page: String) {
        let hash = page.addingPercentEncoding(withAllowedCharacters: .urlFragmentAllowed) ?? page
        webView.evaluateJavaScript("location.hash = \(AppDelegate.jsString(hash))")
    }

    private func native(_ action: String, _ object: [String: Any]) {
        switch action {
        case "quickEntry": QuickEntryWindowController.shared.toggle()
        case "closeWindow": view.window?.performClose(nil)
        case "settings": openSettings()
        case "revealDatabase": NSWorkspace.shared.activateFileViewerSelecting([TaskStore.shared.databaseURL])
        case "backupNow":
            let dir = TaskStore.shared.databaseURL.deletingLastPathComponent().appendingPathComponent("Backups")
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let f = DateFormatter(); f.dateFormat = "yyyyMMdd-HHmmss"
            let target = dir.appendingPathComponent("things4-\(f.string(from: Date())).sqlite")
            let p = Process(); p.executableURL = URL(fileURLWithPath: "/usr/bin/sqlite3")
            p.arguments = ["-readonly", TaskStore.shared.databaseURL.path, ".backup '\(target.path)'"]
            try? p.run(); p.waitUntilExit()
            NSWorkspace.shared.activateFileViewerSelecting([target])
        case "classicSettings": SettingsWindowController.shared.showWindow(nil)
        case "classic": MainWindowController.setDesign(newDesign: false)
        case "exportPDF", "saveFile", "importNotion":
            PageTransfer.handle(action, object, window: view.window) { [weak self] result in
                let payload = (try? JSONSerialization.data(withJSONObject: result)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
                self?.webView.evaluateJavaScript("window.__thingsNativeDone && window.__thingsNativeDone(\(payload))")
            }
        case "snap":
            // Web tests: a PNG of the web view (works with the display asleep).
            guard let path = object["path"] as? String else { break }
            webView.takeSnapshot(with: nil) { image, _ in
                if let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let data = rep.representation(using: .png, properties: [:]) {
                    try? data.write(to: URL(fileURLWithPath: path))
                }
            }
        case "log": print(object["text"] as? String ?? ""); fflush(stdout)
        case "done":
            let failures = object["failures"] as? Int ?? 1
            print(failures == 0 ? "All web checks passed." : "\(failures) web check(s) failed.")
            fflush(stdout)
            exit(failures == 0 ? 0 : 1)
        case "drag":
            // The top bar is web content, so the page asks for the window drag itself.
            if let web = webView as? WorkspaceWebView, let down = web.lastMouseDown { view.window?.performDrag(with: down) }
        case "zoom": view.window?.performZoom(nil)
        case "fullscreen": view.window?.toggleFullScreen(nil)
        case "planDay": PlanDayWindowController.shared.show()
        case "shutdown": ShutdownController.shared.show()
        case "review": WeeklyReviewController.shared.show()
        case "turnIntoTasks": ScratchpadReviewController.shared.show()
        case "breakDown": if let id = object["id"] as? String { BreakDownController.shared.show(taskID: id) }
        case "focus": if let id = object["id"] as? String { FocusTimer.shared.start(taskID: id, minutes: object["minutes"] as? Int ?? 25) }
        case "undo": TaskStore.shared.undoManager.undo()
        case "redo": TaskStore.shared.undoManager.redo()
        case "open":
            if let raw = object["url"] as? String, let url = URL(string: raw) { NSWorkspace.shared.open(url) }
        default: NSLog("Things 4 web: unknown native action \(action)")
        }
    }

    // Links to other sites open in the browser; the interface itself stays put.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if navigationAction.navigationType == .linkActivated, let url = navigationAction.request.url, !url.isFileURL {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    // alert(), confirm() and prompt() from the page become native sheets.
    /// `<input type="file">` (cover and icon uploads): WebKit shows nothing unless the app opens the panel itself.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        if let window = view.window {
            panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
        } else {
            completionHandler(panel.runModal() == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.runModal()
        completionHandler()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        completionHandler(Prompt.text(title: prompt, message: "", placeholder: "", initial: defaultText ?? "", button: "OK"))
    }

    /// Avoids a retain cycle between the content controller and this view controller.
    private final class WeakHandler: NSObject, WKScriptMessageHandler {
        weak var target: WKScriptMessageHandler?
        init(_ target: WKScriptMessageHandler) { self.target = target }
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            target?.userContentController(controller, didReceive: message)
        }
    }
}

/// Remembers the last mouse-down so a drag that starts on the web top bar can move the window.
final class WorkspaceWebView: WKWebView {
    private(set) var lastMouseDown: NSEvent?

    /// ⌘T, ⌘W and ⌘⇧[ / ⌘⇧] belong to the workspace's tabs (as in Notion), not the window menu.
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let key = event.charactersIgnoringModifiers?.lowercased() ?? ""
        var action: String?
        if flags == .command, key == "t" { action = "new" }
        else if flags == .command, key == "w" { action = "close" }
        else if flags == [.command, .shift], key == "[" || key == "{" { action = "prev" }
        else if flags == [.command, .shift], key == "]" || key == "}" { action = "next" }
        else if flags == .command, key == "[" { action = "back" }
        else if flags == .command, key == "]" { action = "forward" }
        if let action, window != nil, !isHiddenOrHasHiddenAncestor {
            evaluateJavaScript("window.__thingsTab && window.__thingsTab('\(action)')")
            return true
        }
        return super.performKeyEquivalent(with: event)
    }
    override func mouseDown(with event: NSEvent) {
        lastMouseDown = event
        super.mouseDown(with: event)
    }
}

extension NSColor {
    /// "#RRGGBB" in sRGB, for the web interface.
    var hexString: String {
        guard let rgb = usingColorSpace(.sRGB) else { return "#888888" }
        return String(format: "#%02X%02X%02X", Int(rgb.redComponent * 255), Int(rgb.greenComponent * 255), Int(rgb.blueComponent * 255))
    }
}
