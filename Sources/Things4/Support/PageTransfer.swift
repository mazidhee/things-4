import AppKit
import UniformTypeIdentifiers
import WebKit

/// Pages in and out of Things 4: export a page to PDF or Markdown, import a Notion export.
/// The web interface asks with {native: "exportPDF" | "saveFile" | "importNotion"} and hears back
/// through window.__thingsNativeDone({action, ok, path?, page?, error?, …}).
enum PageTransfer {
    static func handle(_ action: String, _ object: [String: Any], window: NSWindow?, reply: @escaping ([String: Any]) -> Void) {
        let path = (object["path"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        switch action {
        case "saveFile":
            let name = object["name"] as? String ?? "Untitled.md"
            chooseTarget(name: name, type: UTType(filenameExtension: (name as NSString).pathExtension) ?? .plainText, path: path, window: window) { url in
                guard let url else { return reply(["action": action, "ok": false, "cancelled": true]) }
                do {
                    try (object["text"] as? String ?? "").write(to: url, atomically: true, encoding: .utf8)
                    reply(["action": action, "ok": true, "path": url.path])
                } catch { reply(["action": action, "ok": false, "error": error.localizedDescription]) }
            }
        case "exportPDF":
            chooseTarget(name: object["name"] as? String ?? "Untitled.pdf", type: .pdf, path: path, window: window) { url in
                guard let url else { return reply(["action": action, "ok": false, "cancelled": true]) }
                PDFPrinter.shared.print(html: object["html"] as? String ?? "", to: url, window: window) { ok, error in
                    var r: [String: Any] = ["action": action, "ok": ok, "path": url.path]
                    if let error { r["error"] = error }
                    reply(r)
                }
            }
        case "importNotion":
            chooseSource(path: path, window: window) { url in
                guard let url else { return reply(["action": action, "ok": false, "cancelled": true]) }
                do {
                    // Into the page that's open (as its sub-pages), or at the top of the section.
                    let parent = (object["parent"] as? String).flatMap { TaskStore.shared.doc($0)?.id }
                    let section = parent.flatMap { TaskStore.shared.doc($0)?.section } ?? object["section"] as? String ?? "private"
                    let r = try NotionImporter().run(url, section: section, parent: parent)
                    reply(["action": action, "ok": true, "page": r.top, "pages": r.pages, "databases": r.databases, "rows": r.rows])
                } catch { reply(["action": action, "ok": false, "error": error.localizedDescription]) }
            }
        default: break
        }
    }

    private static func chooseTarget(name: String, type: UTType, path: String?, window: NSWindow?, _ done: @escaping (URL?) -> Void) {
        if let path { return done(URL(fileURLWithPath: path)) }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        panel.allowedContentTypes = [type]
        panel.canCreateDirectories = true
        if let window { panel.beginSheetModal(for: window) { done($0 == .OK ? panel.url : nil) } }
        else { done(panel.runModal() == .OK ? panel.url : nil) }
    }

    private static func chooseSource(path: String?, window: NSWindow?, _ done: @escaping (URL?) -> Void) {
        if let path { return done(URL(fileURLWithPath: path)) }
        let panel = NSOpenPanel()
        panel.message = "Choose a Notion export: the .zip Notion emailed you (Markdown & CSV), or its unzipped folder."
        panel.prompt = "Import"
        panel.canChooseFiles = true
        panel.canChooseDirectories = true
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = [.zip, .folder]
        if let window { panel.beginSheetModal(for: window) { done($0 == .OK ? panel.url : nil) } }
        else { done(panel.runModal() == .OK ? panel.url : nil) }
    }
}

/// Lays the page's HTML out in an off-screen web view, makes one tall PDF of it, and cuts that into
/// paper-sized pages, breaking between blocks (not through a line) wherever it can.
final class PDFPrinter: NSObject, WKNavigationDelegate {
    static let shared = PDFPrinter()
    private var web: WKWebView?
    private var holder: NSWindow?
    private var job: (url: URL, done: (Bool, String?) -> Void)?
    private let width: CGFloat = 700

    func print(html: String, to url: URL, window: NSWindow?, done: @escaping (Bool, String?) -> Void) {
        let config = WKWebViewConfiguration()
        // Images and files in the page are served from the database.
        config.setURLSchemeHandler(FileSchemeHandler.shared, forURLScheme: FileSchemeHandler.scheme)
        let web = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: 1000), configuration: config)
        web.navigationDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        let holder = NSWindow(contentRect: NSRect(x: -10000, y: -10000, width: width, height: 1000), styleMask: [.borderless], backing: .buffered, defer: false)
        holder.isReleasedWhenClosed = false
        holder.contentView = web
        self.web = web; self.holder = holder
        job = (url, done)
        web.loadHTMLString(html, baseURL: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // Fonts (KaTeX, the page's) settle first.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in self?.measure() }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(false, error.localizedDescription) }

    /// The page's height, and where it may break: under each block, list item, table row and line of code.
    private func measure() {
        let js = """
        (() => { const y = window.scrollY, out = new Set();
          document.querySelectorAll('.page-head, .bn-block-outer, .bn-block-content, li, tr, pre, .xbacklink, .xdb, p').forEach(e => { const r = e.getBoundingClientRect(); out.add(Math.round(r.top + y)); out.add(Math.round(r.bottom + y)) });
          // Never straight after a heading (it would sit alone at the foot of a page).
          const heads = [...document.querySelectorAll('[data-content-type="heading"], h1.title')].map(e => e.getBoundingClientRect().bottom + y)
          const ok = b => !heads.some(h => Math.abs(h - b) < 14)
          return { height: Math.ceil(document.documentElement.scrollHeight), breaks: [...out].filter(ok).sort((a, b) => a - b) } })()
        """
        web?.evaluateJavaScript(js) { [weak self] result, error in
            guard let self, let web = self.web, let info = result as? [String: Any], let height = (info["height"] as? NSNumber)?.doubleValue else {
                self?.finish(false, error?.localizedDescription ?? "Couldn't lay the page out."); return
            }
            let breaks = (info["breaks"] as? [NSNumber] ?? []).map { CGFloat($0.doubleValue) }
            web.frame.size.height = CGFloat(height)
            self.slices = self.cut(height: CGFloat(height), breaks: breaks)
            self.parts = []
            self.renderNext()
        }
    }

    private var slices: [(top: CGFloat, bottom: CGFloat)] = []
    private var parts: [Data] = []
    private var paper: CGRect {
        let us = Locale.current.measurementSystem == .us
        return CGRect(x: 0, y: 0, width: us ? 612 : 595.28, height: us ? 792 : 841.89)
    }
    private let margin: CGFloat = 50
    private var scale: CGFloat { (paper.width - margin * 2) / width }

    /// Where each paper page starts and ends (in CSS pixels): the lowest break that fits; a block
    /// taller than a page is cut.
    private func cut(height: CGFloat, breaks: [CGFloat]) -> [(top: CGFloat, bottom: CGFloat)] {
        let pageCSS = (paper.height - margin * 2) / scale
        var out: [(CGFloat, CGFloat)] = [], top: CGFloat = 0
        while top < height - 1 {
            var bottom = min(height, top + pageCSS)
            if bottom < height, let b = breaks.last(where: { $0 > top + pageCSS * 0.4 && $0 <= top + pageCSS }) { bottom = b }
            out.append((top, bottom)); top = bottom
        }
        return out
    }

    /// One PDF per slice, so each paper page carries only its own text (a clipped tall page would
    /// carry all of it, hidden, which search and copy then find).
    private func renderNext() {
        guard let web else { return }
        guard parts.count < slices.count else { return assemble() }
        let s = slices[parts.count]
        let config = WKPDFConfiguration()
        config.rect = CGRect(x: 0, y: s.top, width: width, height: s.bottom - s.top)
        web.createPDF(configuration: config) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let data): self.parts.append(data); self.renderNext()
            case .failure(let e): self.finish(false, e.localizedDescription)
            }
        }
    }

    private func assemble() {
        guard let job else { return }
        var paper = self.paper
        guard let ctx = CGContext(job.url as CFURL, mediaBox: &paper, nil) else { return finish(false, "Couldn't write \(job.url.path).") }
        for (i, data) in parts.enumerated() {
            guard let provider = CGDataProvider(data: data as CFData), let page = CGPDFDocument(provider)?.page(at: 1) else { continue }
            let box = page.getBoxRect(.mediaBox), h = slices[i].bottom - slices[i].top
            ctx.beginPDFPage(nil)
            ctx.saveGState()
            ctx.translateBy(x: margin, y: paper.height - margin - h * scale)
            ctx.scaleBy(x: scale * self.width / box.width, y: scale * h / box.height)
            ctx.translateBy(x: -box.minX, y: -box.minY)
            ctx.drawPDFPage(page)
            ctx.restoreGState()
            ctx.endPDFPage()
        }
        ctx.closePDF()
        finish(true, nil)
    }

    private func finish(_ ok: Bool, _ error: String?) {
        let done = job?.done
        job = nil
        holder?.contentView = nil
        holder?.close()
        web = nil; holder = nil
        done?(ok, error)
    }
}

