/**
 * What the person does in a set-up window and the run of its button (plan P6, section 4): each
 * word goes as a control prompt after the bot answered the one before, a refusal stops there and what was taken stays; Plan with bypass that
 * the bot did not take as both ends with plan on and the run failed. The main process holds the
 * message of a first set-up: `started` is where it takes it, `done` where it sends it, `failed` where it puts it back,
 * and it puts it back itself when the window closes halfway.
 */

import { shownInProse } from "../../../../src/notification/marks.ts";
import type { Device, HostApi, Sent } from "../../../host-interface.ts";
import { closeWindow } from "../../shared/host.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import type { Message } from "../../shared/reading/message.ts";
import {
  defaultSwitches,
  type SessionChoice,
  SessionWord,
  type Switches,
  withSwitches,
} from "../../shared/reading/session-settings.ts";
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

/** How long a word waits before the window says the bot has not answered. There is no timeout. */
const PATIENCE = 15_000;

/** What a run reaches outside itself: the host's calls, the world it reads, and its patience in a test. */
export interface SetupDoor {
  readonly host: Pick<HostApi, "send" | "setupStep" | "closeWindow">;
  readonly world: {
    get(): SetupWorld;
    subscribe(listener: () => void): () => void;
  };
  readonly patience?: number;
  /** The device a refusal's line names; the Mac where none. */
  readonly device?: Device;
}

/** Why `answer` does not confirm `word`, or nothing when it does: a bind took effect on a usable folder, a value is in the `defaults`. */
function refusalOf(word: string, answer: Message, name: string): string | undefined {
  const { body, bind } = answer;
  const theirs =
    body.is === "text" && body.markdown !== ""
      ? shownInProse(body.markdown)
      : `${name} did not accept it.`;
  if (!word.startsWith("/bind ")) return answer.defaults ? undefined : theirs;
  if (!bind) return theirs;
  if (bind.applied === undefined) return `${name} is too old to be set up from the app. Update it.`;
  return bind.applied && bind.state === "usable" ? undefined : theirs;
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

  /** The bot's answer to the word queued as `name`, which the reading may already hold; nothing once the window closed. */
  const answered = (name: Hex) =>
    new Promise<Message | undefined>((resolve) => {
      const look = () => {
        const answer = world.get().reading.channels.get(channel)?.answers.get(name);
        if (!answer && !stopped) return;
        off();
        wake = undefined;
        resolve(stopped ? undefined : answer);
      };
      const off = world.subscribe(look);
      wake = look;
      look();
    });

  /** Sends `word` and waits for its answer; nothing when the call queued nothing, which the window says, or it closed. */
  async function ask(word: string): Promise<Message | undefined> {
    let sent: Sent;
    try {
      sent = await host.send({
        message: { is: "prompt", channel, bot, text: word, files: [], control: true },
      });
    } catch {
      if (!stopped) fail(SEND_FAILED);
      return undefined;
    }
    if (stopped) return undefined;
    if (sent.is !== "queued") {
      fail(notSentWords(sent, door.device));
      return undefined;
    }
    put({ progress: "waiting" });
    const clock = setTimeout(() => put({ progress: "silent" }), door.patience ?? PATIENCE);
    const answer = await answered(sent.name);
    clearTimeout(clock);
    return answer;
  }

  async function run(words: readonly string[], { plan, bypass }: Switches): Promise<void> {
    let last: Message | undefined;
    for (const word of words) {
      const answer = await ask(word);
      if (!answer) return;
      const refusal = refusalOf(word, answer, view().name);
      if (refusal !== undefined) return fail(refusal);
      last = answer;
    }
    // The words of the two switches go last. A bot from before them takes `/bypass on` as leaving plan: plan goes back on.
    const got = last?.defaults && defaultSwitches(last.defaults);
    if (
      plan &&
      bypass &&
      /^\/(plan|bypass) /.test(words.at(-1) ?? "") &&
      !(got?.plan && got.bypass)
    ) {
      if (!(await ask(SessionWord.plan(true)))) return;
      return fail(`Update ${view().name} to combine Plan and Bypass permissions`);
    }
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
      const { canSubmit, sends, switches } = view();
      if (stopped || !canSubmit) return undefined;
      const start = kept() ?? { folder: "", unbound: false };
      put({ progress: "waiting", problem: undefined, start });
      void step("started");
      return run(sends, switches);
    },
    /** The window closes: nothing more is sent, and what was sent stays in force. */
    stop() {
      stopped = true;
      wake?.();
    },
  };
}
