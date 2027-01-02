/**
 * What a thread's composer sends to the session's bot as controls (messages design 9): `stop` of the activity row and of a board
 * row, and the session settings as a `set`. No device draws a control, so it leaves no row but one that did not go. The send is
 * the page's `channels:send` with no draft: there is nothing for the store to hold.
 */
import type { Outgoing } from "../../../composer-rules.ts";
import type { ControlFields } from "../../../message-content.ts";
import { refOfKey } from "../../shared/reading/ids.ts";
import type { Message } from "../../shared/reading/message.ts";
import {
  SessionWord,
  type Switches,
  type ThreadSettings,
  threadSwitches,
} from "../../shared/reading/session-settings.ts";
import { availabilityOf, sessionBot, type Where } from "./availability.ts";

type Control = Extract<Outgoing, { is: "control" }>;

/** A control as the owner would type it, which the row of one that did not go shows; nothing for one no word stands for. */
export function commandLine(fields: Record<string, unknown>): string {
  if (fields.do === "stop") return "/stop";
  if (fields.do !== "set") return "";
  const { folder, model, effort, plan, bypass } = fields;
  const words: string[] = [];
  if (folder === null) words.push("/unbind");
  if (typeof folder === "string") words.push(`/bind ${folder}`);
  if (typeof model === "string") words.push(SessionWord.model(model));
  if (typeof effort === "string") words.push(SessionWord.effort(effort));
  if (typeof plan === "boolean") words.push(SessionWord.plan(plan));
  if (typeof bypass === "boolean") words.push(SessionWord.bypass(bypass));
  return words.join(", ");
}

/** What the thread's bot last said the session runs with (its lines and turn-end messages); none until it did. */
export function threadSettings({ place, reading }: Where): ThreadSettings | undefined {
  return place.thread === undefined
    ? undefined
    : reading.channels.get(place.channel)?.threads.get(place.thread)?.settings;
}

/** Whether a word can go: a thread of a session whose bot is one of the person's active devices, the composer ready. */
export const canCommand = (world: Where): boolean =>
  world.place.thread !== undefined &&
  availabilityOf(world).is === "ready" &&
  sessionBot(world) !== undefined;

/** The control of `fields` to the session's bot, in the thread; none where the composer cannot command. */
export function threadControl(world: Where, fields: ControlFields): Control | undefined {
  const bot = sessionBot(world);
  const { place } = world;
  const thread = place.thread === undefined ? undefined : refOfKey(place.thread);
  if (!bot || !thread || !canCommand(world)) return undefined;
  return {
    is: "control",
    channel: place.channel,
    bot: bot.id,
    thread: { ...thread },
    ...fields,
    files: [],
  };
}

/**
 * What a press of `Stop` sends, the one function the activity row and a board row call: a `stop` once for a press (a held key,
 * `event.repeat`, sends nothing), and nothing where the composer cannot command. It is not behind the one-send `Gate` of normal
 * sends: it has no gate, and Stop must go at once while a long prompt's send is awaiting its answer.
 */
export function stop(world: Where, key: { repeat?: boolean } = {}): Control | undefined {
  return key.repeat ? undefined : threadControl(world, { do: "stop" });
}

/** A value of a setting: one token, as the bot's word takes it. */
const isOneToken = (value: string) => /^\S+$/.test(value);

/** The model's `set`, when the thread's settings are on, the bot has reported them and the model is another. */
export function chooseModel(world: Where, value: string): Control | undefined {
  const shown = threadSettings(world)?.choice;
  if (!shown || !isOneToken(value) || value === shown.model || valuesAreOff(world))
    return undefined;
  return threadControl(world, { do: "set", model: value });
}

/** The effort's `set`, as `chooseModel` gives the model's. */
export function chooseEffort(world: Where, value: string): Control | undefined {
  const shown = threadSettings(world)?.choice;
  if (!shown || !isOneToken(value) || value === shown.effort || valuesAreOff(world))
    return undefined;
  return threadControl(world, { do: "set", effort: value });
}

/** Whether a press moves the switch from the position the bot reported: a press that narrows what the session may do always does. */
function moves(world: Where, which: keyof Switches, on: boolean): boolean {
  const reported = threadSettings(world);
  const narrows = which === "plan" ? on : !on;
  return narrows || !reported || threadSwitches(reported)[which] !== on;
}

/**
 * The `set` of a press on Mode or on Bypass, which moves that switch alone: none for the position the bot reported. A press of
 * Plan or of Bypass Off, the two that narrow what the session may do, always has its `set`: the opposite press before it may not
 * have been reported yet. A thread that has reported nothing gets the `set` of the press, whatever it runs.
 */
export function chooseSwitch(
  world: Where,
  which: keyof Switches,
  on: boolean,
): Control | undefined {
  return moves(world, which, on) ? threadControl(world, { do: "set", [which]: on }) : undefined;
}

/**
 * What a press on Mode or on Bypass sends. Before a report, Default also turns bypass off: the thread may plan with bypass after
 * it, and leaving plan alone would put bypass in force.
 */
export function pressSwitch(world: Where, which: keyof Switches, on: boolean): Control | undefined {
  return which === "plan" && !on && !threadSettings(world)
    ? threadControl(world, { do: "set", plan: false, bypass: false })
    : chooseSwitch(world, which, on);
}

const valuesAreOff = (world: Where) => threadSettings(world) === undefined;

/**
 * Whether a thread's `set` took, by what its answer says is in force (messages design 9, "what is now in force, or why not"): a
 * refusal tells no settings, and a switch that did not take leaves the old position in them.
 */
export function tookSet(set: ControlFields, answer: Message): boolean {
  const settings = answer.body.is === "control-answer" ? answer.settings : undefined;
  if (!settings) return false;
  return (["plan", "bypass"] as const).every((which) => {
    const on = set[which];
    return on === undefined || SessionWord.confirms(SessionWord[which](on), settings);
  });
}
