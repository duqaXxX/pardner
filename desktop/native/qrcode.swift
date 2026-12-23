// The QR code of a text as PNG bytes, drawn by Core Image's `CIQRCodeGenerator`, for the Node-API
// bridge (`qrcode-bridge.mm`). The second addon, which the main process alone loads: the key store's
// (`keystore.swift`) stays the link's.
import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation

@objc(PKQRCode) public final class PKQRCode: NSObject {
    /// Pixels to a side of a module.
    private static let scale: CGFloat = 8
    /// The white modules around the code: a reader asks for four, and the generator gives one.
    private static let margin: CGFloat = 3

    /// Nil when the text is longer than a QR code holds (2,331 bytes at this correction level).
    @objc public static func png(_ message: Data) -> Data? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = message
        filter.correctionLevel = "M"
        guard let code = filter.outputImage else { return nil }
        // Nearest sampling: a module's edge stays sharp when it is enlarged.
        let drawn = code.samplingNearest().transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        let ground = CIImage(color: .white).cropped(to: drawn.extent.insetBy(dx: -margin * scale, dy: -margin * scale))
        return CIContext().pngRepresentation(of: drawn.composited(over: ground), format: .L8, colorSpace: CGColorSpaceCreateDeviceGray())
    }
}
