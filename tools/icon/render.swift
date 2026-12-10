import AppKit
import CoreText

// Things 4 app icon: the Paper Cube 4, drawn for the macOS 26+ (Liquid Glass) icon grid.
//
//   swift tools/icon/render.swift <out-dir>
//
// Writes, into <out-dir>:
//   layers/background-*.png, cube.svg, four.svg  the Icon Composer layers (icon/AppIcon.icon uses the SVGs)
//   AppIcon-1024.png, AppIcon.iconset/           the flattened Default icon for the .icns fallback
//   preview-<appearance>-<size>.png              Default, Dark, Clear and Tinted, at 1024 and 128
//
// Geometry follows Apple's macOS template: 1024 canvas, 824 body inset 100, continuous corners
// (radius 185.4), a soft drop shadow below the body. Everything is drawn in a top-left 1024 space.

let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "build/icon"
let fm = FileManager.default
try? fm.createDirectory(atPath: out + "/layers", withIntermediateDirectories: true)

// MARK: - Geometry

let canvas: CGFloat = 1024
let body = CGRect(x: 100, y: 100, width: 824, height: 824)
let bodyRadius: CGFloat = 185.4

/// A rounded rect with continuous (G2) corners, the iOS/macOS "squircle" (PaintCode's construction).
func continuousRect(_ r: CGRect, radius: CGFloat) -> CGPath {
    let p = CGMutablePath()
    let limit = min(r.width, r.height) / 2 / 1.52866483
    let rad = min(radius, limit)
    func tl(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: r.minX + x * rad, y: r.minY + y * rad) }
    func tr(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: r.maxX - x * rad, y: r.minY + y * rad) }
    func br(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: r.maxX - x * rad, y: r.maxY - y * rad) }
    func bl(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: r.minX + x * rad, y: r.maxY - y * rad) }
    p.move(to: tl(1.52866483, 0))
    p.addLine(to: tr(1.52866471, 0))
    p.addCurve(to: tr(0.63149399, 0.07491100), control1: tr(1.08849323, 0), control2: tr(0.86840689, 0))
    p.addLine(to: tr(0.63149399, 0.07491100))
    p.addCurve(to: tr(0.07491100, 0.63149399), control1: tr(0.37282392, 0.16905899), control2: tr(0.16905899, 0.37282392))
    p.addCurve(to: tr(0, 1.52866483), control1: tr(0, 0.86840701), control2: tr(0, 1.08849299))
    p.addLine(to: br(0, 1.52866471))
    p.addCurve(to: br(0.07491100, 0.63149399), control1: br(0, 1.08849323), control2: br(0, 0.86840689))
    p.addLine(to: br(0.07491100, 0.63149399))
    p.addCurve(to: br(0.63149399, 0.07491100), control1: br(0.16905899, 0.37282392), control2: br(0.37282392, 0.16905899))
    p.addCurve(to: br(1.52866483, 0), control1: br(0.86840701, 0), control2: br(1.08849299, 0))
    p.addLine(to: bl(1.52866471, 0))
    p.addCurve(to: bl(0.63149399, 0.07491100), control1: bl(1.08849323, 0), control2: bl(0.86840689, 0))
    p.addLine(to: bl(0.63149399, 0.07491100))
    p.addCurve(to: bl(0.07491100, 0.63149399), control1: bl(0.37282392, 0.16905899), control2: bl(0.16905899, 0.37282392))
    p.addCurve(to: bl(0, 1.52866483), control1: bl(0, 0.86840701), control2: bl(0, 1.08849299))
    p.addLine(to: tl(0, 1.52866471))
    p.addCurve(to: tl(0.07491100, 0.63149399), control1: tl(0, 1.08849323), control2: tl(0, 0.86840689))
    p.addLine(to: tl(0.07491100, 0.63149399))
    p.addCurve(to: tl(0.63149399, 0.07491100), control1: tl(0.16905899, 0.37282392), control2: tl(0.37282392, 0.16905899))
    p.addCurve(to: tl(1.52866483, 0), control1: tl(0.86840701, 0), control2: tl(1.08849299, 0))
    p.closeSubpath()
    return p
}

