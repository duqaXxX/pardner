/**
 * The Files panel: the folder's header, the filter and the tree over the bot's
 * list, and the panel's composer at its foot, whose draft a row's box ticks into. What the panel keeps while it is not drawn is
 * `model.ts`'s. Names, paths and a bot's sentences are another device's text.
 */
import { type ReactNode, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import type { Composers } from "../../composer/view/composers.ts";
import type { Stores } from "../../composer/view/hooks.ts";
import { PanelComposer, useTicks } from "../../composer/view/panel-composer.tsx";
import { SearchFiles } from "../../shared/icons.tsx";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { usePanelBot } from "../column/bot.ts";
import type { PanelAt } from "../column/column.tsx";
import { PanelFacts } from "../column/facts.tsx";
import { PanelHead, RefreshButton } from "../column/head.tsx";
import { Sentence } from "../column/sentence.tsx";
import { headerName, NOTHING_READ } from "../column/words.ts";
import { type PanelPlace, panelStatus, stateAt } from "../exchange/exchange.ts";
import { absolutePath, type FilesRead, type TreeRow } from "./list.ts";
import { type FilesKept, type FilesModel, keptAt } from "./model.ts";
import { Tree } from "./tree.tsx";
import {
  changedWords,
  FILES_HINT,
  machineWords,
  NO_FILES,
  NO_MATCH,
  partialWords,
  UPDATE_THE_BOT,
} from "./words.ts";
import "./files.css";

/** The filter and the tree of the list held, whose boxes tick into the panel's draft. */
function Listed({
  at,
  place,
  read: { list, tree },
  kept,
  status,
  model,
  composers,
  stores,
}: {
  at: PanelAt;
  place: PanelPlace;
  read: FilesRead;
  kept: FilesKept;
  status: ReactNode;
  model: FilesModel;
  composers: Composers;
  stores: Stores;
}) {
  const { ticked, tick } = useTicks({
    composers,
    stores,
    channel: place.channel,
    bot: place.bot,
    target: kept.target,
    folder: list.folder,
  });
  const rows = useMemo(() => tree.rows(kept.expanded, kept.filter), [tree, kept]);
  const item = (row: TreeRow) => ({
    is: "path" as const,
    path: absolutePath(list.folder, row.path),
  });
  const partial = list.partial && <p className="pd-files-partial">{partialWords(tree.count)}</p>;
  return (
    <>
      <div className="pd-files-filter">
        <label className="pd-files-field">
          <SearchFiles size={12} />
          <input
            type="text"
            aria-label="Filter files"
            placeholder="Filter files"
            spellCheck={false}
            autoComplete="off"
            value={kept.filter}
            onChange={(event) => model.setFilter(event.target.value)}
          />
        </label>
        <p>{FILES_HINT}</p>
        {status !== undefined && <p>{status}</p>}
      </div>
      {rows.length === 0 ? (
        <>
          <p className="pd-files-note">{tree.count === 0 ? NO_FILES : NO_MATCH}</p>
          {partial}
        </>
      ) : (
        <Tree
          rows={rows}
          actions={{
            changed: changedWords(list.scope),
            ticked: (row) => ticked(item(row)),
            tick: (row, on) => tick(item(row), on),
            toggle: model.toggle,
            open: (row) => at.openFile({ from: "tree", place, path: item(row).path }),
          }}
        >
          {partial}
        </Tree>
      )}
    </>
  );
}

export function FilesPanel({
  at,
  model,
  reading,
  composers,
  stores,
}: {
  at: PanelAt;
  model: FilesModel;
  reading: ReadingStore;
  composers: Composers;
  stores: Stores;
}) {
  const { channel, thread } = at;
  const { bot, botName, bound } = usePanelBot(reading, channel, thread);
  const place: PanelPlace | undefined =
    bot === undefined ? undefined : { channel, ...(thread !== undefined && { thread }), bot };
  const snapshot = useSyncExternalStore(model.list.subscribe, model.list.snapshot);
  const kept = keptAt(useSyncExternalStore(model.subscribe, model.get), place);
  // Until the effect below has followed the place, what is held may be of another one.
  const state = stateAt(snapshot, place);
  const { value, readAt, served } = state;

  // The panel appears: it asks when nothing was read, and again after a failure that is not the bot's refusal.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the panel appears
  useLayoutEffect(() => model.follow(place, { retrying: true }), []);
  // The place changes, or the bot's profile says what it serves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `place` is its parts, which are listed
  useLayoutEffect(() => model.follow(place), [model, channel, thread, bot, served]);

  const name = headerName(value?.list.repository, value?.list.folder ?? bound);
  const branch = value?.list.branch;
  // Over the tree, or in its place. A bot's refusal is Markdown.
  const said = panelStatus(state, botName ?? "", UPDATE_THE_BOT);
  const status = said?.refused ? <Sentence words={said.words} /> : said?.words;
  return (
    <>
      <PanelHead
        selector={at.selector}
        onClose={at.onClose}
        actions={
          <RefreshButton disabled={place === undefined} onRefresh={() => model.list.refresh()} />
        }
      >
        <PanelFacts name={name} fact={machineWords(botName)} branch={branch} readAt={readAt} />
      </PanelHead>
      <div className="pd-panel-body pd-files">
        {place && value ? (
          <Listed
            at={at}
            place={place}
            read={value}
            kept={kept}
            status={status}
            model={model}
            composers={composers}
            stores={stores}
          />
        ) : (
          <p className="pd-files-note">{status ?? NOTHING_READ}</p>
        )}
      </div>
      {bot !== undefined && (
        <PanelComposer
          composers={composers}
          stores={stores}
          channel={channel}
          bot={bot}
          target={kept.target}
          folder={value?.list.folder}
          onTarget={model.pick}
        />
      )}
    </>
  );
}
