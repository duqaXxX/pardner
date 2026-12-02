// The Profile pane's state (person profile design 8.2): the name and the picture being edited, the answer of the last Save and the Save in flight. The pane stands on the profile
// the link shows, this device's pending entry first (`ShownProfile`); a Save sends the fields edited alone, and the edits go when the `profile-write` effect shows them saved.
import AppKit
import Conversation
import Foundation
import Observation
import Relay

@MainActor @Observable
public final class ProfileModel {
    /// The name typed in the field; nil while the person has not edited it, and the field shows the shown name, so a name changed on another
    /// device while the pane is open shows there and Save never sends the old one back.
    public var edited: String?
    /// The picture chosen or removed and not yet saved; nil while the person has not edited it.
    public private(set) var picture: ProfilePatch.Picture?
    /// The chosen picture decoded, for the mark of the picture row.
    public private(set) var pictureImage: NSImage?
    public private(set) var problem: String?
    /// Why the last file chosen is no picture, under the picture row.
    public private(set) var pictureProblem: String?
    /// A Save is on its way: from the press until the `profile-write` effect shows it stored. It outlives a closing of the window, so a reopened pane cannot send the same
    /// values twice.
    public private(set) var working = false
    /// A file is being made into a picture.
    public private(set) var importing = false
    /// The person's id in full, as a new device is given it; nil until read.
    public private(set) var person: String?
    /// Which showing of the window an answer's edit and sentence belong to: it changes when the window closes, not when the pane changes.
    private(set) var ticket = 0
    /// Which pairing an answer belongs to: an answer from before a reset is no concern of the new one.
    private var pairing = 0
    /// Which import is the newest: an older one that ends later is dropped.
    private var imports = 0
    /// The Save in flight: what it sent, whether the link answered `queued`, and whether the `profile-write` effect showed it. `working` ends when both are so, in either order.
    private var sent: ProfilePatch?
    private var answered = false
    private var matched = false

    /// The calls the pane makes, over the controller; a test gives its own.
    @ObservationIgnored var write: (ProfilePatch) async throws -> SendOutcome
    @ObservationIgnored var fits: (String) async throws -> Bool
    @ObservationIgnored var loadPerson: () async -> String?
    @ObservationIgnored var makePicture: @Sendable (URL) -> Result<Data, AvatarImport.Refusal> = { AvatarImport.picture(from: $0) }

    init(controller: PairingController?) {
        guard let controller else { (write, fits, loadPerson) = ({ _ in .ended }, { _ in true }, { nil }); return }
        (write, fits, loadPerson) = ({ try await controller.setProfile($0) }, { try await controller.personNameFits($0) }, { await controller.handoffValues()?.person })
    }

    // MARK: what the pane shows

    /// The text the field shows: the edit, else the shown name.
    public func text(_ shown: ShownProfile) -> String { edited ?? shown.name ?? "" }

    /// Whether a picture shows: the one chosen, else the one the profile has (nothing once removed).
    public func hasPicture(_ shown: ShownProfile) -> Bool {
        switch picture {
        case .set: true
        case .remove: false
        case nil: shown.icon != nil
        }
    }

    /// The mark of the picture row: the chosen image, else the profile's picture; nil for the initial.
    public func image(_ shown: ShownProfile) -> NSImage? {
        switch picture {
        case .set: pictureImage
        case .remove: nil
        case nil: shown.icon.flatMap(NSImage.init(data:))
        }
    }

    /// The line under the field of the pane while the device cannot take a Save, or its last change was not applied (design 3.1, 3.2).
    public static func notice(_ shown: ShownProfile) -> String? {
        if !shown.current { return shown.behind ? "Your profile from your other devices is still being read." : "Reading your profile…" }
        return shown.notApplied ? "Your last change to your profile was not applied. Make it again if you still want it." : nil
    }

    private var trimmed: String? {
        let text = edited?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return text.isEmpty ? nil : text
    }

    /// The fields a Save would send: those edited and different from the shown profile; nil when there are none. The ends of a name are trimmed: a name has no space at either end.
    private func patch(_ shown: ShownProfile) -> ProfilePatch? {
        let name = trimmed.flatMap { $0 == shown.name ? nil : $0 }
        let change: ProfilePatch.Picture? = switch picture {
        case .set(let bytes)?: bytes == shown.icon ? nil : .set(bytes)
        case .remove?: shown.icon == nil ? nil : .remove
        case nil: nil
        }
        return name == nil && change == nil ? nil : ProfilePatch(name: name, picture: change)
    }

    /// Save is offered once the device is current, with a field edited to a value other than the shown one, a name that is not empty (required when there is no profile to
    /// build over, and a cleared field is not a name), and no Save in flight.
    public func canSave(_ shown: ShownProfile) -> Bool {
        guard shown.current, !working, patch(shown) != nil else { return false }
        return edited == nil ? shown.base : trimmed != nil
    }

    // MARK: Save

    /// Asks the controller to set the fields edited: the name checked first, as the setup form checks it at submit; the answer lands in `finish`. The task it returns is for the tests to await.
    @discardableResult
    public func save(_ shown: ShownProfile) -> Task<Void, Never>? {
        guard canSave(shown), let patch = patch(shown) else { return nil }
        (working, problem) = (true, nil)
        (sent, answered, matched) = (patch, false, false)
        let (asked, paired, write, fits) = (ticket, pairing, self.write, self.fits)
        return Task {
            do {
                if let name = patch.name, !(try await fits(name)) { return finishName(for: asked, pairing: paired) }
                finish(try await write(patch), for: asked, pairing: paired)
            } catch { finishFailure(error, for: asked, pairing: paired) }
        }
    }