let bodyPath = continuousRect(body, radius: bodyRadius)

// The cube: a front tile with depth going up and right (the Paper Cube from the old icon,
// rounder and centred optically in the body).
struct Cube {
    var front: CGRect
    var depth: CGFloat
    var corner: CGFloat
    var frontPath: CGPath { continuousRect(front, radius: corner) }
    /// The whole silhouette: the front tile swept along the depth vector.
    var silhouette: CGPath {
        let p = CGMutablePath()
        let steps = 48
        for i in 0...steps {
            let t = CGFloat(i) / CGFloat(steps) * depth
            p.addPath(continuousRect(front.offsetBy(dx: t, dy: -t), radius: corner))
        }
        return p.copy(strokingWithWidth: 0.01, lineCap: .round, lineJoin: .round, miterLimit: 1).union(p)
    }
    var back: CGPath { continuousRect(front.offsetBy(dx: depth, dy: -depth), radius: corner) }
}

let side: CGFloat = 400
let depth: CGFloat = 92
// Centre the silhouette (front + depth) in the body.
let cube = Cube(front: CGRect(x: 512 - (side + depth) / 2, y: 512 - (side - depth) / 2 + 6, width: side, height: side),
                depth: depth, corner: 74)

/// The "4", from SF Pro Rounded Heavy, scaled to sit in the front tile.
func fourPath(in rect: CGRect) -> CGPath {
    let base = NSFont.systemFont(ofSize: 100, weight: .heavy)
    let font = NSFont(descriptor: base.fontDescriptor.withDesign(.rounded) ?? base.fontDescriptor, size: 100) ?? base
    var glyph = CGGlyph(0)
    var ch: UniChar = 0x34
    CTFontGetGlyphsForCharacters(font as CTFont, &ch, &glyph, 1)
    let raw = CTFontCreatePathForGlyph(font as CTFont, glyph, nil)!
    let bb = raw.boundingBoxOfPath
    let targetH = rect.height * 0.60
    let k = targetH / bb.height
    // Flip into top-left space and centre (optically a touch right: the 4's weight sits left).
    var t = CGAffineTransform.identity
        .translatedBy(x: rect.midX - bb.width * k / 2 + rect.width * 0.012, y: rect.midY + targetH / 2)
        .scaledBy(x: k, y: -k)
        .translatedBy(x: -bb.minX, y: -bb.minY)
    return raw.copy(using: &t)!
}

let four = fourPath(in: cube.front)

// MARK: - Palettes

struct Palette {
    var name: String
    var bgTop: NSColor, bgBottom: NSColor
    var faceTop: NSColor, faceBottom: NSColor      // front tile
    var depthTop: NSColor, depthBottom: NSColor    // the extrusion
    var glyph: NSColor
    var rimAlpha: CGFloat
    var shadowAlpha: CGFloat
    var glow: CGFloat
}

func rgb(_ hex: UInt32, _ a: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: a)
}

// MARK: - Drawing helpers

