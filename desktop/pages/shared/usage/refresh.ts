/** The seam of the usage boxes' refresh button: what the boxes draw and ask, which their owner answers (`pages/usage/model.ts`). */
import type { Hex } from "../reading/ids.ts";
import type { SessionUsage } from "../reading/session-text.ts";

/** What a box's refresh button shows: whether it turns, whether a click asks anything, and its tooltip. */
export interface RefreshIcon {
  readonly spinning: boolean;
  readonly able: boolean;
  readonly title: string;
}

/** What asks the bots of a box for their usage, held by the owner of the boxes. */
export interface UsageRefresh {
  /** Told when an icon or an answered usage may have changed; `snapshot` is another object by then. */
  subscribe(listener: () => void): () => void;
  snapshot(): object;
  icon(bots: readonly Hex[]): RefreshIcon;
  /** Asks each bot of the box that can be asked; nothing while the box's icon spins. */
  ask(bots: readonly Hex[]): void;
  /** `told` with a bot's answered usage in place of an older one, or of none. */
  usages(told: ReadonlyMap<Hex, SessionUsage>): ReadonlyMap<Hex, SessionUsage>;
}
