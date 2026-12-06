// An image at its place in the composer's text (images in place design, 4.1): a U+FFFC the field draws as the image's thumbnail with its number, or as a chip
// `Image N…` in the mention's style while the image is read, and the id that finds the image it stands for. The model never holds the attachment: it holds the ids
// (`ComposerModel.markers`).
import AppKit
import DesignSystem
import Foundation

/// The marker of an inline image: an attachment that draws the image's thumbnail with N on it, or `Image N…` while the image is read, N being its rank among the
/// field's markers.
final class ImageMarker: NSTextAttachment {
    let id: UUID

    init(id: UUID) {
        self.id = id
        super.init(data: nil, ofType: nil)
        // TextKit 1 asks an attachment for its bounds and its image only when it holds one; the real ones are drawn by `image(forBounds:...)`.
        image = NSImage(size: NSSize(width: 1, height: 1))
    }

    /// A marker is never read from a pasteboard or a file: the field's copy writes its words, never the attachment.
    required init?(coder: NSCoder) { nil }

    private static var font: NSFont { PardnerFont.uiCT(size: 12, weight: .medium) as NSFont }
    private static let padding: CGFloat = 6

    /// The next U+FFFC of `ns` from `from` up to `end` (the end of `ns`), as a range, or a location of `NSNotFound`. Literal: a search that is not takes a U+FFFC with a
    /// combining mark after it for one composed character and skips it, while the model and `outgoing` count each scalar.
    static func nextPicture(in ns: NSString, from: Int = 0, to end: Int? = nil) -> NSRange {
        ns.range(of: "\u{FFFC}", options: .literal, range: NSRange(location: from, length: (end ?? ns.length) - from))
    }

    /// The markers of `text` in order, one entry for each U+FFFC: the id of its `ImageMarker`, nil for a U+FFFC that carries none (an orphan).
    static func ids(in text: NSAttributedString) -> [UUID?] {
        let ns = text.string as NSString
        var out: [UUID?] = []
        var at = nextPicture(in: ns)
        while at.location != NSNotFound {
            out.append((text.attribute(.attachment, at: at.location, effectiveRange: nil) as? ImageMarker)?.id)
            at = nextPicture(in: ns, from: at.location + 1)
        }
        return out
    }

    /// `text` with an `ImageMarker` put back at its k-th U+FFFC for the k-th entry of `markers`; a U+FFFC with a nil or no entry stays bare.
    static func putting(_ markers: [UUID?], in text: NSAttributedString) -> NSAttributedString {
        let ns = text.string as NSString
        var at = nextPicture(in: ns)
        guard at.location != NSNotFound else { return text }
        let out = NSMutableAttributedString(attributedString: text)
        var k = 0
        while at.location != NSNotFound {
            if k < markers.count, let id = markers[k] { out.addAttribute(.attachment, value: ImageMarker(id: id), range: at) }
            k += 1
            at = nextPicture(in: ns, from: at.location + 1)
        }
        return out
    }

    /// The number the chip shows: how many markers stand up to and including the one at `index`.
    static func rank(at index: Int, in storage: NSTextStorage?) -> Int {
        guard let storage, index < storage.length else { return 1 }
        var rank = 0
        storage.enumerateAttribute(.attachment, in: NSRange(location: 0, length: index + 1)) { value, _, _ in
            if value is ImageMarker { rank += 1 }
        }
        return max(rank, 1)
    }

    /// The chip's words in the field `container` belongs to.
    func words(in container: NSTextContainer?, at index: Int) -> String { Self.words(of: look(in: container, at: index)) }

    private static func words(of look: Look) -> String { "Image \(look.rank)" + (look.reading ? "\u{2026}" : "") }

    /// The thumbnail's height: about three lines of the field's text in the small composer, which grows to eight lines and must hold the whole line of the thumbnail, and about
    /// nine in the composer's window (the owner's decision, 2026-12-06).
    private static let smallHeight: CGFloat = 54, windowHeight: CGFloat = 162
    /// The least a thumbnail is cut to in a line too narrow for it, in width and in height: the badge with its number is about 20 points across and as high as a line of 12 point text.
    private static let least: CGFloat = 24
    /// The thumbnail's width over its height, whatever the image's: a panorama or a tall screenshot stays a thumbnail.
    private static let ratios: ClosedRange<CGFloat> = 0.5...3

    /// What the marker at `index` of a field shows: its rank, whether its image is being read, the image's thumbnail once it is held, whether the field is the composer's window,
    /// the room the bot's label takes from its first line, and the room its block (a list item's bullet, a quote's bar) takes from every line of its paragraph.
    private struct Look {
        let rank: Int
        let reading: Bool
        let thumbnail: Thumbnail?
        let fills: Bool
        let indent: CGFloat
        let blockIndent: CGFloat
    }

