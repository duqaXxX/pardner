/**
 * The message window, followed by the main process (new thread window design, section 4). A composer asks for it when its labelled
 * message would open a thread; the message stays in the composer's draft until the window's Send, which holds it and sends it with what the
 * window chose, and closes the composer's own window as a send does. Cancel, Escape and the traffic lights change nothing: the window ends
 * and the draft is where it was. One message window is open at a time, so one ask is followed at a time, and what is followed is that window.
 */
import { opensFrom, startsThread } from "../composer-rules.ts";
import type { PlaceRef, Results, StartChoice } from "../host-interface.ts";
import type { Drafts } from "./composer-drafts.ts";
import type { ComposerWindows } from "./composer-windows.ts";
import { Refusal, type Sender } from "./router.ts";

export interface Starts {
  /**
   * `composer:start`: opens the message window of the place's channel and answers `opened`, or `starting` for a window of this very channel
   * and bot that is already open (raised): its Send is from then on this composer's. A place with a thread is refused unless `newThread`
   * says its draft opens one: a reply opens no thread.
   */
  ask(
    from: Sender,
    arg: { place: PlaceRef; bot: string; newThread?: boolean },
  ): Promise<Results["composer:start"]>;
  /**
   * `start:send`, from the window `from`: holds the followed place's message and sends it with `choice`, when the window chose. Refused (a `Refusal`) from any
   * window but the one followed. A label gone from the draft (a thread's draft: its ticked items gone), a draft that is now a word or a shell command (`now-command`: the window
   * promised a thread's start, and a word changes the channel instead), a message that cannot go (`refused`, with why: too long
   * with its start, too many files, another one held for a set-up), a draft with nothing to send, or a message the send's own check
   * refuses, sends nothing and leaves both windows open.
   */
  send(from: Sender, arg: { choice?: StartChoice | undefined }): Results["start:send"];
  /** The window `id` ended, by any means: it is followed no more. */
  closed(id: number): void;
}

export function createStarts(deps: {
  windows: Pick<ComposerWindows, "open" | "close" | "startWindow">;
  drafts: Pick<Drafts, "botOf" | "messageOf" | "refusalOf" | "hold" | "sendHeld">;
}): Starts {
  const { windows, drafts } = deps;
  // The window being followed and the composer it is for, from `opened` to the window's closing or its Send: `from` is the composer's
  // sender, the one `sendHeld` sends as.
  let following: { window: number; bot: string; place: PlaceRef; from: Sender } | undefined;

  return {
    async ask(from, { place, bot, newThread = false }) {
      if (!opensFrom(place, newThread)) throw new Refusal("composer:start", "wrong shape");
      const answer = await windows.open({
        kind: "form",
        form: { is: "start", channel: place.channel, bot },
      });
      if (answer?.is !== "opened" && answer?.is !== "busy") return undefined;
      // A window that closed, or was replaced, while its page loaded is none: nothing is followed, so no later Send can take this draft.
      const window = windows.startWindow(place.channel, bot);
      // An `opened` that answers after a later ask of the same window leaves that ask followed.
      if (window !== undefined && (answer.is === "busy" || following?.window !== window))
        following = { window, bot, place, from };
      return { is: answer.is === "opened" ? "opened" : "starting" };
    },

    send(from, { choice }) {
      if (following?.window !== from.id) throw new Refusal("start:send", "not allowed");
      const { window, bot, place, from: composer } = following;
      // A channel's draft names its bot by its mention, a thread's by its ticked items: each says which went.
      if (drafts.botOf(place) !== bot)
        return { is: place.thread === undefined ? "no-mention" : "no-items" };
      // The draft is read as the bot will read it: what the window was asked for may have been edited into a word since.
      const message = drafts.messageOf(place);
      if (message !== undefined && !startsThread(message.text, message.files))
        return { is: "now-command" };
      const line = drafts.refusalOf(place, choice);
      if (line !== undefined) return { is: "refused", line };
      if (!drafts.hold(place, bot)) return { is: "no-message" };
      if (!drafts.sendHeld(composer, place, choice === undefined ? undefined : { start: choice }))
        return { is: "no-message" };
      following = undefined;
      windows.close(window);
      return { is: "sent" };
    },

    closed(id) {
      if (following?.window === id) following = undefined;
    },
  };
}
