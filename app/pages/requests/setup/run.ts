/**
 * What the person does in a set-up window and the run of its button (plan P6, section 4): the folder and the values go as one `set`
 * control, which its bot takes whole or refuses whole (messages design 9). The main process holds the message of a first set-up:
 * `started` is where it takes it, `done` where it sends it, `failed` where it puts it back, and it puts it back itself when the
 * window closes halfway.
 */

import { shownInProse } from "../../../../src/notification/marks.ts";
import type { Device, HostApi, Sent } from "../../../host-interface.ts";
import type { ControlFields } from "../../../message-content.ts";
import { BOT_WORDS, botSaid, controlOutcome } from "../../panels/exchange/exchange.ts";
import { closeWindow } from "../../shared/host.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import type { Message } from "../../shared/reading/message.ts";
import {
  type SessionChoice,
  type Switches,
  withSwitches,
} from "../../shared/reading/session-settings.ts";
import { notSaved } from "../../shared/sentences.ts";
import { held } from "../../shared/store.ts";
import { notSentWords, SEND_FAILED } from "../cards/not-sent.ts";
import { chosen } from "./choice.ts";
import {
  NEW_SETUP,
  type SetupState,
  type SetupTarget,
  type SetupWorld,
  setupView,
  startOf,
} from "./model.ts";

/** How long the `set` waits before the window says the bot has not answered. There is no timeout. */
const PATIENCE = 15_000;

/** What a run reaches outside itself: the host's calls, the world it reads, and its patience in a test. */
export interface SetupDoor {
  readonly host: Pick<HostApi, "send" | "setupStep" | "closeWindow" | "acknowledgeUndelivered">;
  readonly world: {
    get(): SetupWorld;
    subscribe(listener: () => void): () => void;
  };
  readonly patience?: number;
  /** The device a refusal's line names; the Mac where none. */
  readonly device?: Device;
}

/** Why `answer` does not confirm `set`, or nothing when it does: the folder took effect on a usable one, the values are in the `defaults`. */
function refusalOf(set: ControlFields, answer: Message, name: string): string | undefined {
  const { body, bind, defaults } = answer;
  const said = botSaid(answer, name);
  if (answer.row === "not-run") return said;
  if (body.is === "unreadable") return BOT_WORDS.unreadable;
  const { do: _, folder, ...values } = set;
  const bound = folder === undefined || (bind?.applied === true && bind.state === "usable");
  if (bound && (defaults !== undefined || Object.keys(values).length === 0)) return undefined;
  return said === undefined ? `${name} did not accept it.` : shownInProse(said);
}

/** One window's set-up: its state, what the person does to it, the run of its button and its stop. */
export function botSetup(target: SetupTarget, door: SetupDoor) {
  const { channel, bot } = target;
  const { host, world } = door;
  const state = held<SetupState>(NEW_SETUP);
  let stopped = false;
  let wake: (() => void) | undefined;

  const { put } = state;
  const view = () => setupView(target, world.get(), state.get());
  const kept = () => state.get().start ?? startOf(target, world.get());
  const step = async (name: "started" | "done" | "failed") => {
    if (target.mode === "first") await host.setupStep({ step: name }).catch(() => {});
  };
  const fail = (line: string) => {
    put({ problem: line, progress: "editing" });
    void step("failed");
  };

  /** The outcome of the control queued as `name`, which the reading may already hold; nothing once the window closed. */
  const answered = (name: Hex) =>
    new Promise<ReturnType<typeof controlOutcome>>((resolve) => {
      const look = () => {
        const came = controlOutcome(world.get(), channel, name);
        if (!came && !stopped) return;
        off();
        wake = undefined;
        resolve(stopped ? undefined : came);
      };
      const off = world.subscribe(look);
      wake = look;
      look();
    });

  async function run(set: ControlFields): Promise<void> {
    let sent: Sent;
    try {
      sent = await host.send({ message: { is: "control", channel, bot, ...set, files: [] } });
    } catch {
      if (!stopped) fail(SEND_FAILED);
      return;
    }
    if (stopped) return;
    if (sent.is !== "queued") return fail(notSentWords(sent, door.device));
    put({ progress: "waiting" });
    const clock = setTimeout(() => put({ progress: "silent" }), door.patience ?? PATIENCE);
    const came = await answered(sent.name);
    clearTimeout(clock);
    if (!came) return;
    if (!("body" in came)) {
      // The window says it: no row above the composer says it again.
      void host.acknowledgeUndelivered({ channel, names: [sent.name] }).catch(() => {});
      return fail(notSaved(came.code, door.device));
    }
    const refusal = refusalOf(set, came, view().name);
    if (refusal !== undefined) return fail(refusal);
    // The form stays off: the window closes, and the step is said before the main process says `closed`.
    await step("done");
    // A screen left while the step was out is closed already: a late close would end the one after it (the phone).
    if (!stopped) closeWindow(host);
  }

  return {
    snapshot: state.get,
    subscribe: state.subscribe,
    /** The field's text; typing takes back what the last try answered. */
    type(text: string) {
      if (text === view().folder) put({ problem: undefined });
      else put({ typed: text, filter: text, start: kept(), problem: undefined });
    },
    /** A click on a listed folder. */
    pick(path: string) {
      if (state.get().progress !== "editing") return;
      put({ typed: path, picked: path, start: kept(), problem: undefined });
    },
    choose(change: Partial<SessionChoice>) {
      const { editing, pickersOff, choice } = view();
      if (!editing || pickersOff !== undefined) return;
      const models = world.get().reading.profiles.get(bot)?.models ?? [];
      put({ draft: chosen(models, choice, change) });
    },
    /** A pick of Mode or of Bypass: the other switch stays as it is. */
    flip(change: Partial<Switches>) {
      const { editing, pickersOff, choice, switches } = view();
      if (!editing || pickersOff !== undefined) return;
      put({ draft: withSwitches(choice, { ...switches, ...change }) });
    },
    /** The button: the run, or nothing while the button is off. */
    submit(): Promise<void> | undefined {
      const { canSubmit, sends } = view();
      if (stopped || !canSubmit) return undefined;
      const start = kept() ?? { folder: "", unbound: false };
      put({ progress: "waiting", problem: undefined, start });
      void step("started");
      return run(sends);
    },
    /** The window closes: nothing more is sent, and what was sent stays in force. */
    stop() {
      stopped = true;
      wake?.();
    },
  };
}