func makeContext(_ px: Int) -> CGContext {
    let ctx = CGContext(data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    // Top-left origin in 1024 units.
    ctx.translateBy(x: 0, y: CGFloat(px))
    ctx.scaleBy(x: CGFloat(px) / canvas, y: -CGFloat(px) / canvas)
    ctx.interpolationQuality = .high
    ctx.setShouldAntialias(true)
    return ctx
}

func linear(_ ctx: CGContext, _ path: CGPath, _ c0: NSColor, _ c1: NSColor, from: CGPoint, to: CGPoint) {
    ctx.saveGState()
    ctx.addPath(path); ctx.clip()
    let g = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: [c0.cgColor, c1.cgColor] as CFArray, locations: [0, 1])!
    ctx.drawLinearGradient(g, start: from, end: to, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    ctx.restoreGState()
}

/// The Liquid Glass edge: a thin light rim inside a shape, brightest at the top-left and the
/// bottom-right (where the system's light catches it), fading along the sides.
func glassRim(_ ctx: CGContext, _ path: CGPath, width: CGFloat, alpha: CGFloat) {
    ctx.saveGState()
    ctx.addPath(path); ctx.clip()
    let stroke = path.copy(strokingWithWidth: width * 2, lineCap: .round, lineJoin: .round, miterLimit: 10)
    ctx.addPath(stroke); ctx.clip()
    let bb = path.boundingBoxOfPath
    let g = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB),
                       colors: [NSColor.white.withAlphaComponent(alpha).cgColor, NSColor.white.withAlphaComponent(alpha * 0.12).cgColor,
                                NSColor.white.withAlphaComponent(alpha * 0.08).cgColor, NSColor.white.withAlphaComponent(alpha * 0.55).cgColor] as CFArray,
                       locations: [0, 0.38, 0.62, 1])!
    ctx.drawLinearGradient(g, start: CGPoint(x: bb.minX, y: bb.minY), end: CGPoint(x: bb.maxX, y: bb.maxY), options: [])
    ctx.restoreGState()
}

/// A soft top sheen inside a shape (the glass's light from above).
func sheen(_ ctx: CGContext, _ path: CGPath, alpha: CGFloat, until: CGFloat = 0.55) {
    let bb = path.boundingBoxOfPath
    linear(ctx, path, NSColor.white.withAlphaComponent(alpha), NSColor.white.withAlphaComponent(0),
           from: CGPoint(x: bb.midX, y: bb.minY), to: CGPoint(x: bb.midX, y: bb.minY + bb.height * until))
}

func shadow(_ ctx: CGContext, _ path: CGPath, dy: CGFloat, blur: CGFloat, alpha: CGFloat, color: NSColor = .black) {
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -dy * ctx.ctm.a.sign()), blur: blur * abs(ctx.ctm.a), color: color.withAlphaComponent(alpha).cgColor)
    ctx.addPath(path)
    ctx.setFillColor(NSColor.black.cgColor)
    ctx.fillPath()
    ctx.restoreGState()
}

extension CGFloat { func sign() -> CGFloat { self < 0 ? -1 : 1 } }

// MARK: - Layers

enum Mode: String { case light = "default", dark, clear, tinted }

/// The background layer (inside the body only).
func drawBackground(_ ctx: CGContext, _ p: Palette) {
    linear(ctx, bodyPath, p.bgTop, p.bgBottom, from: CGPoint(x: 512, y: body.minY), to: CGPoint(x: 512, y: body.maxY))
    // Light from the top left.
    ctx.saveGState(); ctx.addPath(bodyPath); ctx.clip()
    let g = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB),
                       colors: [NSColor.white.withAlphaComponent(p.glow).cgColor, NSColor.white.withAlphaComponent(0).cgColor] as CFArray, locations: [0, 1])!
    ctx.drawRadialGradient(g, startCenter: CGPoint(x: 300, y: 180), startRadius: 0, endCenter: CGPoint(x: 300, y: 180), endRadius: 560, options: [])
    ctx.restoreGState()
}

