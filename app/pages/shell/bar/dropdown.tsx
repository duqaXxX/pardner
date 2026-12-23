/**
 * The limited dropdown under the search field (design 2.2): the scope rows, the newest five matches of the run on screen, and `Show all`, with what the run says
 * when there is no match. Our own component: no listbox of the page serves it. The focus stays in the input, which names the selected row (`aria-activedescendant`).
 */
import { type ReactNode, useSyncExternalStore } from "react";
import { highlights } from "../../shared/match.ts";
import { dateTime, senderName } from "../../shared/reading/naming.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import type { FieldModel, FieldSnapshot, Row } from "../search/field.ts";
import type { SearchStore } from "../search/model.ts";
import { sameScope } from "../search/scope.ts";
import {
  placeWords,
  scopeRowWords,
  showAllWords,
  statusWords,
  topMatchesWords,
} from "../search/words.ts";
import { channelWords } from "./names.ts";
import "./dropdown.css";

/** The ids of a field's list and of its row at `index`, which the input's `aria-controls` and `aria-activedescendant` name: made from the field's own id, since the page draws two fields. */
export const listId = (field: string): string => `${field}-list`;
export const optionId = (field: string, index: number): string => `${field}-row-${index}`;

/** `text` with the ranges marked, as the segments a row draws. */
export function marked(text: string, ranges: readonly [number, number][]): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const [from, to] of ranges) {
    if (from > at) out.push(text.slice(at, from));
    out.push(<mark key={from}>{text.slice(from, to)}</mark>);
    at = to;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const Magnifier = () => (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
    <path
      d="M2.3 7a4.7 4.7 0 1 0 9.4 0 4.7 4.7 0 1 0-9.4 0M10.4 10.4 14 14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
);

const Return = () => (
  <span className="pd-search-key" aria-hidden="true">
    ↵
  </span>
);

export interface DropdownProps {
  /** The id of the field the dropdown hangs from. */
  id: string;
  search: SearchStore;
  field: FieldModel;
  snap: FieldSnapshot;
  reading: ReadingState;
}

export function Dropdown({ id, search, field, snap, reading }: DropdownProps) {
  const run = useSyncExternalStore(search.subscribe, search.snapshot);
  const name = channelWords(reading);
  const query = snap.text.trim();
  const rows = snap.rows.map((row, index) => ({ row, index }));
  const scopes = rows.filter(({ row }) => row.is === "scope");
  const results = rows.filter(({ row }) => row.is === "result");
  const all = rows.filter(({ row }) => row.is === "all");
  const status = statusWords(run, name);

  const option = (held: Row, index: number, children: ReactNode, extra?: object) => (
    <button
      key={index}
      id={optionId(id, index)}
      type="button"
      role="option"
      tabIndex={-1}
      aria-selected={index === snap.selectedIndex}
      className="pd-search-row"
      onClick={() => field.choose(held)}
      {...extra}
    >
      {children}
    </button>
  );

  return (
    // The press keeps the keyboard in the input, where the keys of the list are heard; the rows take the click.
    // biome-ignore lint/a11y/noStaticElementInteractions: it only keeps the input's focus under a press
    <div className="pd-search-drop" onMouseDown={(event) => event.preventDefault()}>
      <div role="listbox" id={listId(id)} aria-label="Search" className="pd-search-list">
        {scopes.map(({ row, index }) =>
          option(
            row,
            index,
            <>
              <Magnifier />
              <span className="pd-search-line">
                {row.is === "scope" && scopeRowWords(row.scope, query, name)}
              </span>
              {row.is === "scope" && sameScope(row.scope, snap.shownScope) && <Return />}
            </>,
          ),
        )}
        {results.length > 0 && (
          // biome-ignore lint/a11y/useSemanticElements: a fieldset inside a listbox is no listbox's child
          <div role="group" aria-label={topMatchesWords(snap.shownScope, name)}>
            <div className="pd-search-label" aria-hidden="true">
              {topMatchesWords(snap.shownScope, name)}
            </div>
            {results.map(({ row, index }) => {
              if (row.is !== "result") return null;
              const { result } = row;
              return option(
                row,
                index,
                <>
                  <span className="pd-search-meta">
                    {[
                      senderName(result.sender, reading),
                      placeWords(result, name(result.channel)),
                      dateTime(result.time),
                    ].join(" · ")}
                  </span>
                  <span className="pd-search-line">
                    {marked(result.snippet, highlights(result.snippet, run.query))}
                  </span>
                </>,
                { "data-result": "" },
              );
            })}
          </div>
        )}
        {all.map(({ row, index }) =>
          option(
            row,
            index,
            <>
              <span className="pd-search-line">
                {row.is === "all" && showAllWords(row.count, row.scope, name)}
              </span>
              <Return />
            </>,
            { "data-all": "" },
          ),
        )}
      </div>
      {run.results.length === 0 && status !== undefined && (
        <div
          className="pd-search-label pd-search-status"
          role="status"
          data-bordered={rows.length > 0 || undefined}
        >
          {status}
        </div>
      )}
    </div>
  );
}
