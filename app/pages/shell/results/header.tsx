/**
 * The header over the full list, in place of the channel's (design 2.3, 2.4): `Results for: <q>`, the scope chip with its cross, the From and Date chips and the
 * close button. The scope chip's cross is the field's `widen()`: the list is drawn only while the top bar's field owns the run, which is the field it asks.
 */
import { useSyncExternalStore } from "react";
import { Button } from "../../shared/components/button.tsx";
import { CloseSmall, CloseWide } from "../../shared/icons.tsx";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { channelWords } from "../bar/names.ts";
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
  senderBots,
  senderChoices,
} from "../search/words.ts";
import { ChipMenu } from "./chip-menu.tsx";
import "./results.css";
import { useReadingState } from "../../shared/reading/use-reading.ts";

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
  const bots = senderBots(state);
  const { from } = run.filters;
  const date = dateChoiceOf(run.filters, Date.now());
  const senders = senderChoices(state.ownApps, bots);
  return (
    <div className="pd-results-header">
      <h1 className="pd-one-line" title={resultsForWords(run.query)}>
        {resultsForWords(run.query)}
      </h1>
      {run.scope.is !== "everywhere" && (
        <span className="pd-results-chip pd-results-chip-scope">
          <span className="pd-results-chip-name">{chipWords(run.scope, name)}</span>
          <button
            type="button"
            aria-label="Search everywhere"
            title="Search everywhere"
            onClick={field.widen}
          >
            <CloseSmall size={8} stroke={1.6} />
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
        <CloseWide size={16} stroke={1.5} />
      </Button>
    </div>
  );
}