/// The cube: extrusion, front tile, then the 4.
func drawCube(_ ctx: CGContext, _ p: Palette, glyph: Bool = true) {
    let sil = cube.silhouette
    // Grounding shadow on the background.
    ctx.saveGState()
    ctx.addPath(bodyPath); ctx.clip()
    ctx.setShadow(offset: CGSize(width: 0, height: -22 * ctx.ctm.a.sign()), blur: 46 * abs(ctx.ctm.a), color: (p.bgBottom.blended(withFraction: 0.6, of: .black) ?? .black).withAlphaComponent(p.shadowAlpha).cgColor)
    ctx.addPath(sil); ctx.setFillColor(p.depthBottom.cgColor); ctx.fillPath()
    ctx.restoreGState()
    // Extrusion: the side face, then the top face (lighter) above the diagonal through the
    // front tile's top-right corner (x + y = maxX + minY, whatever the corner radius).
    let f = cube.front
    linear(ctx, sil, p.depthBottom, p.depthBottom.blended(withFraction: 0.35, of: .black) ?? p.depthBottom,
           from: CGPoint(x: f.maxX, y: f.minY), to: CGPoint(x: f.maxX + depth, y: f.maxY))
    let s = f.maxX + f.minY
    let topHalf = CGMutablePath()
    topHalf.addLines(between: [CGPoint(x: -2000, y: s + 2000), CGPoint(x: s + 2000, y: -2000), CGPoint(x: -2000, y: -2000)])
    topHalf.closeSubpath()
    ctx.saveGState(); ctx.addPath(topHalf); ctx.clip()
    linear(ctx, sil, p.depthTop, p.depthTop.blended(withFraction: 0.18, of: p.depthBottom) ?? p.depthTop,
           from: CGPoint(x: f.minX, y: f.minY - depth), to: CGPoint(x: f.maxX + depth, y: f.minY))
    ctx.restoreGState()
    glassRim(ctx, sil, width: 3, alpha: p.rimAlpha * 0.8)
    // Front tile, with a crisp contact shadow where it meets the extrusion.
    shadow(ctx, cube.frontPath, dy: 0, blur: 10, alpha: 0.18)
    linear(ctx, cube.frontPath, p.faceTop, p.faceBottom, from: CGPoint(x: cube.front.midX, y: cube.front.minY), to: CGPoint(x: cube.front.midX, y: cube.front.maxY))
    sheen(ctx, cube.frontPath, alpha: 0.16, until: 0.5)
    glassRim(ctx, cube.frontPath, width: 4, alpha: p.rimAlpha)
    if glyph {
        // The 4, slightly raised.
        shadow(ctx, four, dy: 4, blur: 8, alpha: 0.16)
        ctx.addPath(four); ctx.setFillColor(p.glyph.cgColor); ctx.fillPath()
    }
}

/// The body's own glass: rim light and a faint sheen, over everything.
func drawBodyGlass(_ ctx: CGContext, alpha: CGFloat) {
    glassRim(ctx, bodyPath, width: 5, alpha: alpha)
    ctx.saveGState(); ctx.addPath(bodyPath); ctx.clip()
    sheen(ctx, bodyPath, alpha: 0.10, until: 0.5)
    ctx.restoreGState()
}

func drawBodyShadow(_ ctx: CGContext) {
    // Apple's template: a soft shadow under the body (y 12, blur 28, 30%) plus a tight contact one.
    shadow(ctx, bodyPath, dy: 10, blur: 22, alpha: 0.22)
    shadow(ctx, bodyPath, dy: 1.5, blur: 3, alpha: 0.12)
}

func render(_ p: Palette, px: Int, bodyGlassAlpha: CGFloat = 0.55, file: String) {
    let ctx = makeContext(px)
    drawBodyShadow(ctx)
    ctx.saveGState(); ctx.addPath(bodyPath); ctx.clip()
    drawBackground(ctx, p)
    drawCube(ctx, p)
    ctx.restoreGState()
    drawBodyGlass(ctx, alpha: bodyGlassAlpha)
    write(ctx.makeImage()!, file)
}

func write(_ img: CGImage, _ file: String) {
    let rep = NSBitmapImageRep(cgImage: img)
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: file))
}

// MARK: - Palettes

