/**
 * The first mention of a bot not set up, followed by the main process (P7 plan 5.6).
 * A composer asks for the set-up window, the window's steps arrive, and the message of the composer that asked is held while
 * the set-up works, sent when it is done, and put back when it fails or the window closes first. The held message is main's, so a page that is
 * gone changes nothing. Only one first set-up window is open at a time (it is a form window), so one ask is followed at a time, and what is
 * followed is that window: a step or a closing of any other window (a later set-up that changes the bot) is not the flow's.
 */
import { opensFrom } from "../composer-rules.ts";
import type { PlaceRef, Results } from "../host-interface.ts";
import type { Drafts } from "./composer-drafts.ts";
import type { ComposerWindows } from "./composer-windows.ts";
import { Refusal, type Sender } from "./router.ts";

/** The steps of a set-up window: its page's three, and its closing, which the window manager tells. */
export type SetupStep = "started" | "done" | "failed" | "closed";

export interface Setups {
  /**
   * `composer:setup`: opens the bot's first set-up in the place's channel and answers what `window:open` does; an `opened` is followed. A place
   * with a thread is refused unless `newThread` says its draft opens one: a set-up is asked for a message to the channel's top level.
   */
  ask(
    from: Sender,
    arg: { place: PlaceRef; bot: string; newThread?: boolean },
  ): Promise<Results["composer:setup"]>;
  /** A first set-up some other window opened: the same rule applies to the channel's own composer. The channel's settings open a `settings` set-up, which holds no message. */
  opened(from: Sender, channel: string, bot: string): void;
  /** A step of the set-up window `window`; the steps of any window but the one followed are not this flow's. */
  step(window: number, step: SetupStep): void;
}

/** The flow of the held message over the windows and the store of drafts. */
export function createSetups(deps: {
  windows: Pick<ComposerWindows, "open" | "setupWindow">;
  drafts: Pick<Drafts, "hold" | "putBack" | "sendHeld">;
}): Setups {
  const { windows, drafts } = deps;
  // The set-up window being followed and the composer whose message it holds: from `opened` to `done` or the window's closing.
  let following: { window: number; bot: string; place: PlaceRef; from: Sender } | undefined;
  // The window that is the first set-up of `bot` in `channel` now. A window that closed while its page loaded, before the answer reached
  // the one who asked, is none: nothing is followed, so no later set-up of the bot can send a draft nobody asked to send.
  const follow = (place: PlaceRef, bot: string, from: Sender) => {
    const window = windows.setupWindow(place.channel, bot);
    following = window === undefined ? undefined : { window, bot, place, from };
  };

  return {
    async ask(from, { place, bot, newThread = false }) {
      // A set-up is asked for a message to the channel's top level: a thread's composer asks it only for the new thread it opens.
      if (!opensFrom(place, newThread)) throw new Refusal("composer:setup", "wrong shape");
      const answer = await windows.open({
        kind: "form",
        form: { is: "setup", channel: place.channel, bot, mode: "first" },
      });
      // Only the ask that opened the window is followed: a `setting-up` or `busy` answer leaves its message in its draft.
      if (answer?.is === "opened") follow(place, bot, from);
      return answer;
    },

    opened(from, channel, bot) {
      follow({ channel }, bot, from);
    },

    step(window, step) {
      if (following?.window !== window) return;
      const { bot, place, from } = following;
      switch (step) {
        case "started":
          // A retry's second start holds again, once a failure gave the message back; a message still held is kept.
          drafts.hold(place, bot);
          break;
        case "done":
          following = undefined;
          drafts.sendHeld(from, place);
          break;
        case "failed":
          drafts.putBack(place);
          break;
        case "closed":
          following = undefined;
          drafts.putBack(place);
          break;
      }
    },
  };
}
