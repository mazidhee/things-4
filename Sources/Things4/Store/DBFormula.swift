import Foundation

/// Relations, rollups and formulas for databases, worked out the same way the web app does
/// (web/src/components/db/formula.ts), so agents read the same values the owner sees.
/// Formulas are a small expression language, parsed here and never evaluated as code:
/// prop("Name"), numbers, "text", true/false, + - * / %, == != < > <= >=, and/or/not,
/// if(), concat(), dateBetween(a, b, "days"), dateAdd(), now(), today(), round(), abs(), min(), max(),
/// length(), contains(), empty(), lower(), upper(), format(), toNumber(), formatDate().
enum DBFormula {
    indirect enum V {
        case num(Double), str(String), bool(Bool), date(Date), list([V]), null

        var json: Any {
            switch self {
            case .num(let n): return n.isFinite ? (n.rounded() == n && abs(n) < 1e15 ? Int(n) as Any : (n * 1e6).rounded() / 1e6) : NSNull()
            case .str(let s): return s
            case .bool(let b): return b
            case .date(let d): return DBFormula.day.string(from: d)
            case .list(let l): return l.map(\.json)
            case .null: return NSNull()
            }
        }
        var text: String {
            switch self {
            case .num: return "\(json)"
            case .str(let s): return s
            case .bool(let b): return b ? "true" : "false"
            case .date(let d): return DBFormula.day.string(from: d)
            case .list(let l): return l.map(\.text).joined(separator: ", ")
            case .null: return ""
            }
        }
        var number: Double? {
            switch self {
            case .num(let n): return n
            case .str(let s): return Double(s.trimmingCharacters(in: .whitespaces))
            case .bool(let b): return b ? 1 : 0
            case .date(let d): return d.timeIntervalSince1970 * 1000
            default: return nil
            }
        }
        var truthy: Bool {
            switch self {
            case .num(let n): return n != 0
            case .str(let s): return !s.isEmpty
            case .bool(let b): return b
            case .date: return true
            case .list(let l): return !l.isEmpty
            case .null: return false
            }
        }
        var isEmpty: Bool {
            switch self { case .null: return true; case .str(let s): return s.isEmpty; case .list(let l): return l.isEmpty; default: return false }
        }
    }
    struct Failure: Error { let message: String }

