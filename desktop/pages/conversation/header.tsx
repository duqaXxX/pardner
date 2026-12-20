/**
 * The channel's header: `#name` and, after it, the folder's path below the bot's root with what new threads start with
 * (`channelFacts`), on one line, with `← Results` before the name while the search's list waits; then the filter button of the threads' statuses, the buttons of the right column's panels and the `…` menu of the channel's acts, popped through the host. A
 * panel has its button while the column offers it. A narrow column cuts the facts before the name.
 */
import { useSyncExternalStore } from "react";
import type { WorkState } from "../../../src/protocol/fields.ts";
import type { HostApi, OutboxItem } from "../../host-interface.ts";
import type { Offered, Panel, Side } from "../panels/column/side.ts";
import { type ChannelFacts, channelFacts } from "../settings/channel-model.ts";
import { Button } from "../shared/components/button.tsx";
import { WORK_STATES } from "../shared/reading/field-content.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { bareChannelName } from "../shared/reading/naming.ts";
import type { SidebarSource } from "../shared/reading/sidebar-types.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { STATE_WORDS } from "../shared/state/state.ts";
import { FactValues } from "../shared/usage/fact-values.tsx";
import { ChipMenu } from "../shell/results/chip-menu.tsx";
import { RESULTS_BACK } from "../shell/search/words.ts";
import { headerMenu } from "../sidebar/model/menus.ts";
import { filterWords, hiddenByState, isUnchanged } from "./state-filter.ts";
import "./header.css";

const PANELS: readonly { panel: Panel; label: string; glyph: string }[] = [
  {
    panel: "files",
    label: "Files on the bot machine",
    glyph: "M1.8 12.6V3.8h4.4l1.5 1.7h6.5v7.1Z",
  },
  {
    panel: "github",
    label: "GitHub pull requests, issues and commits",
    glyph:
      "M4 5.4v5.2M12 10.6V6a2 2 0 0 0-2-2H8.6M10 2 8 4l2 2M2.5 3.9a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M2.5 12.1a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M10.5 12.1a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0",
  },
];

export function ChannelHeader({
  channel,
  source,
  reading,
  host,
  ready,
  faulted,
  onDelete,
  offered,
  shown,
  onPanel,
  onBack,
  filter,
}: {
  channel: Hex;
  source: SidebarSource;
  reading: ReadingStore;
  host: Pick<HostApi, "popMenu" | "openWindow">;
  /** The device list is read. */
  ready: boolean;
  faulted: boolean;
  /** `Delete Channel…`: the owner asks before anything is deleted. */
  onDelete(channel: Hex): void;
  offered: Offered;
  /** What the right column draws: a screen reader says its button is pressed, which looks no other. */
  shown: Side | undefined;
  onPanel(panel: Panel): void;
  /** `← Results`: the search's list waits behind it; without it the button is not drawn. */
  onBack?: (() => void) | undefined;
  /** The states the conversation shows, and the threads with a reply not read, for the dot of one it hides. */
  filter: {
    shown: readonly WorkState[];
    unread: ReadonlySet<string>;
    outbox: readonly OutboxItem[] | undefined;
    onToggle(state: WorkState): void;
  };
}) {
  const hidesUnread = useSyncExternalStore(reading.subscribe, () => {
    const held = reading.snapshot().reading.channels.get(channel);
    return (
      held !== undefined &&
      [...filter.unread].some((key) =>
        hiddenByState(held.threads.get(key), held, filter.shown, filter.outbox),
      )
    );
  });
  const name = useSyncExternalStore(source.subscribe, () => bareChannelName(channel, source.get()));
  // One string, not the object: a snapshot that is a new object each time never settles. JSON keeps any character of the facts whole.
  const facts = useSyncExternalStore(reading.subscribe, () => {
    const found = channelFacts(reading.snapshot().reading, channel);
    return found ? JSON.stringify(found) : "";
  });
  const { text, title, lead, values } =
    facts === ""
      ? { text: "", title: "", lead: "", values: [] }
      : (JSON.parse(facts) as ChannelFacts);
  const actions = async () => {
    const choice = await host.popMenu({ items: headerMenu({ ready, faulted }) });
    if (choice === "delete") onDelete(channel);
    if (choice === "settings")
      void host.openWindow({ content: { kind: "form", form: { is: "settings", channel } } });
    if (choice !== "rename") return;
    // The name as it is when the choice is made, not when the menu opened.
    const current = source.get().names.channels.get(channel);
    void host.openWindow({
      content: {
        kind: "form",
        form: {
          is: "rename",
          what: "channel",
          target: channel,
          ...(current !== undefined && { current }),
        },
      },
    });
  };
  return (
    <div className="pd-channel-header">
      {onBack && (
        <button type="button" className="pd-results-back" onClick={onBack}>
          {RESULTS_BACK}
        </button>
      )}
      <h1>
        #<bdi>{name}</bdi>
      </h1>
      <span className="pd-channel-facts" title={title}>
        {values.length === 0 ? (
          text
        ) : (
          <>
            {lead} <FactValues values={values} />
          </>
        )}
      </span>
      <ChipMenu
        chip="state"
        text={filterWords(filter.shown)}
        heading="Status"
        marked={!isUnchanged(filter.shown)}
        icon={
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path
              d="M2 4h12M4.5 8h7M6.5 12h3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        }
        ticks
        dot={hidesUnread ? "Unread reply in a hidden thread" : undefined}
        choices={WORK_STATES.map((state) => ({
          key: state,
          label: STATE_WORDS[state],
          checked: filter.shown.includes(state),
          onSelect: () => filter.onToggle(state),
        }))}
      />
      {PANELS.filter(({ panel }) => offered[panel]).map(({ panel, label, glyph }) => (
        <Button
          key={panel}
          kind="icon"
          aria-label={label}
          title={label}
          aria-pressed={shown === panel}
          onClick={() => onPanel(panel)}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path
              d={glyph}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </Button>
      ))}
      <Button
        kind="icon"
        aria-label="Channel actions"
        aria-haspopup="menu"
        onClick={() => void actions()}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <circle cx="3" cy="8" r="1.4" />
          <circle cx="8" cy="8" r="1.4" />
          <circle cx="13" cy="8" r="1.4" />
        </svg>
      </Button>
    </div>
  );
}
