/**
 * The Profile pane's state (`ProfileModel.swift`): the name and the picture being edited, the sentence of
 * the last answer and what is in flight. The pane stands on the profile the link shows (`profileShown`).
 * Nothing is saved by a button: a picture is committed when it is made, a name at its triggers, each
 * commit one `profile:set` of the fields it commits, and the edits go when the `profile-write` effect
 * shows them saved. A closed window and an ended pairing take the page with them.
 *
 * A commit posts its call at once, before any answer: a window that closes waits for none. So a name is
 * not asked about first, as Swift's is: the protocol refuses a bad one, and the check says which it was.
 */
import type { ArgOf, Sent } from "../../host-interface.ts";
import { FAILED, NOT_CONNECTED, NOT_READY } from "../form/sentences.ts";
import type { ShownProfile } from "../shared/reading/reading.ts";
import { type Made, type PictureSource, REFUSAL_LINES } from "./picture.ts";
import { createStore } from "./store.ts";

/** The most code points `profile:set` takes of a name, the protocol's own limit. */
const MOST = 64;
const NAME_RULE = "Use up to 64 characters, with no hidden characters and no @.";
const NOT_SAVED = "Pardner could not store your profile on this Mac.";
const BAD_PICTURE = "This file is not a picture Pardner can use.";
const BAD_PROFILE = "Pardner could not save your profile: check your name and try again.";
const OTHER = "Pardner could not save your profile. Try again in a moment.";

export type Patch = ArgOf<"profile:set">;
type Picture = NonNullable<Patch["picture"]>;

export interface ProfileState {
  /** The name typed; absent while the field shows the shown name. */
  readonly edited?: string | undefined;
  /** The picture chosen or removed and not yet shown saved. */
  readonly picture?: Picture | undefined;
  readonly problem?: string | undefined;
  readonly pictureProblem?: string | undefined;
  /** The person's id in full, as a new device is given it. */
  readonly person?: string | undefined;
}

export interface ProfileCalls {
  shown(): ShownProfile;
  write(patch: Patch): Promise<Sent>;
  fits(name: string): Promise<boolean>;
  person(): Promise<string | undefined>;
  picture(source: PictureSource): Promise<Made>;
}

const same = (a: Uint8Array | string | undefined, b: Uint8Array | string | undefined) =>
  a === b ||
  (a instanceof Uint8Array &&
    b instanceof Uint8Array &&
    a.length === b.length &&
    a.every((byte, i) => byte === b[i]));

/** Whether `shown` is what an edit of the picture asked for. */
const saved = (picture: Picture | undefined, shown: ShownProfile) =>
  picture === "remove" ? shown.icon === undefined : same(picture, shown.icon);

/** The line under the pane while the device cannot take a change, or its last one was not applied. */
export function notice(shown: ShownProfile): string | undefined {
  if (!shown.current)
    return shown.behind
      ? "Your profile from your other devices is still being read."
      : "Reading your profile…";
  return shown.notApplied
    ? "Your last change to your profile was not applied. Make it again if you still want it."
    : undefined;
}

/** What the mark of the picture row is drawn from: the chosen picture, else the profile's, none once removed. */
export function picturesShown(state: ProfileState, shown: ShownProfile): readonly Uint8Array[] {
  const picture = state.picture ?? shown.icon;
  return picture instanceof Uint8Array ? [picture] : [];
}

