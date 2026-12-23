/**
 * What the person does in the message window and the run of its Send (new thread window design, section 4). The values are the
 * channel's defaults as the window first read them; a pick changes the window's copy, never the channel's. Send asks the main process
 * to send the held message with them: main closes the window when it went.
 */
import type { HostApi } from "../../../host-interface.ts";
import { FAILED } from "../../form/sentences.ts";
import {
  type SessionChoice,
  type Switches,
  settleChoice,
  withSwitches,
} from "../../shared/reading/session-settings.ts";
import type { SetupDoor } from "../setup/run.ts";
import {
  defaultsOf,
  NEW_START,
  NO_MESSAGE,
  NOW_COMMAND,
  noMention,
  type StartState,
  type StartTarget,
  startView,
} from "./model.ts";

/** What a run reaches outside itself: the host's one call and the world it reads. */
export interface StartDoor {
  readonly host: Pick<HostApi, "sendStart">;
  readonly world: SetupDoor["world"];
}

/** The line of an answer that sent nothing. */
const refused = (is: "no-mention" | "now-command" | "no-message", name: string) =>
  is === "no-mention" ? noMention(name) : is === "now-command" ? NOW_COMMAND : NO_MESSAGE;

/** One window's start: its state, what the person does to it and the run of its Send. */
export function startRun(target: StartTarget, door: StartDoor) {
  const { host, world } = door;
  const listeners = new Set<() => void>();
  let state: StartState = NEW_START;
  let stopped = false;

  const put = (change: Partial<StartState>) => {
    state = { ...state, ...change };
    for (const listener of [...listeners]) listener();
  };
  const view = () => startView(target, world.get(), state);
  // The reading may still be arriving when the window opens: the defaults are kept the first time they are read, and what changes them
  // after that is not this thread's, so the run stops listening to the world once it has them.
  let unlatch = () => {};
  const latch = () => {
    if (state.initial !== undefined) return;
    const known = defaultsOf(world.get().reading, target);
    if (known === undefined) return;
    put({ initial: known });
    unlatch();
  };
  unlatch = world.subscribe(latch);
  latch();

  return {
    snapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    choose(change: Partial<SessionChoice>) {
      const { pickersOff, choice, sending } = view();
      if (sending || pickersOff !== undefined) return;
      // An advisor turned off is no key: the choice is sent as the channel's defaults are written.
      const { advisor, ...rest } = { ...choice, ...change };
      const next = advisor === undefined ? rest : { ...rest, advisor };
      const models = world.get().reading.profiles.get(target.bot)?.models ?? [];
      put({ draft: change.model === undefined ? next : settleChoice(models, next) });
    },
    /** A pick of Mode or of Bypass: the other switch stays as it is. */
    flip(change: Partial<Switches>) {
      const { pickersOff, choice, switches, sending } = view();
      if (sending || pickersOff !== undefined) return;
      put({ draft: withSwitches(choice, { ...switches, ...change }) });
    },
    /** Send: all five values, or none while the pickers are off; nothing while Send is off or a send is on its way. */
    async send(): Promise<void> {
      const { canSend, sends, name } = view();
      if (stopped || !canSend) return;
      put({ progress: "sending", problem: undefined });
      try {
        const answer = await host.sendStart(sends === undefined ? {} : { choice: sends });
        // `sent`: the main process closes the window, as it closes it for a send.
        if (answer.is === "sent") return;
        put({ progress: "editing", problem: refused(answer.is, name) });
      } catch {
        put({ progress: "editing", problem: FAILED });
      }
    },
    /** The window's content is gone: nothing more is sent and nothing listened to. */
    stop() {
      stopped = true;
      unlatch();
    },
  };
}
