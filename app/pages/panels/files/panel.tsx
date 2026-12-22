/**
 * The Files panel: the folder's header, the filter and the tree over the bot's
 * list, and the panel's composer at its foot, whose draft a row's box ticks into. What the panel keeps while it is not drawn is
 * `model.ts`'s. Names, paths and a bot's sentences are another device's text.
 */
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useSyncExternalStore,
} from "react";
import type { Composers } from "../../composer/view/composers.ts";
import type { Stores } from "../../composer/view/hooks.ts";
import { ChevronDown } from "../../composer/view/icons.tsx";
import { PanelComposer, useTicks } from "../../composer/view/panel-composer.tsx";
import { Button } from "../../shared/components/button.tsx";
import { shown, shownInProse } from "../../shared/markdown/marks.ts";
import { senderName } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { Cut } from "../../shared/rows/call.tsx";
import type { PanelAt } from "../column/column.tsx";
import { PanelHead } from "../column/head.tsx";
import { Sentence } from "../column/sentence.tsx";
import { panelBot } from "../column/side.ts";
import {
  isWaiting,
  type PanelPlace,
  type PanelState,
  samePlace,
  waitingWords,
} from "../exchange/exchange.ts";
import { absolutePath, type FilesRead, type TreeRow } from "./list.ts";
import { type FilesKept, type FilesModel, keptAt } from "./model.ts";
import { Tree } from "./tree.tsx";
import {
  changedWords,
  FILES_HINT,
  headerName,
  machineWords,
  NO_FILES,
  NO_MATCH,
  NOTHING_READ,
  partialWords,
  UPDATE_THE_BOT,
  updatedWords,
} from "./words.ts";
import "./files.css";

/** A plain value of the reading, so that a reply that streams draws none of the panel again. */
export const useHeard = <T,>(reading: ReadingStore, read: (state: ReadingState) => T): T =>
  useSyncExternalStore(reading.subscribe, () => read(reading.snapshot().reading));

/** The state before anything is asked, which another place's state reads as. */
const UNREAD: PanelState<FilesRead> = { step: "idle", refused: false };

/** `Updated …`, drawn again each minute while there is a list. */
function Age({ readAt }: { readAt: number }) {
  const [, tick] = useReducer((beat: number) => beat + 1, 0);
  useEffect(() => {
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, []);
  return <span className="pd-files-age">{updatedWords(readAt, Date.now())}</span>;
}

/**
 * The lines under the head's row, which the GitHub panel shows too: the folder or repository, a second
 * fact where there is one with the branch, and how old the list is.
 */
export function PanelFacts({
  name,
  onName,
  fact,
  branch,
  wrapName = (plain) => plain,
  beside,
  readAt,
}: {
  name: string | undefined;
  /** With it the name is a button that opens the menu of what it can be, under the point given. */
  onName?: ((at: { x: number; y: number }) => void) | undefined;
  fact: string | undefined;
  branch: string | undefined;
  /** Draws the name that opens no menu, given as it would stand. */
  wrapName?: ((name: ReactNode) => ReactNode) | undefined;
  /** Stands right after the name that opens a menu, on its line. */
  beside?: ReactNode;
  readAt: number | undefined;
}) {
  const named = name !== undefined && <Cut text={shown(name)} className="pd-files-name-of" />;
  const picker = onName && (
    <button
      type="button"
      className="pd-files-name-pick"
      aria-haspopup="menu"
      title="Choose a repository"
      onClick={(event) => {
        const { left, bottom } = event.currentTarget.getBoundingClientRect();
        onName({ x: Math.round(left), y: Math.round(bottom) });
      }}
    >
      {named}
      <ChevronDown />
    </button>
  );
  return (
    <div className="pd-files-meta">
      <div>
        {name !== undefined &&
          (picker ? (
            beside ? (
              <span className="pd-files-name-beside">
                {picker}
                {beside}
              </span>
            ) : (
              picker
            )
          ) : (
            wrapName(named)
          ))}
        {(fact !== undefined || branch !== undefined) && (
          <span className="pd-files-machine">
            {fact}
            {branch !== undefined && (
              <>
                {fact === undefined ? "branch " : " · branch "}
                <span className="pd-files-branch">{shown(branch)}</span>
              </>
            )}
          </span>
        )}
      </div>
      {readAt !== undefined && <Age readAt={readAt} />}
    </div>
  );
}

/** The words over the tree, or in its place: update the bot, waiting for it, or what the last request came to. */
function statusOf(state: PanelState<FilesRead>, bot: string): ReactNode {
  if (state.served === false && state.place) return UPDATE_THE_BOT;
  if (isWaiting(state)) return waitingWords(bot);
  if (state.sentence === undefined) return undefined;
  return state.refused ? <Sentence words={state.sentence} /> : state.sentence;
}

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
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
            <path d="M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.5 10.5l3 3" />
          </svg>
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
  const bot = useHeard(reading, (state) => panelBot(state, channel, thread));
  const botName = useHeard(reading, (state) =>
    bot === undefined ? undefined : shownInProse(senderName(bot, state)),
  );
  const bound = useHeard(reading, (state) =>
    bot === undefined ? undefined : state.channels.get(channel)?.bound.get(bot)?.bind.folder,
  );
  const place: PanelPlace | undefined =
    bot === undefined ? undefined : { channel, ...(thread !== undefined && { thread }), bot };
  const snapshot = useSyncExternalStore(model.list.subscribe, model.list.snapshot);
  const kept = keptAt(useSyncExternalStore(model.subscribe, model.get), place);
  // Until the effect below has followed the place, what is held may be of another one.
  const state = samePlace(snapshot.place, place) ? snapshot : UNREAD;
  const { value, readAt, served } = state;

  // The panel appears: it asks when nothing was read, and again after a failure that is not the bot's refusal.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the panel appears
  useLayoutEffect(() => model.follow(place, { retrying: true }), []);
  // The place changes, or the bot's profile says what it serves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `place` is its parts, which are listed
  useLayoutEffect(() => model.follow(place), [model, channel, thread, bot, served]);

  const name = headerName(value?.list.repository, value?.list.folder ?? bound);
  const branch = value?.list.branch;
  const status = statusOf(state, botName ?? "");
  return (
    <>
      <PanelHead
        selector={at.selector}
        onClose={at.onClose}
        actions={
          <Button
            kind="icon"
            aria-label="Refresh"
            title="Refresh"
            disabled={place === undefined}
            onClick={() => model.list.refresh()}
          >
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
              <path
                d="M13 8a5 5 0 1 1-1.8-3.8M11.5 1.5v3h-3"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              />
            </svg>
          </Button>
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
