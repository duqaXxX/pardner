/**
 * What the menu bar panel and its icon say: the panel's rows, the words it holds
 * outside the paired screen and the icon's face and count. Pure over the reading model and what the link says.
 */
import type { ArgOf, Events } from "../../../host-interface.ts";
import { type Board, buildBoard } from "../../requests/board/board.ts";
import { workOf } from "../../requests/board/rows.ts";
import type { BotsPresence } from "../../shared/presence.ts";
import { listedChannels } from "../../shared/reading/derived.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import { isOff } from "../../sidebar/model/light.ts";

export type PanelBoard = Pick<Board, "waiting" | "running" | "summary">;

/**
 * The sessions board's waiting and running groups with the header's words, built with no history and no read marks: the state groups and
 * their dot are not shown.
 */
export function panelBoard(reading: ReadingState, presence?: BotsPresence): PanelBoard {
  const history = { done: new Set(listedChannels(reading)), floors: new Map<string, number>() };
  return buildBoard({ reading, history, presence });
}

/** What the panel says in place of the rows, none on the paired screen. */
export function panelStatus(gate: Events["link:gate"] | undefined): string | undefined {
  if (gate === "paired") return undefined;
  return gate === "not-ready"
    ? "Pardner is not ready on this Mac. Open Pardner to see why."
    : "Pardner is starting.";
}

/**
 * The icon's state: waiting, then working, then running, then idle, with a Mac off the paired screen or a link that is not connected over all
 * of them (`reconnecting` keeps the state of the reading the app holds). `working` is a running group with a row that reads `Running`, and
 * `running` one of queued prompts and sessions of an offline bot alone. The count is the rows the panel lists as waiting (P10 design 8,
 * decision 1).
 */
export function panelIcon(
  board: PanelBoard,
  gate: Events["link:gate"] | undefined,
  light: Events["link:light"] | undefined,
): Pick<ArgOf<"panel:state">, "face" | "waiting"> {
  const offline = gate !== "paired" || (light !== undefined && isOff(light));
  if (offline) return { face: "offline", waiting: 0 };
  const waiting = board.waiting.length;
  if (waiting > 0) return { face: "waiting", waiting };
  if (board.running.some((row) => workOf(row.chip) === "running"))
    return { face: "working", waiting: 0 };
  return { face: board.running.length > 0 ? "running" : "idle", waiting: 0 };
}
