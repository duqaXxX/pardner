// The Profile pane's state (person profile design 8.2, 8.4): the name and the picture being edited, the sentence of the last answer and what is in flight. The pane stands on the profile
// the link shows, this device's pending entry first (`ShownProfile`). Nothing is saved by a button: a picture is committed when its encode ends, a name at the triggers of 8.4, each
// commit one `setProfile` carrying the fields it commits; the edits go when the `profile-write` effect shows them saved.
import AppKit
import Conversation
import Foundation
import Observation
import Relay

@MainActor @Observable
public final class ProfileModel {
    /// The name typed in the field; nil while the person has not edited it, and the field shows the shown name, so a name changed on another
    /// device while the pane is open shows there and the old one is never sent back.
    public var edited: String?
    /// The picture chosen or removed and not yet shown saved; nil while the person has not edited it.
    public private(set) var picture: ProfilePatch.Picture?
    /// The chosen picture decoded, for the mark of the picture row.
    public private(set) var pictureImage: NSImage?
    public private(set) var problem: String?
    /// Why the last file chosen is no picture, under the picture row.
    public private(set) var pictureProblem: String?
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
    /// The value of each field in flight (design 8.4): set when it is committed, before any await, and cleared at the `profile-write` effect that shows it or at the outcome of
    /// the call that carried it, only while the slot still holds that call's value. A commit of the value in the slot is skipped. They outlive the window, so a reopened pane
    /// cannot send the same value twice.
    private var nameSent: String?
    private var pictureSent: ProfilePatch.Picture?
    /// The last profile the pane or an effect handed over: what a commit that has no pane at hand (a change of pane, the window resigning key or closing) compares against.
    @ObservationIgnored private var lastShown = ProfileModel.unread

    /// Before any profile is handed over: not current, so nothing is committed.
    private static let unread = ShownProfile(name: nil, icon: nil, current: false, behind: false, base: false, notApplied: false)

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

    /// The line under the field of the pane while the device cannot take a change, or its last change was not applied (design 3.1, 3.2).
    public static func notice(_ shown: ShownProfile) -> String? {
        if !shown.current { return shown.behind ? "Your profile from your other devices is still being read." : "Reading your profile…" }
        return shown.notApplied ? "Your last change to your profile was not applied. Make it again if you still want it." : nil
    }

    private var trimmed: String? {
        let text = edited?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return text.isEmpty ? nil : text
    }

    // MARK: commits

    /// A trigger of the name's commit (design 8.4: Return, the field losing focus, leaving the pane, the window resigning key, the window closing): the trimmed text is compared with the
    /// name the pane stands on. Equal or empty drops the edit; otherwise it is committed, with a picture kept for want of a profile to build over. Nothing is committed while the device is
    /// not current, or for a value already in flight. `shown` is the pane's; a trigger with no pane at hand passes nil and compares against the last one handed over. The task it returns is for
    /// the tests to await.
    @discardableResult
    func commitName(_ shown: ShownProfile? = nil) -> Task<Void, Never>? {
        let shown = shown ?? lastShown
        lastShown = shown
        guard edited != nil else { return nil }
        guard let name = trimmed, name != shown.name else {
            edited = nil
            return nil
        }
        guard shown.current, name != nameSent else { return nil }
        return send(ProfilePatch(name: name, picture: keptPicture(shown)))
    }

    /// A picture edit that is no standing and in no call yet: with no profile to build over it waits for the name, which sends both.
    private func keptPicture(_ shown: ShownProfile) -> ProfilePatch.Picture? {
        guard case .set(let bytes)? = picture, picture != pictureSent, bytes != shown.icon else { return nil }
        return picture
    }

    /// The picture edit is committed alone once the device is current and there is a profile to build over (`setProfile` refuses a patch with no name, design 3).
    private func commitPicture(_ shown: ShownProfile) -> Task<Void, Never>? {
        guard let picture, picture != pictureSent, shown.current, shown.base else { return nil }
        return send(ProfilePatch(picture: picture))
    }

    /// One `setProfile` call carrying `patch`: its values are in flight from here, before the name's check is awaited (Return and the window closing can fire in the same turn), and each call handles its own answer.
    private func send(_ patch: ProfilePatch) -> Task<Void, Never> {
        if let name = patch.name { nameSent = name }
        if let picture = patch.picture { pictureSent = picture }
        problem = nil
        let (asked, paired, write, fits) = (ticket, pairing, self.write, self.fits)
        let call = Task {
            do {
                if let name = patch.name {
                    guard try await fits(name) else { return finishName(patch, for: asked, pairing: paired) }
                    // The pairing may have ended while the check ran: nothing is written into it.
                    guard paired == pairing else { return }
                }
                finish(try await write(patch), patch, for: asked, pairing: paired)
            } catch { finishFailure(error, patch, for: asked, pairing: paired) }
        }
        lastCall = call
        return call
    }

    /// The newest call a commit made, for the tests to await where the trigger is `SettingsModel`'s.
    private(set) var lastCall: Task<Void, Never>?

