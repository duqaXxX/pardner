/**
 * A thread's Git view (code host design 6.1), in the conversation's place: the change requests, the issues and the commits of the thread,
 * as `content.ts` reads them from its `work` field. A row opens the card of the channel's GitHub view where the window has one, else asks to open
 * the item's page. Titles, subjects and names are git's and the code host's text, as another device gives it.
 */
import { type ReactNode, useLayoutEffect, useSyncExternalStore } from "react";
import type { Controller } from "../../composer/view/controller.ts";
import { Pill } from "../../shared/components/pill.tsx";
import { useTextHost } from "../../shared/markdown/host.ts";
import { LinkQuestion, useAskToOpen } from "../../shared/markdown/link-question.tsx";
import type { Hex } from "../../shared/reading/ids.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import type { PanelPlace } from "../exchange/exchange.ts";
import { panelItem } from "../github/list.ts";
import type { GithubModel } from "../github/model.ts";
import {
  type CommitRow,
  type Group,
  gitView,
  type ItemRow,
  type RowOpens,
  type Section,
} from "./content.ts";
// The hash of a commit is the commit card's.
import "../github/commit-card.css";
import "./view.css";

/** The cards a row opens, which the main window's column alone has. */
export type GitCards = Pick<GithubModel, "openLoneItem" | "openLoneCommit">;

/** One row: a button where a press does something, else text. */
function Row({ onPress, children }: { onPress: (() => void) | undefined; children: ReactNode }) {
  return (
    <li>
      {onPress ? (
        <button type="button" className="pd-git-row" onClick={onPress}>
          {children}
        </button>
      ) : (
        <div className="pd-git-row">{children}</div>
      )}
    </li>
  );
}

function Rows<Each extends { readonly key: string }>({
  group,
  press,
  children,
}: {
  group: Group<Each>;
  press(row: Each): (() => void) | undefined;
  children(row: Each): ReactNode;
}) {
  return (
    <>
      <h3>
        <bdi>{group.heading}</bdi>
      </h3>
      <ul>
        {group.rows.map((row) => (
          <Row key={row.key} onPress={press(row)}>
            {children(row)}
          </Row>
        ))}
      </ul>
    </>
  );
}

const ItemCells = ({ label, title, pills, words }: ItemRow) => (
  <>
    <span className="pd-git-number">{label}</span>
    {title !== undefined && (
      <bdi className="pd-git-title pd-one-line" title={title}>
        {title}
      </bdi>
    )}
    <span className="pd-git-side">
      {pills.map((pill) => (
        <Pill key={pill.text} tone={pill.tone} {...(pill.spoken && { spoken: pill.spoken })}>
          {pill.text}
        </Pill>
      ))}
      {words}
    </span>
  </>
);

const CommitCells = ({ sha, subject, time }: CommitRow) => (
  <>
    <span className="pd-git-number pd-commit-sha">{sha}</span>
    {subject !== undefined && (
      <bdi className="pd-git-title pd-one-line" title={subject}>
        {subject}
      </bdi>
    )}
    <span className="pd-git-side">{time}</span>
  </>
);

function Repository({
  section,
  place,
  cards,
}: {
  section: Section;
  /** Where a card asks: the thread's bot; none for a thread of no bot, which has no card. */
  place: PanelPlace | undefined;
  cards: GitCards | undefined;
}) {
  const ask = useAskToOpen();
  const { repository, name, stale, changes, issues, commits } = section;
  const at = place && {
    ...place,
    ...(repository.subfolder !== undefined && { repository: repository.subfolder }),
  };
  const press = (opens: RowOpens, card: (cards: GitCards, at: PanelPlace) => void) => {
    if (opens?.is === "page") return () => ask(opens.url);
    return opens && cards && at ? () => card(cards, at) : undefined;
  };
  const item = ({ opens, item: listed }: ItemRow) =>
    press(opens, (cards, at) => cards.openLoneItem(panelItem(listed), repository, at));
  return (
    <div className="pd-git-repository">
      {name !== undefined && (
        <h2>
          <bdi>{name}</bdi>
        </h2>
      )}
      {stale !== undefined && <p className="pd-git-muted">{stale}</p>}
      {[changes, issues].map(
        (group) =>
          group && (
            <Rows key={group.heading} group={group} press={item}>
              {ItemCells}
            </Rows>
          ),
      )}
      {commits.map((group) => (
        <Rows
          key={group.heading}
          group={group}
          press={({ opens, commit }) =>
            press(opens, (cards, at) => cards.openLoneCommit(commit, repository, at))
          }
        >
          {CommitCells}
        </Rows>
      ))}
    </div>
  );
}

/** Calls `onSent` once a message that was not on its way joins the composer's, from this window or the composer's own. */
function useSends(sends: Pick<Controller, "get" | "subscribe"> | undefined, onSent: () => void) {
  useLayoutEffect(() => {
    if (!sends) return;
    const ids = () => sends.get().entries.map(({ id }) => id);
    // Until main's draft is read, what it holds is not known.
    let seen = sends.get().loaded ? new Set(ids()) : undefined;
    return sends.subscribe(() => {
      if (!sends.get().loaded) return;
      if (!seen) seen = new Set(ids());
      else if (ids().some((id) => !seen?.has(id))) onSent();
    });
  }, [sends, onSent]);
}

/** The view of the thread `thread`; without `cards`, a window of no cards, an item opens in the browser and a commit is text. */
export function GitView({
  reading,
  channel,
  thread,
  cards,
  sends,
  onSent,
}: {
  reading: ReadingStore;
  channel: Hex;
  thread: string;
  cards: GitCards | undefined;
  /** The thread's composer, whose send goes back to the conversation. */
  sends: Pick<Controller, "get" | "subscribe"> | undefined;
  onSent(): void;
}) {
  useSends(sends, onSent);
  const held = () => reading.snapshot().reading.channels.get(channel)?.threads.get(thread);
  const git = useSyncExternalStore(reading.subscribe, () => held()?.git);
  const bot = useSyncExternalStore(reading.subscribe, () => held()?.bot);
  const host = useTextHost();
  const { sections, left } = gitView(git, cards !== undefined, Date.now());
  return (
    <LinkQuestion host={host}>
      {/* Focusable by the pointer, so that a click on it leaves the focus in the panel, whose Escape goes back. */}
      <section className="pd-git scroll" aria-label="Git" tabIndex={-1}>
        {sections.length === 0 && (
          <p className="pd-git-muted">Nothing is recorded for this thread yet.</p>
        )}
        {sections.map((section, at) => (
          <Repository
            // biome-ignore lint/suspicious/noArrayIndexKey: two clones of no host may have one name; a repository's rows keep no state
            key={at}
            section={section}
            place={bot === undefined ? undefined : { channel, bot }}
            cards={cards}
          />
        ))}
        {left.map((words) => (
          <p key={words} className="pd-git-muted">
            {words}
          </p>
        ))}
      </section>
    </LinkQuestion>
  );
}
