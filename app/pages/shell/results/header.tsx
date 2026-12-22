/**
 * The header over the full list, in place of the channel's (design 2.3, 2.4): `Results for: <q>`, the scope chip with its cross, the From and Date chips and the
 * close button. The scope chip's cross is the field's `widen()`: the list is drawn only while the top bar's field owns the run, which is the field it asks.
 */
import { useSyncExternalStore } from "react";
import { Button } from "../../shared/components/button.tsx";
import { botName } from "../../shared/reading/naming.ts";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { channelWords, useReadingState } from "../bar/names.ts";
import type { FieldModel } from "../search/field.ts";
import type { SearchStore } from "../search/model.ts";
import { DATE_CHOICES, dateChoiceOf, type ResultsStore, sameSenders } from "../search/results.ts";
import {
  CLOSE_SEARCH,
  chipWords,
  dateChipWords,
  dateTitle,
  fromChipWords,
  fromWords,
  resultsForWords,
  senderChoices,
} from "../search/words.ts";
import { ChipMenu } from "./chip-menu.tsx";
import "./results.css";

export interface ResultsHeaderProps {
  search: SearchStore;
  results: ResultsStore;
  field: FieldModel;
  reading: ReadingStore;
}

export function ResultsHeader({ search, results, field, reading }: ResultsHeaderProps) {
  const run = useSyncExternalStore(search.subscribe, search.snapshot);
  const state = useReadingState(reading);
  const name = channelWords(state);
  const bots = [...state.ownBots]
    .map((id) => ({ id, name: botName(id, state) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const { from } = run.filters;
  const date = dateChoiceOf(run.filters, Date.now());
  const senders = senderChoices(state.ownApps, bots);
  return (
    <div className="pd-results-header">
      <h1 title={resultsForWords(run.query)}>{resultsForWords(run.query)}</h1>
      {run.scope.is !== "everywhere" && (
        <span className="pd-results-chip pd-results-chip-scope">
          <span className="pd-results-chip-name">{chipWords(run.scope, name)}</span>
          <button
            type="button"
            aria-label="Search everywhere"
            title="Search everywhere"
            onClick={field.widen}
          >
            <svg viewBox="0 0 10 10" width="8" height="8" aria-hidden="true">
              <path
                d="M2 2 8 8M8 2 2 8"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </span>
      )}
      <ChipMenu
        chip="from"
        text={fromChipWords(fromWords(from, state.ownApps, bots))}
        choices={senders.map((sender) => ({
          key: sender.key,
          label: sender.label,
          checked: sameSenders(sender.ids, from),
          onSelect: () => results.pickFrom(sender.ids),
        }))}
      />
      <ChipMenu
        chip="date"
        text={dateChipWords(date)}
        choices={DATE_CHOICES.map((choice) => ({
          key: choice,
          label: dateTitle(choice),
          checked: choice === date,
          onSelect: () => results.pickDate(choice),
        }))}
      />
      <Button
        kind="icon"
        aria-label={CLOSE_SEARCH}
        title={CLOSE_SEARCH}
        onClick={field.closeSearch}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            d="M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </Button>
    </div>
  );
}