    /// The answer to a call. `queued` ends nothing: the `profile-write` effect does (`written`), and the two reach this actor by paths with no order between them. Any other answer ends the
    /// call: its values are no longer in flight, and a picture it sent is dropped from the edits when it is still the edit (the pane then shows the standing picture, with the reading line
    /// when the device is not current).
    func finish(_ outcome: SendOutcome, _ patch: ProfilePatch, for asked: Int? = nil, pairing paired: Int? = nil) {
        guard paired ?? pairing == pairing else { return }
        if case .queued = outcome {} else { release(patch, dropPicture: true, for: asked) }
        guard asked ?? ticket == ticket else { return }
        switch outcome {
        case .queued: problem = nil
        case .notSaved: problem = "Pardner could not store your profile on this Mac."
        case .ended: problem = "Pardner is not connected. Try again in a moment."
        // A `bad-input` is about the picture only when the patch carried a file; a removal has none.
        case .refused("bad-input"): problem = if case .set? = patch.picture { "This file is not a picture Pardner can use." } else { "Pardner could not save your profile: check your name and try again." }
        case .refused("not-ready"): problem = "Pardner is still reading your devices. Try again in a moment."
        case .refused: problem = "Pardner could not save your profile. Try again in a moment."
        }
    }

    /// The name did not pass the package's check: nothing was sent, and a picture kept with it stays kept.
    private func finishName(_ patch: ProfilePatch, for asked: Int, pairing paired: Int) {
        guard paired == pairing else { return }
        release(patch, dropPicture: false, for: asked)
        guard asked == ticket else { return }
        problem = "Use up to 64 characters, with no hidden characters and no @."
    }

    /// The controller threw: the name stays typed and a picture this call sent is dropped when it is still the edit, as for any answer but `queued`; the reason is told as it is.
    func finishFailure(_ error: Error, _ patch: ProfilePatch, for asked: Int? = nil, pairing paired: Int? = nil) {
        guard paired ?? pairing == pairing else { return }
        release(patch, dropPicture: true, for: asked)
        guard asked ?? ticket == ticket else { return }
        problem = Problem.sentence("Pardner could not do this", error, next: "Try again.")
    }

    /// The call ended with no effect to wait for: each value of it leaves its slot only while the slot still holds it, so a later commit's value is not cleared by an earlier call's outcome.
    private func release(_ patch: ProfilePatch, dropPicture: Bool, for asked: Int?) {
        if let name = patch.name, nameSent == name { nameSent = nil }
        guard let sent = patch.picture else { return }
        if pictureSent == sent { pictureSent = nil }
        if dropPicture, asked ?? ticket == ticket, picture == sent { (picture, pictureImage) = (nil, nil) }
    }

    /// One `profile-write` effect was folded into the reading, with the profile the pane stands on now (design 8.2): an edit that equals it is saved and goes, and so does the value in flight
    /// that it shows. An edit typed since stays. A picture kept for want of a profile to build over is committed now that there is one.
    @discardableResult
    func written(_ shown: ShownProfile) -> Task<Void, Never>? {
        lastShown = shown
        if let name = trimmed, name == shown.name { edited = nil }
        if let name = nameSent, name == shown.name { nameSent = nil }
        switch picture {
        case .set(let bytes)? where bytes == shown.icon: (picture, pictureImage) = (nil, nil)
        case .remove? where shown.icon == nil: picture = nil
        default: break
        }
        switch pictureSent {
        case .set(let bytes)? where bytes == shown.icon: pictureSent = nil
        case .remove? where shown.icon == nil: pictureSent = nil
        default: break
        }
        return commitPicture(shown)
    }

    // MARK: the picture

    /// The file chosen or dropped becomes the chosen picture, once ImageIO has cut, scaled and encoded it (off the main actor: a very large image takes seconds), and is committed when
    /// the encode ends (design 8.4). `asked` is the ticket the pane had when the circle was clicked (the open panel is modeless and may answer after the window is gone): the answer is
    /// dropped when it is not the window's now, or a later choice or Remove came after it, or the device is no longer current. A refusal keeps the last choice and says why under the row.
    /// The task it returns, which ends with the call of the commit, is for the tests to await.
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
                let shown = lastShown
                guard shown.current else { return }
                if bytes == shown.icon { return (picture, pictureImage) = (nil, nil) }
                (picture, pictureImage) = (.set(bytes), image)
                await commitPicture(shown)?.value
            case .failure(let refusal): pictureProblem = refusal.line
            }
        }
    }

    /// Remove picture: the chosen picture goes, and the one the profile has is removed at once (`"icon": null`). An import still running is dropped.
    @discardableResult
    public func removePicture(_ shown: ShownProfile) -> Task<Void, Never>? {
        lastShown = shown
        imports += 1
        (importing, pictureProblem, pictureImage) = (false, nil, nil)
        guard shown.icon != nil else {
            picture = nil
            return nil
        }
        picture = .remove
        return commitPicture(shown)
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

    /// The window closed: the edits and the last sentences go, and the edit and sentence of an answer or an import still on its way are ignored. What is in flight stays so.
    func clear() {
        (edited, picture, pictureImage, problem, pictureProblem, importing) = (nil, nil, nil, nil, nil, false)
        imports += 1
        ticket += 1
    }

    /// The pairing ended: nothing of this person's profile is kept, and no call in flight is waited for. The edits go first: the window's `onDisappear` closes after this, and a commit
    /// then finds nothing to send into an ended pairing.
    func reset() {
        clear()
        (nameSent, pictureSent) = (nil, nil)
        person = nil
        pairing += 1
    }

    /// The pane's own profile, handed over when it appears and whenever it changes: the commits that have no pane at hand compare against it.
    func track(_ shown: ShownProfile) { lastShown = shown }
}
