/**
 * The main window's right column: the open thread's panel, or the Files or the GitHub panel in its body's place, as `column.ts` says, with
 * the views' icons in the head. It runs no hook: what it shows is held by the page.
 */
import type { ComponentProps } from "react";
import { PlaceComposer } from "../composer/view/place.tsx";
import { SideColumn, type SideSlots } from "../panels/column/column.tsx";
import { PanelButtons, ViewHead } from "../panels/column/head.tsx";
import { afterButton, type Side } from "../panels/column/side.ts";
import { FilesPanel } from "../panels/files/panel.tsx";
import { GithubPanel } from "../panels/github/panel.tsx";
import type { Hex } from "../shared/reading/ids.ts";
import { channelName } from "../shared/reading/naming.ts";
import { ThreadPanel } from "../thread/panel.tsx";
import type { Wiring } from "../thread/wiring.tsx";
import { ThreadSearchRow } from "./bar/thread-row.tsx";
import type { useColumn } from "./column.ts";
import type { MainPanelOf, useOverlays } from "./overlays.tsx";
import type { Panels } from "./pairing-scope.ts";
import { ResultsList } from "./results/list.tsx";
import type { MainSearch } from "./search/main.ts";
import type { Shell, ThreadChoice } from "./state.ts";

/** The column's content: the open thread's panel, which stays mounted under another, and the panel over it. */
export function RightColumn({
  shell: { host, layout, reading, thread },
  search,
  listedInPanel,
  column: { open, threadScope, offered, show, rowDrawn, columnShown },
  at,
  side: covering,
  onBoard,
  onGoTo,
  onUse,
  target,
  onAway,
  beside,
  mainPanelOf,
  panels,
  composers,
  stores,
  slots,
}: {
  shell: Shell;
  search: MainSearch;
  /** The thread's search lists its results in the thread's place. */
  listedInPanel: boolean;
  column: ReturnType<typeof useColumn>;
  /** The channel the column is on. */
  at: Hex;
  /** What the column draws. */
  side: Side;
  onBoard: boolean;
  /** `Go to #channel`, which the panel offers on the sessions board. */
  onGoTo(thread: ThreadChoice): void;
  onUse: ComponentProps<typeof SideColumn>["onUse"];
  target: ComponentProps<typeof ThreadPanel>["target"];
  onAway: ComponentProps<typeof ThreadPanel>["onAway"];
  /** The thread beside the viewer's file, whose composer stands there. */
  beside: ReturnType<typeof useOverlays>["beside"];
  mainPanelOf: MainPanelOf;
  panels: Panels;
  composers: Wiring["composers"];
  stores: Wiring["stores"];
  slots: SideSlots | undefined;
}) {
  const { results } = search;
  const { viewer } = panels;
  const views = (
    <PanelButtons
      offered={offered}
      shown={covering}
      onPanel={(asked) => show(afterButton(asked, covering))}
    />
  );
  const drawn: SideSlots = slots ?? {
    files: (side) => (
      <FilesPanel
        at={side}
        model={panels.files}
        reading={reading}
        composers={composers}
        stores={stores}
      />
    ),
    github: (side) => (
      <GithubPanel
        at={side}
        openCommit={panels.github.openCommit}
        openItem={panels.github.openItem}
        model={panels.github}
        reading={reading}
        composers={composers}
        stores={stores}
        host={host}
        picks={layout.picks}
        newIssue={panels.issue.open}
      />
    ),
  };
  return (
    <SideColumn
      onUse={onUse}
      shown={covering}
      channel={at}
      head={
        covering !== "thread" && <ViewHead view={covering} views={views} onClose={thread.close} />
      }
      thread={
        open === undefined ? undefined : (
          // A panel of its own for each thread: it opens at its end, with its task list closed.
          <ThreadPanel
            key={`${at}${open}`}
            {...mainPanelOf({ channel: at, thread: open })}
            live={columnShown}
            onAway={onAway}
            gitCards={panels.github}
            onShow={() => show("thread")}
            views={views}
            covered={covering !== "thread"}
            target={target}
            onTaken={thread.take}
            search={{
              open: rowDrawn,
              onSearch: () => {
                if (!threadScope) return;
                // Over Files or GitHub the thread's field comes with the conversation.
                show("thread");
                search.thread.open(threadScope);
              },
              onClose: () => search.thread.close(),
              row: <ThreadSearchRow search={search} reading={reading} />,
              list: listedInPanel ? (
                <ResultsList search={search.search} results={results} reading={reading} inThread />
              ) : undefined,
            }}
            composer={
              // A composer's place has one field, which the viewer's card draws while it shows this thread.
              (beside?.channel !== at || beside.thread !== open) && (
                <PlaceComposer
                  composers={composers}
                  stores={stores}
                  place={{ channel: at, thread: open }}
                />
              )
            }
            onClose={thread.close}
            {...(onBoard && {
              goTo: {
                name: channelName(at, reading.snapshot().reading),
                onGo: () => onGoTo({ channel: at, root: open }),
              },
            })}
          />
        )
      }
      panel={
        covering === "thread"
          ? undefined
          : drawn[covering]?.({
              channel: at,
              thread: open,
              exchange: panels.exchange,
              openFile: viewer.open,
            })
      }
    />
  );
}