    /// What the marker at `index` of the field `container` belongs to shows.
    private func look(in container: NSTextContainer?, at index: Int) -> Look {
        let field = container?.textView as? ComposerTextView
        // The text system draws on the main thread.
        let id = id
        return MainActor.assumeIsolated {
            let model = field?.coordinator?.parent.model
            let reading = model?.isReading(id) == true
            let thumbnail = reading ? nil : model?.attachments.first { $0.marker == id }?.thumbnail
            let storage = field?.textStorage
            let style = storage.flatMap { index < $0.length ? $0.attribute(.paragraphStyle, at: index, effectiveRange: nil) as? NSParagraphStyle : nil }
            return Look(rank: ImageMarker.rank(at: index, in: storage), reading: reading, thumbnail: thumbnail, fills: field?.coordinator?.parent.fills == true, indent: field?.firstLineIndent ?? 0,
                        blockIndent: style?.headIndent ?? 0)
        }
    }

    override func attachmentBounds(for textContainer: NSTextContainer?, proposedLineFragment lineFrag: CGRect, glyphPosition position: CGPoint, characterIndex charIndex: Int) -> CGRect {
        let look = look(in: textContainer, at: charIndex)
        if let thumbnail = look.thumbnail {
            let ratio = min(max(thumbnail.ratio, Self.ratios.lowerBound), Self.ratios.upperBound)
            var height = look.fills ? Self.windowHeight : Self.smallHeight
            // TextKit 1 offers the container's whole width, whatever the paragraph's indents (measured 2026-12-06): the block's room (`headIndent`, which every line of its paragraph
            // has) is taken off it, and on the first line, the one at the top, the bot's label is too. A thumbnail wider than its line is cut on the right, so it is made narrower,
            // and as much lower.
            let room = lineFrag.width - look.blockIndent - (lineFrag.minY == 0 ? look.indent : 0)
            let natural = ceil(height * ratio)
            let width = max(min(natural, room), Self.least)
            if width < natural { height = max(ceil(width / ratio), Self.least) }
            return CGRect(x: 0, y: Self.font.descender, width: width, height: height)
        }
        let width = ceil((Self.words(of: look) as NSString).size(withAttributes: [.font: Self.font]).width) + 2 * Self.padding
        return CGRect(x: 0, y: Self.font.descender - 1, width: width, height: ceil(Self.font.ascender - Self.font.descender) + 2)
    }

    override func image(forBounds imageBounds: CGRect, textContainer: NSTextContainer?, characterIndex charIndex: Int) -> NSImage? {
        let look = look(in: textContainer, at: charIndex)
        let font = Self.font
        // Drawn when the image is, so that the colours follow the appearance of the window.
        guard let thumbnail = look.thumbnail else {
            let words = Self.words(of: look)
            return NSImage(size: imageBounds.size, flipped: false) { rect in
                NSColor(PardnerColor.mentionBg).setFill()
                NSBezierPath(roundedRect: rect, xRadius: PardnerMetrics.controlRadius, yRadius: PardnerMetrics.controlRadius).fill()
                (words as NSString).draw(at: NSPoint(x: Self.padding, y: 1), withAttributes: [.font: font, .foregroundColor: NSColor(PardnerColor.agentText)])
                return true
            }
        }
        let number = "\(look.rank)" as NSString
        return NSImage(size: imageBounds.size, flipped: false) { rect in
            let frame = NSBezierPath(roundedRect: rect.insetBy(dx: 0.5, dy: 0.5), xRadius: PardnerMetrics.thumbnailRadius, yRadius: PardnerMetrics.thumbnailRadius)
            NSGraphicsContext.saveGraphicsState()
            frame.addClip()
            // Filled, as the chips above the field draw theirs: the image is cut to the frame, never squeezed.
            let scale = max(rect.width / CGFloat(thumbnail.image.width), rect.height / CGFloat(thumbnail.image.height))
            let size = CGSize(width: CGFloat(thumbnail.image.width) * scale, height: CGFloat(thumbnail.image.height) * scale)
            // The thumbnail is larger than its place: the default interpolation of a reduction is coarse.
            NSGraphicsContext.current?.cgContext.interpolationQuality = .high
            NSGraphicsContext.current?.cgContext.draw(thumbnail.image, in: CGRect(x: rect.midX - size.width / 2, y: rect.midY - size.height / 2, width: size.width, height: size.height))
            NSGraphicsContext.restoreGraphicsState()
            NSColor(PardnerColor.line).setStroke()
            frame.stroke()
            // The number the text's `[Image N]` will carry, in the mention's colours at the top left.
            let words = number.size(withAttributes: [.font: font])
            let badge = CGRect(x: rect.minX + 3, y: rect.maxY - 3 - ceil(words.height), width: ceil(words.width) + 2 * 4, height: ceil(words.height))
            NSColor(PardnerColor.mentionBg).setFill()
            NSBezierPath(roundedRect: badge, xRadius: PardnerMetrics.controlRadius, yRadius: PardnerMetrics.controlRadius).fill()
            number.draw(at: NSPoint(x: badge.minX + 4, y: badge.minY), withAttributes: [.font: font, .foregroundColor: NSColor(PardnerColor.agentText)])
            return true
        }
    }
}
