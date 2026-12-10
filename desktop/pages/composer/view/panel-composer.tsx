/**
 * What the Files and GitHub panels hold at their foot (`PanelComposer` of the Swift app): the rows of what the panel sent, `Send to` with a
 * new thread or one of the bot's sessions, and the composer of that place's own panel draft, whose chips are the ticked items. A panel
 * mounts `PanelComposer` while it has a bot; its list's checkboxes read and tick through `useTicks`. The picked thread is the panel's
 * to keep, so that it outlives a hidden panel.
 */
import { useEffect } from "react";
import { sameItem } from "../../../composer-rules.ts";
import type { TickedItem } from "../../../host-interface.ts";
import type { Place } from "../model/place.ts";
import { chosenTarget, panelTargets, type Target } from "../model/targets.ts";
import type { Composers } from "./composers.ts";
import { type Stores, useComposer, useWorld } from "./hooks.ts";
import { ChevronDown } from "./icons.tsx";
import { PendingRows } from "./pending.tsx";
import { PlaceComposer } from "./place.tsx";
import "./composer.css";

const NEW_THREAD = "New thread";

export interface PanelPick {
  composers: Composers;
  stores: Stores;
  channel: string;
  /** The bot the panel is about, whose files or repository it lists. */
  bot: string;
  /** The thread picked in `Send to`; none for a new thread. A pick the picker no longer offers is read as none. */
  target: string | undefined;
}

/** The place the panel's message goes from, and the picks it is one of. */
function usePanelPlace({ stores, channel, bot, target }: PanelPick): {
  place: Place;
  thread: string | undefined;
  targets: readonly Target[];
} {
  const { reading, devices } = useWorld(stores);
  const targets = panelTargets(reading, devices, channel, bot);
  const thread = chosenTarget(target, targets);
  return {
    place: { channel, ...(thread !== undefined && { thread }), panel: true },
    thread,
    targets,
  };
}

/** The ticks of the panel's list: whether an item is in the draft its message goes from, and the tick or untick of one. */
export function useTicks(pick: PanelPick & { folder: string | undefined }) {
  const { place } = usePanelPlace(pick);
  const controller = pick.composers.of(place);
  useEffect(() => void controller.load(), [controller]);
  const { refs } = useComposer(controller);
  const { bot, folder } = pick;
  return {
    ticked: (item: TickedItem): boolean => refs?.items.some((one) => sameItem(one, item)) ?? false,
    tick: (item: TickedItem, on: boolean): void =>
      controller.tick({ bot, ...(folder !== undefined && { folder }) }, item, on),
  };
}

/** The foot of a panel about `bot`: the rows of what it sent, `Send to`, and the composer of the picked place's panel draft. */
export function PanelComposer({
  folder,
  onTarget,
  ...pick
}: PanelPick & {
  /** The folder of the panel's list, or its repository; none until the list is read. */
  folder: string | undefined;
  onTarget(thread: string | undefined): void;
}) {
  const { composers, stores, bot } = pick;
  const { place, thread, targets } = usePanelPlace(pick);
  const controller = composers.of(place);
  const { label, loaded, refs } = useComposer(controller);
  const { devices } = useWorld(stores);
  // Addressed again whenever the label is gone or another bot's, or the panel is about another bot or folder (`PanelComposer.swift`):
  // the panel never sends text to the channel's people, and its ticks stay with the bot and folder they came from.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the label, the load, the items' source and the devices change what `address` finds
  useEffect(
    () => controller.address(bot, folder),
    [controller, bot, folder, label, loaded, refs?.source, devices],
  );
  const choose = (next: string | undefined) => {
    // The ticked items, and the text and files into an empty draft, go with the owner to the draft chosen.
    composers.hand(place, { channel: place.channel, ...(next && { thread: next }), panel: true });
    onTarget(next);
  };
  return (
    <div className="pd-panel-composer">
      {/* A message that failed is shown here or nowhere: the channel's and the thread's composers draw none of the panel's. */}
      <div className="pd-panel-pending scroll">
        <PendingRows controller={controller} stores={stores} thread />
      </div>
      <div className="pd-send-to">
        <span>Send to</span>
        <span className="pd-send-to-pick">
          <bdi aria-hidden="true">
            {targets.find((target) => target.key === thread)?.title ?? NEW_THREAD}
          </bdi>
          <ChevronDown />
          <select
            aria-label="Send to"
            value={thread ?? ""}
            onChange={(event) => choose(event.target.value || undefined)}
          >
            <option value="">{NEW_THREAD}</option>
            {targets.map((target) => (
              <option key={target.key} value={target.key}>
                {target.title}
              </option>
            ))}
          </select>
        </span>
      </div>
      <PlaceComposer composers={composers} stores={stores} place={place} />
    </div>
  );
}