/** The Profile pane: the owner's edits of name and picture, and the commits it asks of the link. */
export function createProfileModel(calls: ProfileCalls) {
  const store = createStore<ProfileState>({});
  // The value of each field in flight: a commit of the same one is skipped.
  let nameSent: string | undefined;
  let pictureSent: Picture | undefined;
  // Which choice of a picture is the newest: an older one that ends later is dropped.
  let choices = 0;

  /**
   * The call ended with no effect to wait for. Each value of it leaves its slot only while the slot still
   * holds it, and a picture it sent is dropped when it is still the edit.
   */
  function release(patch: Patch, dropPicture: boolean): void {
    if (patch.name !== undefined && nameSent === patch.name) nameSent = undefined;
    if (patch.picture === undefined) return;
    if (same(pictureSent, patch.picture)) pictureSent = undefined;
    if (dropPicture && same(store.get().picture, patch.picture)) store.set({ picture: undefined });
  }

  function refuseName(patch: Patch): void {
    release(patch, false);
    store.set({ problem: NAME_RULE });
  }

  async function finish(answer: Sent, patch: Patch): Promise<void> {
    // `queued` ends nothing: the effect does.
    if (answer.is === "queued") return;
    const badInput = answer.is === "refused" && answer.why === "bad-input";
    if (badInput && patch.name !== undefined) {
      if (!(await calls.fits(patch.name).catch(() => true))) {
        refuseName(patch);
        return;
      }
    }
    release(patch, true);
    let problem = OTHER;
    if (answer.is === "not-saved") problem = NOT_SAVED;
    else if (answer.is === "ended") problem = NOT_CONNECTED;
    else if (badInput) problem = patch.picture instanceof Uint8Array ? BAD_PICTURE : BAD_PROFILE;
    else if (answer.why === "not-ready") problem = NOT_READY;
    store.set({ problem });
  }

  function send(patch: Patch): void {
    nameSent = patch.name ?? nameSent;
    pictureSent = patch.picture ?? pictureSent;
    store.set({ problem: undefined });
    // The host takes no longer name, and would refuse the request whole.
    if (patch.name !== undefined && [...patch.name].length > MOST) {
      refuseName(patch);
      return;
    }
    void calls.write(patch).then(
      (answer) => finish(answer, patch),
      () => {
        release(patch, true);
        store.set({ problem: FAILED });
      },
    );
  }

  /** A picture edit goes alone once the device is current and there is a profile to build over. */
  function commitPicture(): void {
    const { picture } = store.get();
    const { current, base } = calls.shown();
    if (picture !== undefined && !same(picture, pictureSent) && current && base) send({ picture });
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    type: (text: string) => store.set({ edited: text }),
    /**
     * A trigger of the name's commit: Return, the field losing focus, leaving the pane, the window losing
     * focus or closing. A name equal to the shown one, or empty, drops the edit.
     */
    commitName(): void {
      const { edited, picture } = store.get();
      if (edited === undefined) return;
      const shown = calls.shown();
      const name = edited.trim();
      if (name === "" || name === shown.name) {
        store.set({ edited: undefined });
        return;
      }
      if (!shown.current || name === nameSent) return;
      // A picture kept for want of a profile to build over goes with the name.
      const kept =
        picture instanceof Uint8Array && !same(picture, pictureSent) && !same(picture, shown.icon);
      send({ name, ...(kept && { picture }) });
    },
    /** The file chosen or dropped becomes the picture, committed when it is made. */
    async choose(source: PictureSource): Promise<void> {
      const mine = ++choices;
      store.set({ pictureProblem: undefined });
      const made = await calls.picture(source).catch((): Made => ({ refused: "unreadable" }));
      if (mine !== choices) return;
      if ("refused" in made) {
        store.set({ pictureProblem: REFUSAL_LINES[made.refused] });
        return;
      }
      const shown = calls.shown();
      if (!shown.current) return;
      store.set({ picture: same(made.bytes, shown.icon) ? undefined : made.bytes });
      commitPicture();
    },
    removePicture(): void {
      choices++;
      const picture = calls.shown().icon === undefined ? undefined : ("remove" as const);
      store.set({ picture, pictureProblem: undefined });
      commitPicture();
    },
    /** One `profile-write` effect was folded into the reading: an edit it shows is saved and goes. */
    written(): void {
      const shown = calls.shown();
      const { edited, picture } = store.get();
      if (edited !== undefined && edited.trim() === shown.name) store.set({ edited: undefined });
      if (nameSent === shown.name) nameSent = undefined;
      if (saved(picture, shown)) store.set({ picture: undefined });
      if (saved(pictureSent, shown)) pictureSent = undefined;
      commitPicture();
    },
    /** The pane opened: the person's id is read, for the line that shows it. */
    open(): void {
      void calls.person().then(
        (person) => store.set({ person }),
        () => {},
      );
    },
  };
}