    /// The answer to a Save. A refusal ends it and keeps the edits with its sentence; `queued` does not end it: the `profile-write` effect does (`written`), and the two reach this
    /// actor by paths with no order between them.
    func finish(_ outcome: SendOutcome, for asked: Int? = nil, pairing paired: Int? = nil) {
        guard paired ?? pairing == pairing else { return }
        // Read before `end()` clears it: a `bad-input` is about the picture only when the patch carried one.
        let sentPicture = if case .set? = sent?.picture { true } else { false }
        if case .queued = outcome { answered = true } else { end() }
        settled()
        guard asked ?? ticket == ticket else { return }
        switch outcome {
        case .queued: problem = nil
        // No "Try again": the `profile-write` effect has already shown the change and Save is off.
        case .notSaved: problem = "Pardner could not store your profile on this Mac."
        case .ended: problem = "Pardner is not connected. Try again in a moment."
        case .refused("bad-input"): problem = sentPicture ? "This file is not a picture Pardner can use." : "Pardner could not save your profile: check your name and try again."
        case .refused("not-ready"): problem = "Pardner is still reading your devices. Try again in a moment."
        case .refused: problem = "Pardner could not save your profile. Try again in a moment."
        }
    }

    /// The name did not pass the package's check: nothing was sent.
    private func finishName(for asked: Int, pairing paired: Int) {
        guard paired == pairing else { return }
        end()
        guard asked == ticket else { return }
        problem = "Use up to 64 characters, with no hidden characters and no @."
    }

    /// The controller threw: the edit stays, and the reason is told as it is.
    func finishFailure(_ error: Error, for asked: Int? = nil, pairing paired: Int? = nil) {
        guard paired ?? pairing == pairing else { return }
        end()
        guard asked ?? ticket == ticket else { return }
        problem = Problem.sentence("Pardner could not do this", error, next: "Try again.")
    }

    private func end() { (working, sent, answered, matched) = (false, nil, false, false) }

    /// `working` ends once the link answered `queued` and the effect showed what was sent.
    private func settled() { if answered && matched { end() } }

    /// One `profile-write` effect was folded into the reading, with the profile the pane stands on now (design 8.2): an edit that equals it is saved and goes, and a Save whose values
    /// it shows ends. An edit typed since stays.
    func written(_ shown: ShownProfile) {
        if let name = trimmed, name == shown.name { edited = nil }
        switch picture {
        case .set(let bytes)? where bytes == shown.icon: (picture, pictureImage) = (nil, nil)
        case .remove? where shown.icon == nil: picture = nil
        default: break
        }
        if let sent, Self.shows(shown, sent) { matched = true }
        settled()
    }

    private static func shows(_ shown: ShownProfile, _ patch: ProfilePatch) -> Bool {
        if let name = patch.name, name != shown.name { return false }
        switch patch.picture {
        case .set(let bytes)?: return bytes == shown.icon
        case .remove?: return shown.icon == nil
        case nil: return true
        }
    }

    // MARK: the picture

    /// The file chosen or dropped becomes the chosen picture, once ImageIO has cut, scaled and encoded it (off the main actor: a very large image takes seconds). `asked` is the ticket
    /// the pane had when Choose was clicked (the open panel is modeless and may answer after the window is gone): the answer is dropped when it is not the window's now, or a later choice
    /// or Remove came after it. A refusal keeps the last choice and says why under the row. The task it returns is for the tests to await.
    @discardableResult
    public func importPicture(from url: URL, for asked: Int? = nil) -> Task<Void, Never>? {
        guard asked ?? ticket == ticket else { return nil }
        imports += 1
        (importing, pictureProblem) = (true, nil)
        let (asked, mine, paired, make) = (ticket, imports, pairing, makePicture)
        return Task {
            let result = await Task.detached { make(url) }.value
            guard asked == ticket, mine == imports, paired == pairing else { return }
            importing = false
            switch result {
            case .success(let bytes):
                guard let image = NSImage(data: bytes) else { return pictureProblem = AvatarImport.Refusal.notAnImage.line }
                (picture, pictureImage) = (.set(bytes), image)
            case .failure(let refusal): pictureProblem = refusal.line
            }
        }
    }

    /// Remove picture: the chosen picture goes, and the one the profile has goes at Save. An import still running is dropped.
    public func removePicture(_ shown: ShownProfile) {
        imports += 1
        (importing, pictureProblem, pictureImage) = (false, nil, nil)
        picture = shown.icon == nil ? nil : .remove
    }

    // MARK: the window

    /// The pane opened: the person's id is read, for the line that shows it.
    func open() {
        let (paired, load) = (pairing, loadPerson)
        pendingPerson = Task {
            let id = await load()
            if paired == pairing { person = id }
        }
    }

    /// The read of the id that `open` started, for the tests to await.
    private(set) var pendingPerson: Task<Void, Never>?

    /// The window closed: the edits and the last sentences go, and the edit and sentence of an answer or an import still on its way are ignored.
    func clear() {
        (edited, picture, pictureImage, problem, pictureProblem, importing) = (nil, nil, nil, nil, nil, false)
        imports += 1
        ticket += 1
    }

    /// The pairing ended: nothing of this person's profile is kept, and a Save in flight is no more waited for.
    func reset() {
        clear()
        end()
        person = nil
        pairing += 1
    }
}
