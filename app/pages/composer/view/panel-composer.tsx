/**
 * What the Files panel and the repository view hold at their foot: the composer their boxes tick into, with its rows on their way. It is the
 * open thread's own composer when that thread is the list's bot's (`model/targets.ts`), else the list's own, whose message starts a new
 * thread of that bot, with a draft of its own for each bot. The Files panel mounts `PanelComposer` while it has a bot; the repository view only for a new thread's, since the column beside
 * it draws the thread's (`useViewFoot`). Their checkboxes read and tick through `useTicks`.
 */
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { rowTicked, ticksListed } from "../../../composer-rules.ts";
import type { TickedItem } from "../../../host-interface.ts";
import { joined } from "../../shared/store.ts";
import type { Place } from "../model/place.ts";
import { panelTarget } from "../model/targets.ts";
import type { Composers } from "./composers.ts";
import type { ComposerState } from "./controller.ts";
import { type Stores, useComposer, useWorld } from "./hooks.ts";
import { PendingRows } from "./pending.tsx";
import { PlaceComposer } from "./place.tsx";
import "./composer.css";

export interface PanelPick {
  composers: Composers;
  stores: Stores;
  channel: string;
  /** The bot the panel is about, whose files or repository it lists. */
  bot: string;
  /** The open thread of the channel; none with no thread open. */
  thread: string | undefined;
}

/** The place the ticks of the list go into. */
function usePanelPlace({ stores, channel, bot, thread }: PanelPick): Place {
  const { reading, devices } = useWorld(stores);
  const target = panelTarget(reading, devices, channel, bot, thread);
  return target === undefined ? { channel, panel: true, bot } : { channel, thread: target };
}

/**
 * Where the ticks of a view beside the right column go. `thread`: the open thread's composer, which the column draws. `new`: a new
 * thread's, which the view draws. `files`: the same bot's new thread, which the Files panel beside the view (`filesBot`, none with that
 * panel closed) draws already: a place has one field, and a tick of the view would take the place of the panel's. None with no bot.
 */
export function useViewFoot(
  { stores, channel, bot, thread }: Omit<PanelPick, "bot"> & { bot: string | undefined },
  filesBot: string | undefined,
): "thread" | "new" | "files" | undefined {
  const { reading, devices } = useWorld(stores);
  if (bot === undefined) return undefined;
  if (panelTarget(reading, devices, channel, bot, thread) !== undefined) return "thread";
  return filesBot === bot ? "files" : "new";
}

/** The ticks of the list: whether its row of an item is ticked in the draft its message goes from, and the tick or untick of one. */
export function useTicks(pick: PanelPick & { folder: string | undefined }) {
  const place = usePanelPlace(pick);
  const controller = pick.composers.of(place);
  useEffect(() => void controller.load(), [controller]);
  const { refs } = useComposer(controller);
  const { bot, folder } = pick;
  const source = { bot, ...(folder !== undefined && { folder }) };
  return {
    ticked: (item: TickedItem): boolean => rowTicked(place.panel === true, refs, source, item),
    tick: (item: TickedItem, on: boolean): void => controller.tick(source, item, on),
  };
}

/** Whether a composer has something to draw: a tick, what was typed or attached, a message on its way or one that failed. */
const holds = ({ text, files, refs, entries, local }: ComposerState): boolean =>
  text !== "" ||
  files.length > 0 ||
  (refs?.items.length ?? 0) > 0 ||
  entries.length > 0 ||
  local.length > 0;

/** What a new thread's draft holds for one list: `rows` of that list ticked, or something else to draw. None with an empty draft. */
export type Held = "rows" | "other" | undefined;

const heldFor = (state: ComposerState, source: { bot: string; folder?: string }): Held => {
  if (ticksListed(state.refs, source)) return "rows";
  return holds(state) ? "other" : undefined;
};

/** `heldFor` the new thread's composer of each channel and bot of `drafts`, against the list of its `folder`, its draft loaded. */
export function useHeldDrafts(
  composers: Composers,
  drafts: readonly (Pick<PanelPick, "channel" | "bot"> & { folder: string | undefined })[],
): readonly Held[] {
  const controllers = drafts.map(({ channel, bot }) => composers.of({ channel, panel: true, bot }));
  // The controller of a place is one object for the window: the places say which they are.
  const key = JSON.stringify(drafts.map(({ channel, bot }) => [channel, bot]));
  // biome-ignore lint/correctness/useExhaustiveDependencies: the controllers are those of `key`'s places
  useEffect(() => {
    for (const controller of controllers) void controller.load();
  }, [composers, key]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the controllers are those of `key`'s places
  const subscribe = useMemo(() => joined(...controllers), [composers, key]);
  // A string, so that the snapshot of unchanged drafts is equal to the one before.
  const held = useSyncExternalStore(subscribe, () =>
    JSON.stringify(
      drafts.map(({ bot, folder }, at) => {
        const source = { bot, ...(folder !== undefined && { folder }) };
        return heldFor((controllers[at] as (typeof controllers)[number]).get(), source) ?? null;
      }),
    ),
  );
  return (JSON.parse(held) as (Held | null)[]).map((one) => one ?? undefined);
}

/** The foot of a panel about `bot`: the rows on their way, and the composer of the place its ticks go into. */
export function PanelComposer({
  composerAway = false,
  ...pick
}: PanelPick & {
  /** The viewer's card draws the open thread's composer: a place has one field. */
  composerAway?: boolean;
}) {
  const { composers, stores, bot } = pick;
  const place = usePanelPlace(pick);
  const controller = composers.of(place);
  const { label, loaded } = useComposer(controller);
  const { devices } = useWorld(stores);
  // Addressed again whenever the label is gone or another bot's, or the list is about another bot: the panel never sends text to
  // the channel's people. A thread's composer takes no label, so this does nothing there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the label, the load and the devices change what `address` finds
  useEffect(() => controller.address(bot), [controller, bot, label, loaded, devices]);
  return (
    <div className="pd-panel-composer">
      {/* A message that failed is shown here or nowhere: a new thread's composer is drawn by no other view. */}
      <div className="pd-panel-pending scroll">
        <PendingRows controller={controller} stores={stores} thread />
      </div>
      {!(composerAway && place.thread !== undefined) && (
        <PlaceComposer composers={composers} stores={stores} place={place} />
      )}
    </div>
  );
}
