/**
 * The row of the thread's own search (design 2.6), under the thread panel's head: the field with its chip `in this thread` and its limited dropdown, and the button that closes the
 * search. The field's state is `search/field.ts`'s, the row's being there `search/thread-search.ts`'s.
 */
import { Button } from "../../shared/components/button.tsx";
import { Cross } from "../../shared/icons.tsx";
import type { ReadingStore } from "../../shared/reading/store.ts";
import type { MainSearch } from "../search/main.ts";
import { CLOSE_SEARCH } from "../search/words.ts";
import { SearchField } from "./search-field.tsx";
import "./thread-row.css";

export function ThreadSearchRow({
  search,
  reading,
}: {
  search: MainSearch;
  reading: ReadingStore;
}) {
  return (
    <div className="pd-thread-search">
      <SearchField
        in="panel"
        search={search.search}
        field={search.thread.field}
        reading={reading}
      />
      <Button
        kind="icon"
        aria-label={CLOSE_SEARCH}
        title={CLOSE_SEARCH}
        onClick={search.thread.close}
      >
        <Cross size={13} stroke={1.8} />
      </Button>
    </div>
  );
}
