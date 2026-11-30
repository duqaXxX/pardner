// The preview of a file card (file-viewer V4 design, 4.2; #216): the first page of a PDF, the first lines of a text or of a Word or OpenDocument file, drawn into a bitmap
// from the bytes in memory by CoreGraphics and AppKit's text system. No Quick Look: its thumbnail generator keeps every thumbnail in a disk cache Pardner cannot remove.
import AppKit
import Foundation

/// What a card's preview is made from: the types the app draws itself. Its raw value tells the store's entries of one blob apart.
enum PreviewKind: UInt8, Hashable, Sendable {
    case pdf = 1, text, docx, doc, odt

    /// The kind of a name's extension, nil for a type with no preview (the card keeps the type's icon).
    init?(name: String) {
        switch (name as NSString).pathExtension.lowercased() {
        case "pdf": self = .pdf
        case "txt", "md", "csv": self = .text
        case "docx": self = .docx
        case "doc": self = .doc
        case "odt": self = .odt
        default: return nil
        }
    }

    /// Always set for a Word or OpenDocument file, never left to detection, which could read received bytes as HTML (design 4.5).
    fileprivate var documentType: NSAttributedString.DocumentType {
        switch self {
        case .docx: .officeOpenXML
        case .doc: .docFormat
        default: .openDocument
        }
    }
}

extension Thumbnail {
    /// The most bytes a preview is made from; a larger file keeps its icon.
    static let mostBytes = 20 << 20
    /// The preview's width in points for a text, and its most height for every kind.
    static let pageWidth: CGFloat = 480, maxHeight: CGFloat = 200
    /// The lines a text preview shows, each cut to `columns` characters, from a prefix of `prefixBytes`.
    static let lineCount = 12, prefixBytes = 4096
    private static let inset: CGFloat = 8
    private static var textFont: NSFont { NSFont.monospacedSystemFont(ofSize: 10, weight: .regular) }
    /// How many characters of the monospace font fit the page's width inside its insets.
    static let columns = Int((pageWidth - 2 * inset) / ("M" as NSString).size(withAttributes: [.font: textFont]).width)

    /// The preview of `data` for `kind` at `scale` pixels to the point, nil for bytes the kind cannot read, a locked PDF, a page with no usable box, and a file over `mostBytes`.
    /// Runs off the main actor: Apple documents only the HTML importer as main-thread-only (`NSAttributedString.init(data:options:documentAttributes:)`, Discussion).
    static func preview(_ data: Data, kind: PreviewKind, scale: CGFloat) -> Thumbnail? {
        guard data.count <= mostBytes else { return nil }
        switch kind {
        case .pdf: return page(of: data, scale: scale)
        case .text: return firstLines(of: data).flatMap { lines in render(NSAttributedString(string: lines.joined(separator: "\n"), attributes: textAttributes), scale: scale) }
        case .docx, .doc, .odt:
            guard let document = try? NSAttributedString(data: data, options: [.documentType: kind.documentType], documentAttributes: nil) else { return nil }
            return render(document.attributedSubstring(from: NSRange(location: 0, length: min(document.length, 2000))), scale: scale)
        }
    }

    /// The first lines of UTF-8 text: the whole file must be UTF-8 with no NUL, then a prefix cut at a scalar boundary is split on every newline (a CRLF or a CR alone
    /// counts, so that one 20 MiB line is not drawn) and each line is cut to the card's columns.
    static func firstLines(of data: Data) -> [String]? {
        guard !data.contains(0), let text = String(validating: data, as: UTF8.self) else { return nil }
        var head = text.utf8.prefix(prefixBytes)
        var prefix = String(head)
        while prefix == nil { head = head.dropLast(); prefix = String(head) }
        var lines = (prefix ?? "").split(omittingEmptySubsequences: false, whereSeparator: \.isNewline).prefix(lineCount).map { String($0.prefix(columns)) }
        while lines.last?.isEmpty == true { lines.removeLast() }
        return lines
    }

    private static var textAttributes: [NSAttributedString.Key: Any] {
        let style = NSMutableParagraphStyle()
        style.lineBreakMode = .byClipping
        return [.font: textFont, .paragraphStyle: style]
    }

