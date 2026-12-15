/**
 * The acts on the sidebar's sections (sidebar sections design 6): one act in flight and the rest in
 * the order the person made them, the sentence of each refusal, and the `before` of Move Up and Move Down.
 */
import type { ArgOf, HostApi, Sent } from "../../../host-interface.ts";
import { fits } from "../../shared/reading/code-points.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import { homeOf, type Tree } from "./tree.ts";

/** An act as `sections:arrange` takes it; an absent `section`, `parent` or `before` is none, the top level and last. */
export type Act = ArgOf<"sections:arrange">["act"];

/** How one act ended: made (queued for the relay), or not, with the sentence that says why, none when nothing is to be said. */
export type End = { is: "made" } | { is: "not-made"; sentence?: string };

const NAME_RULE = "Use up to 64 characters, with no hidden characters.";
const SPACE_RULE = "A name cannot start or end with a space.";
const FAILED = "Pardner could not do this: an unexpected error. Try again.";

const notMade = (sentence?: string): End => ({
  is: "not-made",
  ...(sentence !== undefined && { sentence }),
});

/** What the link's answer to `act` means for the person. */
export function endOf(sent: Sent, act: Act): End {
  switch (sent.is) {
    case "queued":
      return { is: "made" };
    case "not-saved":
      return notMade("Pardner could not save the change. Try again.");
    case "ended":
      return notMade("Pardner is not connected. Try again in a moment.");
    case "refused":
      switch (sent.why) {
        // The reading moved between the check and the call: the person acts again.
        case "not-ready":
          return notMade();
        case "too-many":
          return notMade(
            "There are too many sections, or too many channels in sections. Remove some and try again.",
          );
        case "bad-input":
          if (act.is !== "new" && act.is !== "rename")
            return notMade("This section or channel changed on another device. Try again.");
          // The protocol's rule refuses a space (U+0020) at either end, and the page cannot tell which rule a `bad-input` broke.
          return notMade(
            act.name.startsWith(" ") || act.name.endsWith(" ") ? SPACE_RULE : NAME_RULE,
          );
        default:
          return notMade("Pardner could not make this change. Try again in a moment.");
      }
  }
}

/** A name the router refuses for its length before the link can answer `bad-input` for it. */
const unsendable = (act: Act): boolean =>
  (act.is === "new" || act.is === "rename") && !fits(act.name, 1, 64, () => false);

export interface ActQueue {
  /**
   * Queues `act`; `then` is told the end of this act and of no other, and takes its sentence: with no `then` the sentence goes to the
   * line. While not current nothing is queued and `then` is told at once.
   */
  make(act: Act, then?: (end: End) => void): void;
  /** The line of the last refusal. */
  problem(): string | undefined;
  show(sentence: string): void;
  clearProblem(): void;
  /** Keeps the line as it stands until `over` resolves, then draws what it has become: it must not move what a press is on. */
  holdLine(over: Promise<void>): void;
  /** Tells `listener` each time the line changes. */
  subscribe(listener: () => void): () => void;
}

/** The queue over the host's `arrange`; `current` says whether the device has read everything (design 4.1). */
export function actQueue(host: { arrange: HostApi["arrange"]; current(): boolean }): ActQueue {
  const queue: { act: Act; then: ((end: End) => void) | undefined }[] = [];
  const listeners = new Set<() => void>();
  let working = false;
  // The line's sentence, and the one drawn: the same but while the line is held.
  let problem: string | undefined;
  let drawn: string | undefined;
  let holds = 0;

  const draw = () => {
    if (holds > 0 || drawn === problem) return;
    drawn = problem;
    for (const listener of [...listeners]) listener();
  };
  const say = (sentence: string | undefined) => {
    problem = sentence;
    draw();
  };

  async function send({ act, then }: (typeof queue)[number]): Promise<void> {
    let end: End;
    try {
      const sent: Sent = await (unsendable(act)
        ? { is: "refused", why: "bad-input" }
        : host.arrange({ act }));
      end = endOf(sent, act);
    } catch {
      end = notMade(FAILED);
    }
    working = false;
    try {
      if (end.is === "made") say(undefined);
      if (then) then(end);
      else if (end.is === "not-made" && end.sentence !== undefined) say(end.sentence);
    } finally {
      next(); // also after a `then` that throws: the acts behind this one are the person's
    }
  }

  function next(): void {
    if (working) return;
    // The device may have stopped being current since the acts were made: they are all dropped, and the sidebar's line says why.
    if (!host.current()) {
      for (const { then } of queue.splice(0)) then?.(notMade());
      return;
    }
    const head = queue.shift();
    if (!head) return;
    working = true;
    void send(head);
  }

  return {
    make(act, then) {
      if (!host.current()) {
        then?.(notMade());
        return;
      }
      say(undefined);
      queue.push({ act, then });
      next();
    },
    problem: () => drawn,
    show: say,
    clearProblem: () => say(undefined),
    holdLine(over) {
      holds++;
      void over.then(() => {
        holds--;
        draw();
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The act that puts `channel` in `section` (none: "Channels") before `before` (none: last). */
export const channelMove = (channel: Hex, section?: string, before?: Hex): Act => ({
  is: "move-channel",
  channel,
  ...(section !== undefined && { section }),
  ...(before !== undefined && { before }),
});

/**
 * The act of Move Up or Move Down, none where the channel has no neighbour that way in its section ("Channels" has no order). The
 * `before` is a shown neighbour, which is a right place in the whole content too: the channels this device does not hold never show.
 * Up goes before the one above; down before the one two below, which is directly after the one below.
 */
export function moveStep(tree: Tree, channel: Hex, way: "up" | "down"): Act | undefined {
  const home = homeOf(tree, channel);
  if (!home) return undefined;
  const at = home.channels.indexOf(channel);
  if (at === (way === "up" ? 0 : home.channels.length - 1)) return undefined;
  return channelMove(channel, home.id, home.channels[way === "up" ? at - 1 : at + 2]);
}
