import AVFoundation
import UIKit
import Vision
import VisionKit

/// The camera's QR code scanner in a sheet (design M8). The first code read ends it; `Close` and a
/// swipe down cancel it; the camera stops as it ends. One scan each.
@MainActor
final class CodeScanner: NSObject, DataScannerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
    private static let line = "Scan the code your other device shows under Add a device."

    private var scanner: DataScannerViewController?
    private var done: CheckedContinuation<Scan, Never>?

    func scan(over presenter: UIViewController) async -> Scan {
        guard DataScannerViewController.isSupported else { return .unavailable }
        // The system asks at the first use; a refusal stands until it is changed in Settings.
        guard await AVCaptureDevice.requestAccess(for: .video) else { return .denied }
        guard DataScannerViewController.isAvailable else { return .unavailable }
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
        scanner.delegate = self
        self.scanner = scanner
        cover(scanner.overlayContainerView)
        return await withCheckedContinuation { done in
            self.done = done
            let taken = Self.present(scanner, over: presenter) { [weak self] in
                do { try scanner.startScanning() } catch { self?.end(.unavailable) }
            }
            guard taken else { return end(.unavailable) }
            scanner.presentationController?.delegate = self
        }
    }

    /// Presents `sheet`; false where UIKit refused it, which leaves it with no `presentingViewController` (measured, iOS
    /// 26.0). It also has none, until later, over a presenter that is coming up or waits for a dismissal. Not for a share
    /// sheet, which has none until later over any presenter.
    static func present(_ sheet: UIViewController, over presenter: UIViewController, completion: @escaping () -> Void) -> Bool {
        let waits = presenter.isBeingPresented || presenter.presentedViewController?.isBeingDismissed == true
        presenter.present(sheet, animated: true, completion: completion)
        return waits || sheet.presentingViewController != nil
    }

    /// `Close` and the line that says what to scan, over the camera's picture.
    private func cover(_ view: UIView) {
        var glass = UIButton.Configuration.glass()
        glass.image = UIImage(systemName: "xmark")
        let close = UIButton(configuration: glass, primaryAction: UIAction { [weak self] _ in self?.end(.cancelled) })
        close.accessibilityLabel = "Close"

        let line = UILabel()
        line.text = Self.line
        line.textColor = .white
        line.font = .preferredFont(forTextStyle: .headline)
        line.adjustsFontForContentSizeCategory = true
        line.textAlignment = .center
        line.numberOfLines = 0
        line.layer.shadowOpacity = 0.8
        line.layer.shadowRadius = 4
        line.layer.shadowOffset = .zero

        for part in [close, line] {
            part.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(part)
        }
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            close.topAnchor.constraint(equalTo: safe.topAnchor, constant: 16),
            close.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 16),
            close.widthAnchor.constraint(greaterThanOrEqualToConstant: 44),
            close.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
            line.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 32),
            line.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -32),
            line.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -48),
        ])
    }

    /// The first call answers the scan; a later one does nothing.
    private func end(_ scan: Scan) {
        guard let done else { return }
        self.done = nil
        scanner?.stopScanning()
        let presenting = scanner?.presentingViewController
        scanner = nil
        // Answered once the sheet is gone, so that a next one can be shown. A sheet swiped away is gone already.
        guard let presenting else { return done.resume(returning: scan) }
        presenting.dismiss(animated: true) { done.resume(returning: scan) }
    }

    func dataScanner(_ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]) {
        for case .barcode(let code) in addedItems {
            // A code that holds no text ends the scan too: the page says it is not the one.
            return end(.scanned(code.payloadStringValue ?? ""))
        }
    }

    func dataScanner(_ dataScanner: DataScannerViewController, becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) {
        end(.unavailable)
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        end(.cancelled)
    }
}