let light = Palette(name: "default", bgTop: rgb(0x7D8CFF), bgBottom: rgb(0x3F2DD3),
                    faceTop: rgb(0xFFFFFF, 0.97), faceBottom: rgb(0xEDEEFC, 0.94), depthTop: rgb(0xFFFFFF, 0.78), depthBottom: rgb(0xD3D5FA, 0.62),
                    glyph: rgb(0x4A39E4), rimAlpha: 0.9, shadowAlpha: 0.20, glow: 0.20)
let dark = Palette(name: "dark", bgTop: rgb(0x34343C), bgBottom: rgb(0x0F0F13),
                   faceTop: rgb(0x8A92FF), faceBottom: rgb(0x5143EA), depthTop: rgb(0xA9AEFF, 0.80), depthBottom: rgb(0x3B2FB8, 0.85),
                   glyph: rgb(0xFFFFFF), rimAlpha: 0.6, shadowAlpha: 0.45, glow: 0.07)

// MARK: - Outputs

/// An .iconset drawn at each size (not scaled down from 1024), then iconutil.
func icns(_ p: Palette, to file: String) {
    let set = file.replacingOccurrences(of: ".icns", with: ".iconset")
    try? fm.removeItem(atPath: set)
    try! fm.createDirectory(atPath: set, withIntermediateDirectories: true)
    for pt in [16, 32, 128, 256, 512] {
        render(p, px: pt, file: "\(set)/icon_\(pt)x\(pt).png")
        render(p, px: pt * 2, file: "\(set)/icon_\(pt)x\(pt)@2x.png")
    }
    let task = Process()
    task.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
    task.arguments = ["-c", "icns", set, "-o", file]
    try! task.run(); task.waitUntilExit()
    try? fm.removeItem(atPath: set)
}

/// SVG path data, mapped from the 1024 template (body 100...924) to Icon Composer's canvas,
/// where the icon's shape fills the whole 1024.
func svgPath(_ path: CGPath) -> String {
    let k = 1024 / body.width
    func f(_ pt: CGPoint) -> String { String(format: "%.2f %.2f", (pt.x - body.minX) * k, (pt.y - body.minY) * k) }
    var d = ""
    path.applyWithBlock { e in
        let pts = e.pointee.points
        switch e.pointee.type {
        case .moveToPoint: d += "M\(f(pts[0]))"
        case .addLineToPoint: d += "L\(f(pts[0]))"
        case .addQuadCurveToPoint: d += "Q\(f(pts[0])) \(f(pts[1]))"
        case .addCurveToPoint: d += "C\(f(pts[0])) \(f(pts[1])) \(f(pts[2]))"
        case .closeSubpath: d += "Z"
        @unknown default: break
        }
    }
    return d
}

func hex(_ c: NSColor) -> (String, CGFloat) {
    let s = c.usingColorSpace(.sRGB)!
    return (String(format: "#%02X%02X%02X", Int(round(s.redComponent * 255)), Int(round(s.greenComponent * 255)), Int(round(s.blueComponent * 255))), s.alphaComponent)
}

func writeSVG(_ path: CGPath, top: NSColor, bottom: NSColor, to file: String) {
    let (t, ta) = hex(top), (b, ba) = hex(bottom)
    let svg = """
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="\(t)" stop-opacity="\(ta)"/><stop offset="1" stop-color="\(b)" stop-opacity="\(ba)"/></linearGradient></defs>
    <path d="\(svgPath(path))" fill="url(#g)" fill-rule="evenodd"/>
    </svg>

    """
    try! svg.write(toFile: file, atomically: true, encoding: .utf8)
}

/// The cube's three regions, for the layered (.icon) version.
func cubeRegions() -> (top: CGPath, side: CGPath, tile: CGPath) {
    let f = cube.front, s = f.maxX + f.minY
    let half = CGMutablePath()
    half.addLines(between: [CGPoint(x: -2000, y: s + 2000), CGPoint(x: s + 2000, y: -2000), CGPoint(x: -2000, y: -2000)])
    half.closeSubpath()
    let extrusion = cube.silhouette.subtracting(cube.frontPath)
    return (extrusion.intersection(half), extrusion.subtracting(half), cube.frontPath)
}