    static let day: DateFormatter = { let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"; return f }()

    // MARK: Tokens

    enum Tok: Equatable { case num(Double), str(String), id(String), op(String) }

    static func tokens(_ src: String) throws -> [Tok] {
        var out: [Tok] = [], i = src.startIndex
        let ops = ["==", "!=", "<=", ">=", "&&", "||", "+", "-", "*", "/", "%", "<", ">", "!", "(", ")", ",", "="]
        while i < src.endIndex {
            let ch = src[i]
            if ch.isWhitespace { i = src.index(after: i); continue }
            if ch.isNumber || (ch == "." && src.index(after: i) < src.endIndex && src[src.index(after: i)].isNumber) {
                var j = i; while j < src.endIndex, src[j].isNumber || src[j] == "." { j = src.index(after: j) }
                guard let n = Double(src[i..<j]) else { throw Failure(message: "Bad number \(src[i..<j])") }
                out.append(.num(n)); i = j; continue
            }
            if ch == "\"" || ch == "'" || ch == "“" {
                let close: Character = ch == "“" ? "”" : ch
                var j = src.index(after: i), s = ""
                while j < src.endIndex, src[j] != close {
                    if src[j] == "\\", src.index(after: j) < src.endIndex { j = src.index(after: j) }
                    s.append(src[j]); j = src.index(after: j)
                }
                guard j < src.endIndex else { throw Failure(message: "A text in quotes isn't closed") }
                out.append(.str(s)); i = src.index(after: j); continue
            }
            if ch.isLetter || ch == "_" {
                var j = i; while j < src.endIndex, src[j].isLetter || src[j].isNumber || src[j] == "_" { j = src.index(after: j) }
                out.append(.id(String(src[i..<j]))); i = j; continue
            }
            if let op = ops.first(where: { src[i...].hasPrefix($0) }) {
                out.append(.op(op == "=" ? "==" : op)); i = src.index(i, offsetBy: op.count); continue
            }
            throw Failure(message: "Unexpected “\(ch)”")
        }
        return out
    }

    // MARK: Parse + evaluate (a recursive-descent evaluator over the tokens; if() only evaluates its branch)

    final class Eval {
        let toks: [Tok]; var p = 0
        let prop: (String) throws -> V
        init(_ toks: [Tok], prop: @escaping (String) throws -> V) { self.toks = toks; self.prop = prop }

        func peek() -> Tok? { p < toks.count ? toks[p] : nil }
        func eat(_ op: String) -> Bool { if peek() == .op(op) { p += 1; return true }; return false }
        func eatWord(_ w: String) -> Bool { if case .id(let x)? = peek(), x.lowercased() == w { p += 1; return true }; return false }
        func expect(_ op: String) throws { guard eat(op) else { throw Failure(message: "Expected “\(op)”") } }

        func run() throws -> V {
            let v = try or(true)
            guard p == toks.count else { throw Failure(message: "Unexpected text after the formula") }
            return v
        }
        func or(_ live: Bool) throws -> V {
            var l = try and(live)
            while eat("||") || eatWord("or") { let r = try and(live); l = .bool(l.truthy || r.truthy) }
            return l
        }
        func and(_ live: Bool) throws -> V {
            var l = try cmp(live)
            while eat("&&") || eatWord("and") { let r = try cmp(live); l = .bool(l.truthy && r.truthy) }
            return l
        }
        func cmp(_ live: Bool) throws -> V {
            let l = try add(live)
            for op in ["==", "!=", "<=", ">=", "<", ">"] where eat(op) {
                let r = try add(live)
                switch op {
                case "==": return .bool(DBFormula.equal(l, r))
                case "!=": return .bool(!DBFormula.equal(l, r))
                default:
                    let c: Int
                    if let a = l.number, let b = r.number, !(isText(l) && isText(r)) { c = a < b ? -1 : a > b ? 1 : 0 } else { let a = l.text, b = r.text; c = a < b ? -1 : a > b ? 1 : 0 }
                    return .bool(op == "<" ? c < 0 : op == ">" ? c > 0 : op == "<=" ? c <= 0 : c >= 0)
                }
            }
            return l
        }
        func isText(_ v: V) -> Bool { if case .str = v { return true }; return false }
        func add(_ live: Bool) throws -> V {
            var l = try mul(live)
            while true {
                if eat("+") {
                    let r = try mul(live)
                    if let a = l.number, let b = r.number, !isText(l), !isText(r) { l = .num(a + b) } else { l = .str(l.text + r.text) }
                } else if eat("-") {
                    let r = try mul(live)
                    l = .num((l.number ?? 0) - (r.number ?? 0))
                } else { return l }
            }
        }
        func mul(_ live: Bool) throws -> V {
            var l = try unary(live)
            while true {
                if eat("*") { let r = try unary(live); l = .num((l.number ?? 0) * (r.number ?? 0)) }
                else if eat("/") { let r = try unary(live); let b = r.number ?? 0; l = b == 0 ? .null : .num((l.number ?? 0) / b) }
                else if eat("%") { let r = try unary(live); let b = r.number ?? 0; l = b == 0 ? .null : .num((l.number ?? 0).truncatingRemainder(dividingBy: b)) }
                else { return l }
            }
        }
        func unary(_ live: Bool) throws -> V {
            if eat("-") { return .num(-((try unary(live)).number ?? 0)) }
            if eat("!") || eatWord("not") { return .bool(!(try unary(live)).truthy) }
            return try primary(live)
        }
        func primary(_ live: Bool) throws -> V {
            guard let t = peek() else { throw Failure(message: "The formula ends too soon") }
            p += 1
            switch t {
            case .num(let n): return .num(n)
            case .str(let s): return .str(s)
            case .op("("): let v = try or(live); try expect(")"); return v
            case .op(let o): throw Failure(message: "Unexpected “\(o)”")
            case .id(let name):
                let lower = name.lowercased()
                if lower == "true" { return .bool(true) }
                if lower == "false" { return .bool(false) }
                guard eat("(") else { throw Failure(message: "Unknown name “\(name)” (use prop(\"\(name)\") for a column)") }
                if lower == "if" {
                    let c = try or(live); try expect(",")
                    let yes = c.truthy
                    let a = try or(live && yes); try expect(",")
                    let b = try or(live && !yes); try expect(")")
                    return yes ? a : b
                }
                var args: [V] = []
                if !eat(")") {
                    repeat { args.append(try or(live)) } while eat(",")
                    try expect(")")
                }
                return live ? try DBFormula.call(lower, args, prop) : .null
            }
        }
    }

    static func equal(_ a: V, _ b: V) -> Bool {
        if case .num(let x) = a, case .num(let y) = b { return x == y }
        if case .bool(let x) = a, case .bool(let y) = b { return x == y }
        return a.text.lowercased() == b.text.lowercased()
    }

    static func date(_ v: V) -> Date? {
        if case .date(let d) = v { return d }
        if case .str(let s) = v { return day.date(from: String(s.prefix(10))) }
        if case .num(let n) = v { return Date(timeIntervalSince1970: n / 1000) }
        return nil
    }

    static func call(_ f: String, _ a: [V], _ prop: (String) throws -> V) throws -> V {
        func arg(_ i: Int) -> V { i < a.count ? a[i] : .null }
        let cal = Calendar.current
        func unit(_ v: V) -> Calendar.Component? {
            switch v.text.lowercased().trimmingCharacters(in: .whitespaces) {
            case "years", "year": return .year
            case "months", "month": return .month
            case "weeks", "week": return .weekOfYear
            case "days", "day", "": return .day
            case "hours", "hour": return .hour
            case "minutes", "minute": return .minute
            default: return nil
            }
        }
        switch f {
        case "prop": return try prop(arg(0).text)
        case "concat": return .str(a.map(\.text).joined())
        case "join": return .str(a.dropFirst().map(\.text).joined(separator: arg(0).text))
        case "now": return .date(Date())
        case "today": return .date(cal.startOfDay(for: Date()))
        case "datebetween":
            guard let x = date(arg(0)), let y = date(arg(1)) else { return .null }
            guard let u = unit(arg(2)) else { throw Failure(message: "dateBetween's unit is days, weeks, months, years, hours or minutes") }
            if u == .day { return .num(((cal.startOfDay(for: x).timeIntervalSince(cal.startOfDay(for: y))) / 86400).rounded()) }
            return .num(Double(cal.dateComponents([u], from: y, to: x).value(for: u) ?? 0))
        case "dateadd", "datesubtract":
            guard let x = date(arg(0)), let n = arg(1).number, let u = unit(arg(2)) else { return .null }
            return cal.date(byAdding: u, value: Int(f == "dateadd" ? n : -n), to: x).map { .date($0) } ?? .null
        case "formatdate": return date(arg(0)).map { d in let fm = DateFormatter(); fm.dateFormat = "d MMM yyyy"; return .str(fm.string(from: d)) } ?? .null
        case "round":
            guard let x = arg(0).number else { return .null }
            let m = pow(10, arg(1).number ?? 0); return .num((x * m).rounded() / m)
        case "floor": return arg(0).number.map { .num($0.rounded(.down)) } ?? .null
        case "ceil": return arg(0).number.map { .num($0.rounded(.up)) } ?? .null
        case "abs": return arg(0).number.map { .num(Swift.abs($0)) } ?? .null
        case "min", "max":
            let ns = a.flatMap { v -> [V] in if case .list(let l) = v { return l }; return [v] }.compactMap(\.number)
            guard !ns.isEmpty else { return .null }
            return .num(f == "min" ? ns.min()! : ns.max()!)
        case "sum": return .num(a.flatMap { v -> [V] in if case .list(let l) = v { return l }; return [v] }.compactMap(\.number).reduce(0, +))
        case "length": if case .list(let l) = arg(0) { return .num(Double(l.count)) }; return .num(Double(arg(0).text.count))
        case "contains": return .bool(arg(0).text.localizedCaseInsensitiveContains(arg(1).text))
        case "empty": return .bool(arg(0).isEmpty)
        case "not": return .bool(!arg(0).truthy)
        case "and": return .bool(a.allSatisfy(\.truthy))
        case "or": return .bool(a.contains(where: \.truthy))
        case "lower": return .str(arg(0).text.lowercased())
        case "upper": return .str(arg(0).text.uppercased())
        case "format": return .str(arg(0).text)
        case "tonumber": return arg(0).number.map { .num($0) } ?? .null
        case "replace": return .str(arg(0).text.replacingOccurrences(of: arg(1).text, with: arg(2).text))
        default: throw Failure(message: "Unknown function \(f)()")
        }
    }

    // MARK: Columns

    static func isDone(_ v: Any?) -> Bool {
        if let b = v as? Bool { return b }
        let s = (v as? String ?? "").lowercased()
        return s == "true" || s.contains("done") || s.contains("complete")
    }

    /// The value of a stored cell as a formula value.
    static func cell(_ col: [String: Any], _ raw: Any?) -> V {
        guard let raw, !(raw is NSNull) else { return col["type"] as? String == "checkbox" ? .bool(false) : .null }
        switch col["type"] as? String ?? "text" {
        case "number": return (raw as? Double ?? Double("\(raw)")).map { .num($0) } ?? .null
        case "checkbox": return .bool(raw as? Bool ?? ("\(raw)" == "true"))
        case "date": return day.date(from: String("\(raw)".prefix(10))).map { .date($0) } ?? .null
        default: return (raw as? String).map { .str($0) } ?? .str("\(raw)")
        }
    }

    /// relation → [names], rollup → value, formula → value (or {error}).
    static func computed(cols: [[String: Any]], values: [String: Any], related: [String: (cols: [[String: Any]], rows: [[String: Any]])]) -> [String: Any] {
        var out: [String: Any] = [:]
        var cache: [String: V] = [:], busy: Set<String> = []
        func linked(_ col: [String: Any]) -> (cols: [[String: Any]], rows: [[String: Any]])? {
            guard let target = col["db"] as? String, let r = related[target] else { return nil }
            let ids = values[col["id"] as? String ?? ""] as? [String] ?? []
            return (r.cols, ids.compactMap { id in r.rows.first { ($0["id"] as? String) == id } })
        }
        func value(_ col: [String: Any]) throws -> V {
            let id = col["id"] as? String ?? ""
            if let v = cache[id] { return v }
            guard !busy.contains(id) else { throw Failure(message: "A formula refers to itself") }
            busy.insert(id); defer { busy.remove(id) }
            let v: V
            switch col["type"] as? String ?? "text" {
            case "relation":
                guard let l = linked(col) else { v = .list([]); break }
                let first = l.cols.first?["id"] as? String ?? ""
                v = .list(l.rows.map { .str(((($0["values"] as? [String: Any]) ?? [:])[first]).map { "\($0)" } ?? "Untitled") })
            case "rollup":
                guard let rel = cols.first(where: { ($0["id"] as? String) == col["relation"] as? String }), let l = linked(rel) else { v = .null; break }
                let tcol = l.cols.first { ($0["id"] as? String) == col["target"] as? String }
                let raw = l.rows.map { (($0["values"] as? [String: Any]) ?? [:])[tcol?["id"] as? String ?? ""] }
                let vals = tcol.map { t in raw.map { cell(t, $0) } } ?? []
                switch (col["fn"] as? String ?? "count").lowercased() {
                case "count": v = .num(Double(l.rows.count))
                case "count_values": v = .num(Double(vals.filter { !$0.isEmpty }.count))
                case "sum": v = .num(vals.compactMap(\.number).reduce(0, +))
                case "average": let ns = vals.compactMap(\.number); v = ns.isEmpty ? .null : .num(ns.reduce(0, +) / Double(ns.count))
                case "min": v = vals.compactMap(\.number).min().map { .num($0) } ?? .null
                case "max": v = vals.compactMap(\.number).max().map { .num($0) } ?? .null
                case "percent_done": v = l.rows.isEmpty ? .null : .num((Double(raw.filter(isDone).count) / Double(l.rows.count) * 100).rounded())
                default: v = .list(vals.filter { !$0.isEmpty })
                }
            case "formula":
                let expr = col["expr"] as? String ?? ""
                if expr.trimmingCharacters(in: .whitespaces).isEmpty { v = .null; break }
                v = try Eval(try tokens(expr)) { name in
                    guard let c = cols.first(where: { ($0["name"] as? String)?.caseInsensitiveCompare(name) == .orderedSame }) else { throw Failure(message: "No column “\(name)”") }
                    return try value(c)
                }.run()
            default:
                v = cell(col, values[id])
            }
            cache[id] = v
            return v
        }
        for c in cols where ["relation", "rollup", "formula"].contains(c["type"] as? String ?? "") {
            let id = c["id"] as? String ?? ""
            do { out[id] = try value(c).json } catch { out[id] = ["error": (error as? Failure)?.message ?? "\(error)"] }
        }
        return out
    }
}
