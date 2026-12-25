/**
 * The channel's header: `#name` and, after it, the folder's path below the bot's root with what new threads start with
 * (`channelFacts`), on one line, with `← Results` before the name while the search's list waits; then the filter button of the threads' statuses, the buttons of the right column's panels and the `…` menu of the channel's acts, popped through the host. A
 * panel has its button while the column offers it. A narrow column cuts the facts before the name.
 */
import { useSyncExternalStore } from "react";
import type { HostApi } from "../../host-interface.ts";
import type { Offered, Panel, Side } from "../panels/column/side.ts";
import { type ChannelFacts, channelFacts } from "../settings/channel-model.ts";
import { Button } from "../shared/components/button.tsx";
import { Ellipsis, FilesPanel, GithubPanel } from "../shared/icons.tsx";
import type { Hex } from "../shared/reading/ids.ts";
import { bareChannelName } from "../shared/reading/naming.ts";
import type { SidebarSource } from "../shared/reading/sidebar-types.ts";
import type { ReadingStore } from "../shared/reading/store.ts";
import { FactsLine } from "../shared/usage/fact-values.tsx";
import { RESULTS_BACK } from "../shell/search/words.ts";
import { headerMenu } from "../sidebar/model/menus.ts";
import { type Filter, StatusFilter } from "./status-filter.tsx";
import "./header.css";

const PANELS = [
  { panel: "files", label: "Files on the bot machine", Glyph: FilesPanel },
  { panel: "github", label: "GitHub pull requests, issues and commits", Glyph: GithubPanel },
] as const;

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
  filter: Filter;
}) {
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
      <h1 className="pd-one-line">
        #<bdi>{name}</bdi>
      </h1>
      <span className="pd-channel-facts pd-one-line" title={title}>
        <FactsLine text={text} lead={lead} values={values} />
      </span>
      <StatusFilter channel={channel} reading={reading} filter={filter} />
      {PANELS.filter(({ panel }) => offered[panel]).map(({ panel, label, Glyph }) => (
        <Button
          key={panel}
          kind="icon"
          aria-label={label}
          title={label}
          aria-pressed={shown === panel}
          onClick={() => onPanel(panel)}
        >
          <Glyph size={16} stroke={1.5} />
        </Button>
      ))}
      <Button
        kind="icon"
        aria-label="Channel actions"
        aria-haspopup="menu"
        onClick={() => void actions()}
      >
        <Ellipsis size={16} />
      </Button>
    </div>
  );
}
