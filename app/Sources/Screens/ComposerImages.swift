// An image at its place in the composer's text (images in place design, 4.1): a U+FFFC the field draws as a chip, `Image N` in the mention's style, and the id that
// finds the image it stands for. The model never holds the attachment: it holds the ids (`ComposerModel.markers`).
import AppKit
import DesignSystem
import Foundation

/// The marker of an inline image: an attachment that draws `Image N` (`Image N…` while the image is read), N being its rank among the field's markers.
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
    func words(in container: NSTextContainer?, at index: Int) -> String {
        let field = container?.textView as? ComposerTextView
        // The text system draws on the main thread.
        let id = id
        return MainActor.assumeIsolated {
            let reading = field?.coordinator?.parent.model.isReading(id) == true
            return "Image \(ImageMarker.rank(at: index, in: field?.textStorage))" + (reading ? "\u{2026}" : "")
        }
    }

    override func attachmentBounds(for textContainer: NSTextContainer?, proposedLineFragment lineFrag: CGRect, glyphPosition position: CGPoint, characterIndex charIndex: Int) -> CGRect {
        let width = ceil((words(in: textContainer, at: charIndex) as NSString).size(withAttributes: [.font: Self.font]).width) + 2 * Self.padding
        return CGRect(x: 0, y: Self.font.descender - 1, width: width, height: ceil(Self.font.ascender - Self.font.descender) + 2)
    }

    override func image(forBounds imageBounds: CGRect, textContainer: NSTextContainer?, characterIndex charIndex: Int) -> NSImage? {
        let words = words(in: textContainer, at: charIndex)
        let font = Self.font
        // Drawn when the image is, so that the colours follow the appearance of the window.
        return NSImage(size: imageBounds.size, flipped: false) { rect in
            NSColor(PardnerColor.mentionBg).setFill()
            NSBezierPath(roundedRect: rect, xRadius: PardnerMetrics.controlRadius, yRadius: PardnerMetrics.controlRadius).fill()
            (words as NSString).draw(at: NSPoint(x: Self.padding, y: 1), withAttributes: [.font: font, .foregroundColor: NSColor(PardnerColor.agentText)])
            return true
        }
    }
}