func ext(_ c: NSColor) -> String {
    let s = c.usingColorSpace(.sRGB)!
    return String(format: "srgb:%.5f,%.5f,%.5f,%.5f", s.redComponent, s.greenComponent, s.blueComponent, s.alphaComponent)
}

/// Icon Composer document: background fill + two glass groups (front tile with the 4, the extrusion).
/// Dark has its own fills; Clear and Tinted are made by the system from these layers.
func writeIconPackage(_ dir: String) {
    try? fm.removeItem(atPath: dir)
    try! fm.createDirectory(atPath: dir + "/Assets", withIntermediateDirectories: true)
    let r = cubeRegions()
    writeSVG(four, top: light.glyph, bottom: light.glyph, to: dir + "/Assets/four.svg")
    writeSVG(r.tile, top: light.faceTop, bottom: light.faceBottom, to: dir + "/Assets/tile.svg")
    writeSVG(r.top, top: light.depthTop, bottom: light.depthTop, to: dir + "/Assets/top.svg")
    writeSVG(r.side, top: light.depthBottom, bottom: light.depthBottom, to: dir + "/Assets/side.svg")
    func gradient(_ a: NSColor, _ b: NSColor) -> String {
        "{ \"linear-gradient\" : [ \"\(ext(a))\", \"\(ext(b))\" ], \"orientation\" : { \"start\" : { \"x\" : 0.5, \"y\" : 0 }, \"stop\" : { \"x\" : 0.5, \"y\" : 1 } } }"
    }
    func solid(_ c: NSColor) -> String { "{ \"solid\" : \"\(ext(c))\" }" }
    func layer(_ name: String, glass: Bool, dark d: String) -> String {
        """
              {
                "name" : "\(name)",
                "image-name" : "\(name).svg",
                "glass" : \(glass),
                "fill-specializations" : [ { "appearance" : "dark", "value" : \(d) } ]
              }
        """
    }
    let json = """
    {
      "fill-specializations" : [
        { "value" : \(gradient(light.bgTop, light.bgBottom)) },
        { "appearance" : "dark", "value" : \(gradient(dark.bgTop, dark.bgBottom)) }
      ],
      "groups" : [
        {
          "name" : "Front",
          "layers" : [
    \(layer("four", glass: false, dark: solid(dark.glyph))),
    \(layer("tile", glass: true, dark: gradient(dark.faceTop, dark.faceBottom)))
          ],
          "lighting" : "individual",
          "shadow" : { "kind" : "layer-color", "opacity" : 0.5 },
          "specular" : true,
          "translucency" : { "enabled" : true, "value" : 0.15 }
        },
        {
          "name" : "Cube",
          "layers" : [
    \(layer("top", glass: true, dark: solid(dark.depthTop))),
    \(layer("side", glass: true, dark: solid(dark.depthBottom)))
          ],
          "shadow" : { "kind" : "neutral", "opacity" : 0.5 },
          "specular" : true,
          "translucency" : { "enabled" : true, "value" : 0.35 }
        }
      ],
      "supported-platforms" : { "squares" : "shared" }
    }

    """
    try! json.write(toFile: dir + "/icon.json", atomically: true, encoding: .utf8)
}

let args = CommandLine.arguments
if args.contains("--package") {
    // swift tools/icon/render.swift <out> --package <AppIcon.icon> : (re)writes the Icon Composer package too.
    writeIconPackage(args[args.firstIndex(of: "--package")! + 1])
}
icns(light, to: "\(out)/AppIcon.icns")
for (p, size) in [(light, 1024), (light, 128), (dark, 1024), (dark, 128)] {
    render(p, px: size, file: "\(out)/preview-\(p.name)-\(size).png")
}