    /// Page 1, fitted into `pageWidth` by `maxHeight` points with its ratio kept.
    private static func page(of data: Data, scale: CGFloat) -> Thumbnail? {
        guard let provider = CGDataProvider(data: data as CFData), let document = CGPDFDocument(provider), document.isUnlocked, let page = document.page(at: 1) else { return nil }
        var box = page.getBoxRect(.cropBox)
        if turn(of: page) % 180 != 0 { box = CGRect(x: 0, y: 0, width: box.height, height: box.width) }
        // A zero box would make the size NaN, which cannot become an integer.
        guard box.width.isFinite, box.height.isFinite, box.width >= 1, box.height >= 1 else { return nil }
        let fit = min(pageWidth / box.width, maxHeight / box.height)
        return bitmap(CGSize(width: box.width * fit, height: box.height * fit), scale: scale) { context, rect in
            context.concatenate(fitting(page, box: page.getBoxRect(.cropBox), into: rect))
            context.drawPDFPage(page)
        }
    }

    /// The transform that turns the page's crop box, as the page's own rotation shows it, into `rect`, scaled uniformly (`getDrawingTransform` never scales a page up, which
    /// would leave a small page in a corner of its bitmap).
    private static func fitting(_ page: CGPDFPage, box: CGRect, into rect: CGRect) -> CGAffineTransform {
        let (w, h) = (box.width, box.height)
        // The box's own corner to the origin, then the quarter turns clockwise as a viewer shows them.
        let moved = CGAffineTransform(translationX: -box.minX, y: -box.minY)
        let (turned, size): (CGAffineTransform, CGSize) = switch turn(of: page) {
        case 90: (CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: w), CGSize(width: h, height: w))
        case 180: (CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: w, ty: h), CGSize(width: w, height: h))
        case 270: (CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: h, ty: 0), CGSize(width: h, height: w))
        default: (.identity, CGSize(width: w, height: h))
        }
        let factor = min(rect.width / size.width, rect.height / size.height)
        let centred = CGAffineTransform(scaleX: factor, y: factor).concatenating(CGAffineTransform(translationX: (rect.width - size.width * factor) / 2, y: (rect.height - size.height * factor) / 2))
        return moved.concatenating(turned).concatenating(centred)
    }

    /// The page's rotation as 0, 90, 180 or 270; any other value (the format allows only multiples of 90) is drawn upright, and sized so.
    private static func turn(of page: CGPDFPage) -> Int {
        let turn = ((Int(page.rotationAngle) % 360) + 360) % 360
        return turn % 90 == 0 ? turn : 0
    }

    /// `text` on a page `pageWidth` wide, as high as the text up to `maxHeight`; nil for a text with nothing to show.
    private static func render(_ text: NSAttributedString, scale: CGFloat) -> Thumbnail? {
        guard text.string.contains(where: { !$0.isWhitespace }) else { return nil }
        let area = CGSize(width: pageWidth - 2 * inset, height: maxHeight - 2 * inset)
        let used = text.boundingRect(with: area, options: .usesLineFragmentOrigin)
        let size = CGSize(width: pageWidth, height: min(maxHeight, used.height.rounded(.up) + 2 * inset))
        return bitmap(size, scale: scale) { context, _ in
            context.scaleBy(x: scale, y: scale)
            let graphics = NSGraphicsContext(cgContext: context, flipped: false)
            NSGraphicsContext.saveGraphicsState()
            defer { NSGraphicsContext.restoreGraphicsState() }
            NSGraphicsContext.current = graphics
            text.draw(with: CGRect(x: inset, y: inset, width: area.width, height: size.height - 2 * inset), options: .usesLineFragmentOrigin)
        }
    }

    /// A white bitmap of `size` points at `scale`, which `draw` fills: each side is checked finite and held within 1 to 4096 pixels before it becomes an integer. The thumbnail
    /// carries the size in points of the pixels it holds.
    private static func bitmap(_ size: CGSize, scale: CGFloat, draw: (CGContext, CGRect) -> Void) -> Thumbnail? {
        let (width, height) = ((size.width * scale).rounded(), (size.height * scale).rounded())
        guard width.isFinite, height.isFinite else { return nil }
        let (w, h) = (Int(min(max(width, 1), 4096)), Int(min(max(height, 1), 4096)))
        guard let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        let rect = CGRect(x: 0, y: 0, width: w, height: h)
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(rect)
        draw(context, rect)
        return context.makeImage().map { Thumbnail($0, points: CGSize(width: CGFloat(w) / scale, height: CGFloat(h) / scale)) }
    }
}