/// A Notion export (Markdown & CSV, zipped or not) → pages in the same tree, databases from the
/// CSVs (rows' own pages too), links between pages kept as page links.
struct NotionImporter {
    struct Failure: LocalizedError { let errorDescription: String? }
    struct Result { var top: String; var pages: Int; var databases: Int; var rows: Int }

    private let fm = FileManager.default
    private let store = TaskStore.shared

    /// `parent`: the page the import goes inside (nil: the top of the section).
    func run(_ source: URL, section: String, parent top: String? = nil) throws -> Result {
        let root = try unpack(source)
        var counts = Result(top: "", pages: 0, databases: 0, rows: 0)
        var made: [String: String] = [:]          // .md path → page id
        var pending: [(path: URL, id: String)] = []
        var databases: [(csv: URL, owner: String?)] = []
        var tops: [String] = []

        // Pass 1: the tree of pages (empty), and where each database goes.
        func walk(_ dir: URL, parent: String?, owner: String?) throws {
            let items = try fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles])
                .sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }
            let csvStems = Set(items.filter { $0.pathExtension.lowercased() == "csv" }.map { Self.stem($0).replacingOccurrences(of: "_all", with: "") })
            let mdStems = Set(items.filter { $0.pathExtension.lowercased() == "md" }.map { Self.stem($0) })
            for item in items where item.pathExtension.lowercased() == "md" {
                let raw = (try? String(contentsOf: item, encoding: .utf8)) ?? ""
                let title = Self.title(of: raw) ?? Self.clean(Self.stem(item))
                let d = store.createDoc(title: title, parentID: parent, section: section)
                made[item.standardizedFileURL.path] = d.id
                pending.append((item, d.id)); counts.pages += 1
                if parent == top { tops.append(d.id) }
                let folder = dir.appendingPathComponent(Self.stem(item), isDirectory: true)
                if fm.fileExists(atPath: folder.path) { try walk(folder, parent: d.id, owner: d.id) }
            }
            // A database: Name.csv (Notion also writes Name_all.csv; that one has every row).
            let csvs = items.filter { $0.pathExtension.lowercased() == "csv" }
            for csv in csvs {
                let stem = Self.stem(csv)
                if !stem.hasSuffix("_all"), csvs.contains(where: { Self.stem($0) == stem + "_all" }) { continue }
                databases.append((csv, owner))
            }
            // Folders that aren't a page's children or a database's row pages: look inside.
            for item in items where (try? item.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true {
                let s = Self.stem(item)
                if mdStems.contains(s) || csvStems.contains(s) { continue }
                try walk(item, parent: parent, owner: owner)
            }
        }
        try walk(root, parent: top, owner: nil)

        // Pass 2: databases (a page of their own when they were top-level / full-page).
        var rowFiles: [String: (db: String, row: String)] = [:]
        for (csv, owner) in databases {
            let stem = Self.stem(csv).replacingOccurrences(of: "_all", with: "")
            let title = Self.clean(stem)
            let pageID: String
            if let owner { pageID = owner } else {
                let d = store.createDoc(title: title, parentID: top, section: section)
                pageID = d.id; tops.append(d.id); counts.pages += 1
            }
            let table = Self.parseCSV((try? String(contentsOf: csv, encoding: .utf8)) ?? "")
            guard let header = table.first, !header.isEmpty else { continue }
            let body = Array(table.dropFirst()).filter { !$0.allSatisfy { $0.isEmpty } }
            let types = header.indices.map { i in Self.columnType(header[i], body.map { i < $0.count ? $0[i] : "" }) }
            var columns: [[String: Any]] = []
            for (i, name) in header.enumerated() {
                var c: [String: Any] = ["name": name.isEmpty ? "Column \(i + 1)" : name, "type": types[i]]
                if types[i] == "select" || types[i] == "status" { c["options"] = Array(Set(body.compactMap { i < $0.count && !$0[i].isEmpty ? $0[i] : nil })).sorted() }
                columns.append(c)
            }
            let rows: [[String: Any]] = body.map { r in
                var v: [String: Any] = [:]
                for (i, c) in columns.enumerated() where i < r.count && !r[i].isEmpty {
                    if let value = Self.value(r[i], type: types[i]) { v[c["name"] as! String] = value }
                }
                return v
            }
            let db = try ThingsAPI.addDatabase(["page": pageID, "title": title, "columns": columns, "rows": rows], source: nil)
            counts.databases += 1; counts.rows += rows.count
            // The rows' own pages: Name/Row title.md
            let folder = csv.deletingLastPathComponent().appendingPathComponent(stem, isDirectory: true)
            guard let dbID = db["id"] as? String, let files = try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) else { continue }
            for f in files where f.pathExtension.lowercased() == "md" {
                let raw = (try? String(contentsOf: f, encoding: .utf8)) ?? ""
                let name = Self.title(of: raw) ?? Self.clean(Self.stem(f))
                if let row = store.rowID(dbID, name) { rowFiles[f.standardizedFileURL.path] = (dbID, row) }
            }
        }

        // Pass 3: content, with links to other imported pages made into page links.
        for (path, id) in pending {
            let raw = (try? String(contentsOf: path, encoding: .utf8)) ?? ""
            let md = convert(Self.body(of: raw, row: false), at: path, made: made)
            store.updateDoc(id, notify: false) { d in d.markdown = md; d.blocks = nil; d.modifiedBy = nil }
        }
        for (path, target) in rowFiles {
            let raw = (try? String(contentsOf: URL(fileURLWithPath: path), encoding: .utf8)) ?? ""
            let md = convert(Self.body(of: raw, row: true), at: URL(fileURLWithPath: path), made: made)
            if !md.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { store.setRowPage(target.db, target.row, blocks: nil, markdown: md, by: nil) }
        }

        // Many top-level pages go inside one "Imported from Notion" page.
        if tops.count > 1 {
            let box = store.createDoc(title: "Imported from Notion", parentID: top, section: section, icon: "📥")
            for (i, id) in tops.enumerated() { store.updateDoc(id, notify: false) { $0.parentID = box.id; $0.index = Double(i + 1) } }
            counts.top = box.id; counts.pages += 1
        } else {
            counts.top = tops.first ?? ""
        }
        if counts.pages == 0 && counts.databases == 0 { throw Failure(errorDescription: "That doesn't look like a Notion export: no Markdown pages or CSV databases in it.") }
        store.notifyStoreChange()
        return counts
    }

    /// A folder as is; a zip unpacked to a temporary folder (with the zips Notion nests inside).
    private func unpack(_ source: URL) throws -> URL {
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: source.path, isDirectory: &isDir) else { throw Failure(errorDescription: "There's no file at \(source.path).") }
        if isDir.boolValue { return source }
        guard source.pathExtension.lowercased() == "zip" else { throw Failure(errorDescription: "Choose the .zip Notion exported, or its folder.") }
        let dest = fm.temporaryDirectory.appendingPathComponent("notion-import-" + UUID().uuidString)
        try fm.createDirectory(at: dest, withIntermediateDirectories: true)
        try unzip(source, into: dest)
        for _ in 0..<2 {
            let inner = (fm.enumerator(at: dest, includingPropertiesForKeys: nil)?.allObjects as? [URL] ?? []).filter { $0.pathExtension.lowercased() == "zip" }
            if inner.isEmpty { break }
            for z in inner { try unzip(z, into: z.deletingLastPathComponent()); try? fm.removeItem(at: z) }
        }
        return dest
    }

    private func unzip(_ zip: URL, into dir: URL) throws {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
        p.arguments = ["-x", "-k", zip.path, dir.path]
        try p.run(); p.waitUntilExit()
        if p.terminationStatus != 0 { throw Failure(errorDescription: "Couldn't unzip \(zip.lastPathComponent).") }
    }

    /// Notion names files "Title 0123456789abcdef0123456789abcdef.md".
    static func stem(_ url: URL) -> String { url.deletingPathExtension().lastPathComponent }
    static func clean(_ stem: String) -> String {
        stem.replacingOccurrences(of: #"\s+[0-9a-f]{32}$"#, with: "", options: .regularExpression).trimmingCharacters(in: .whitespaces)
    }

    static func title(of md: String) -> String? {
        guard let first = md.split(separator: "\n", omittingEmptySubsequences: true).first, first.hasPrefix("# ") else { return nil }
        let t = first.dropFirst(2).trimmingCharacters(in: .whitespaces)
        return t.isEmpty ? nil : t
    }

    /// The page's text without its "# Title" line (Notion's title) and, for a row, its property lines.
    static func body(of md: String, row: Bool) -> String {
        var lines = md.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        while let f = lines.first, f.trimmingCharacters(in: .whitespaces).isEmpty { lines.removeFirst() }
        if let f = lines.first, f.hasPrefix("# ") { lines.removeFirst() }
        while let f = lines.first, f.trimmingCharacters(in: .whitespaces).isEmpty { lines.removeFirst() }
        if row {
            // "Status: Done" lines up to the first blank line are the row's properties (in the table already).
            var i = 0
            while i < lines.count, lines[i].range(of: #"^[^:\n]{1,60}: "#, options: .regularExpression) != nil { i += 1 }
            if i > 0 && (i == lines.count || lines[i].trimmingCharacters(in: .whitespaces).isEmpty) { lines.removeFirst(i) }
        }
        return lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Relative links: to an imported page → a page link; to a CSV → dropped (the database is on
    /// the page); local images → inlined (up to 3 MB each).
    private func convert(_ md: String, at file: URL, made: [String: String]) -> String {
        let dir = file.deletingLastPathComponent()
        let pattern = try! NSRegularExpression(pattern: #"(!?)\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)"#)
        let ns = md as NSString
        var out = "", last = 0
        for m in pattern.matches(in: md, range: NSRange(location: 0, length: ns.length)) {
            out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
            last = m.range.location + m.range.length
            let whole = ns.substring(with: m.range)
            let image = ns.substring(with: m.range(at: 1)) == "!"
            let text = ns.substring(with: m.range(at: 2))
            let href = ns.substring(with: m.range(at: 3))
            if href.contains("://") || href.hasPrefix("mailto:") || href.hasPrefix("#") { out += whole; continue }
            let target = dir.appendingPathComponent(href.removingPercentEncoding ?? href).standardizedFileURL
            let ext = target.pathExtension.lowercased()
            if ext == "md", let id = made[target.path] {
                out += "[\(text.isEmpty ? "page" : text)](things4:///show?page=\(id))"
            } else if ext == "md" {
                out += text
            } else if ext == "csv" {
                out += ""
            } else if image, let data = try? Data(contentsOf: target), data.count < 3_000_000,
                      let type = UTType(filenameExtension: ext)?.preferredMIMEType, type.hasPrefix("image/") {
                out += "![\(text)](data:\(type);base64,\(data.base64EncodedString()))"
            } else {
                out += image ? "" : text
            }
        }
        out += ns.substring(from: last)
        // Lines left empty by dropped links.
        return out.replacingOccurrences(of: #"\n{3,}"#, with: "\n\n", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: CSV

    static func parseCSV(_ text: String) -> [[String]] {
        var rows: [[String]] = [], row: [String] = [], field = "", quoted = false
        var chars = Array(text.hasPrefix("\u{FEFF}") ? String(text.dropFirst()) : text)
        chars.append("\n")
        var i = 0
        while i < chars.count {
            let c = chars[i]
            if quoted {
                if c == "\"" { if i + 1 < chars.count && chars[i + 1] == "\"" { field.append("\""); i += 1 } else { quoted = false } }
                else { field.append(c) }
            } else if c == "\"" { quoted = true }
            else if c == "," { row.append(field); field = "" }
            else if c == "\n" || c == "\r\n" || c == "\r" {
                row.append(field); field = ""
                if !(row.count == 1 && row[0].isEmpty) { rows.append(row) }
                row = []
            } else { field.append(c) }
            i += 1
        }
        return rows.map { $0.map { $0.trimmingCharacters(in: .whitespaces) } }
    }

    private static let dateFormats = ["MMMM d, yyyy", "MMMM d, yyyy h:mm a", "yyyy/MM/dd", "yyyy-MM-dd", "yyyy/MM/dd HH:mm", "d MMMM yyyy", "MMM d, yyyy"]
    static func date(_ s: String) -> String? {
        let raw = s.components(separatedBy: " → ").first ?? s
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX")
        for fmt in dateFormats {
            f.dateFormat = fmt
            if let d = f.date(from: raw) { f.dateFormat = "yyyy-MM-dd"; return f.string(from: d) }
        }
        return nil
    }

    static func columnType(_ name: String, _ values: [String]) -> String {
        let v = values.filter { !$0.isEmpty }
        guard !v.isEmpty else { return "text" }
        if v.allSatisfy({ ["yes", "no"].contains($0.lowercased()) }) { return "checkbox" }
        if v.allSatisfy({ Double($0.replacingOccurrences(of: ",", with: "")) != nil }) { return "number" }
        if v.allSatisfy({ $0.hasPrefix("http://") || $0.hasPrefix("https://") }) { return "url" }
        if v.allSatisfy({ date($0) != nil }) { return "date" }
        let distinct = Set(v)
        if distinct.count <= 8, v.count >= 3, distinct.count < v.count, v.allSatisfy({ $0.count <= 40 && !$0.contains(",") }) {
            return name.lowercased() == "status" ? "status" : "select"
        }
        return "text"
    }

    static func value(_ s: String, type: String) -> Any? {
        switch type {
        case "checkbox": return s.lowercased() == "yes"
        case "number": return Double(s.replacingOccurrences(of: ",", with: ""))
        case "date": return date(s) ?? s
        default: return s
        }
    }
}
