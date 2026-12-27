/**
 * The phone's one page as a stack of screens over the channel list (iPhone app design M6), decided by
 * the link's state: a paired phone draws it, any other the pairing screens. No DOM here.
 */
import type { Content, Phase } from "../../host-interface.ts";
import type { Hex } from "../shared/reading/ids.ts";

/** A form the main half follows, as `window:content` gives it: a bot's set-up and a new thread's settings. */
export type FollowedForm = Extract<
  Extract<Content, { kind: "form" }>["form"],
  { is: "setup" | "start" }
>;

export type View =
  | { readonly is: "sessions" }
  | { readonly is: "channel"; readonly channel: Hex }
  | { readonly is: "thread"; readonly channel: Hex; readonly root: string }
  | { readonly is: "settings"; readonly channel: Hex }
  /** A screen whose form the main half follows: the page sends `window:close` when the owner leaves it. */
  | { readonly is: "form"; readonly form: FollowedForm };

export interface Nav {
  readonly paired: boolean;
  /** The screens over the list, the one shown last. */
  readonly stack: readonly View[];
}

export const NAV: Nav = { paired: false, stack: [] };

/** `nav` after the link said `phase`. A link that starts again keeps what is on screen (plan 9). */
export function phased(nav: Nav, phase: Phase["is"]): Nav {
  if (phase === "starting") return nav;
  if (phase !== "paired") return nav.paired ? NAV : nav;
  return nav.paired ? nav : { paired: true, stack: [] };
}

/** One name for one screen: what a screen is drawn and kept by. */
export const viewKey = (view: View): string =>
  [
    view.is,
    "channel" in view ? view.channel : "",
    "root" in view ? view.root : "",
    // Each set-up is a screen with a state and a run of its own.
    view.is === "form" ? `${view.form.is}/${view.form.channel}/${view.form.bot}` : "",
  ].join("/");

/**
 * `nav` with `view` on top. The main half follows one form at a time, so a form replaces a form. A thread already in the stack is
 * returned to: its composer has one field, which a second screen of it would take from the first.
 */
export function pushed(nav: Nav, view: View): Nav {
  const top = nav.stack.at(-1);
  if (!nav.paired || (top && viewKey(top) === viewKey(view))) return nav;
  const held =
    view.is === "thread" ? nav.stack.findIndex((one) => viewKey(one) === viewKey(view)) : -1;
  if (held >= 0) return { ...nav, stack: nav.stack.slice(0, held + 1) };
  const under = view.is === "form" && top?.is === "form" ? nav.stack.slice(0, -1) : nav.stack;
  return { ...nav, stack: [...under, view] };
}

/** `nav` without the screen on top; itself when none is. */
export const popped = (nav: Nav): Nav =>
  nav.stack.length === 0 ? nav : { ...nav, stack: nav.stack.slice(0, -1) };

/** `nav` cut at the first screen that is `gone`, with what stands over it. */
export function cut(nav: Nav, gone: (view: View) => boolean): Nav {
  const at = nav.stack.findIndex(gone);
  return at < 0 ? nav : { ...nav, stack: nav.stack.slice(0, at) };
}

/** The screen under the forms and a channel's settings, which read no history of their own: what they stand over. */
const under = ({ stack }: Nav): View | undefined =>
  stack.findLast((view) => view.is !== "form" && view.is !== "settings");

/**
 * The channel screen a send can come from: the one shown, or the one the send's form stands over. Its settings are the owner
 * going elsewhere, which ends the wait for the send's thread.
 */
export function composing(nav: Nav): Extract<View, { is: "channel" }> | undefined {
  const top = nav.stack.findLast((view) => view.is !== "form");
  return top?.is === "channel" ? top : undefined;
}

/** `nav` with the thread started by what `view`, a channel screen, sent over that screen. A form over it stays. */
export function sent(nav: Nav, view: Extract<View, { is: "channel" }>, root: string): Nav {
  const at = nav.stack.indexOf(view);
  if (at < 0) return nav;
  const thread: View = { is: "thread", channel: view.channel, root };
  return { ...nav, stack: [...nav.stack.slice(0, at + 1), thread, ...nav.stack.slice(at + 1)] };
}

/** Which history the screen reads: the board's, a channel's, and a thread's beside its channel. A form and a channel's settings read what they stand over. */
export function wanted(nav: Nav): {
  readonly board: boolean;
  readonly channel?: Hex;
  readonly thread?: { readonly channel: Hex; readonly thread: string };
} {
  const top = under(nav);
  if (top === undefined) return { board: false };
  if (top.is === "sessions") return { board: true };
  if (top.is === "thread")
    return {
      board: false,
      channel: top.channel,
      thread: { channel: top.channel, thread: top.root },
    };
  return "channel" in top ? { board: false, channel: top.channel } : { board: false };
}
