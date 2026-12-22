/**
 * The search field of the top bar (design 3): a magnifier, the text and the `⌘F` hint, and under it the limited dropdown; the thread panel's field adds its scope chip. The state machine is
 * `search/field.ts`'s; this draws its snapshot and turns the input's events into its calls. The keyboard is taken only when the model asks (⌘F, the thread's magnifier).
 */
import { type KeyboardEvent, useEffect, useId, useRef, useSyncExternalStore } from "react";
import type { ReadingStore } from "../../shared/reading/store.ts";
import type { FieldModel } from "../search/field.ts";
import type { SearchStore } from "../search/model.ts";
import { chipWords, THREAD_LABEL } from "../search/words.ts";
import { Dropdown, listId, optionId } from "./dropdown.tsx";
import { channelWords, useReadingState } from "./names.ts";
import "./search-field.css";

export interface SearchFieldProps {
  search: SearchStore;
  field: FieldModel;
  reading: ReadingStore;
  /**
   * The bar's field, on the bar's dark ground, with the `⌘F` hint; or the thread panel's, on the panel's ground, whose chip is its scope. The
   * panel's takes the keyboard when it is drawn, as the row comes with the magnifier that opened it.
   */
  in?: "bar" | "panel";
}

export function SearchField({ search, field, reading, in: place = "bar" }: SearchFieldProps) {
  // The page draws two fields: the ids are each field's own.
  const id = useId();
  const snap = useSyncExternalStore(field.subscribe, field.snapshot);
  const state = useReadingState(reading);
  const zone = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // The window opens with the keyboard where it was: only a request made after the field is drawn moves it here (U3 cr5).
  const served = useRef(place === "panel" ? undefined : snap.focusRequests);
  useEffect(() => {
    if (served.current === snap.focusRequests) return;
    served.current = snap.focusRequests;
    input.current?.focus();
    input.current?.select();
  }, [snap.focusRequests]);

  // A press outside the field and its dropdown closes the dropdown (one listener, no catcher under it); the capture phase hears it whoever stops it later.
  const open = snap.isDropdownOpen;
  useEffect(() => {
    if (!open) return;
    const pressed = (event: PointerEvent) => {
      if (!(event.target instanceof Node && zone.current?.contains(event.target))) field.dismiss();
    };
    document.addEventListener("pointerdown", pressed, true);
    return () => document.removeEventListener("pointerdown", pressed, true);
  }, [open, field]);

  const keyed = (event: KeyboardEvent<HTMLInputElement>) => {
    // The input method's keys are the composition's, with the composer's whole guard.
    if (field.isImeKey(event.nativeEvent)) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (field.move(event.key === "ArrowDown" ? 1 : -1)) event.preventDefault();
    } else if (event.key === "Enter") {
      // Taken whether or not it searched.
      event.preventDefault();
      field.returnPressed();
    } else if (event.key === "Escape") {
      // Taken, so that the panel's Escape does not close it as well; with nothing left to clear the field gives the keyboard back.
      event.preventDefault();
      if (field.escape() === "leaves") event.currentTarget.blur();
    }
  };

  const name = channelWords(state);
  return (
    <search className="pd-search-zone" data-in={place} ref={zone}>
      {/* A press on the icon, the chip or the hint keeps the keyboard in the input: it would blur first, the dropdown would close under the click and the wait's run would no longer open it. */}
      <label
        className="pd-search-field"
        htmlFor={id}
        onMouseDown={(event) => {
          if (event.target !== input.current) event.preventDefault();
        }}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path
            d="M2.3 7a4.7 4.7 0 1 0 9.4 0 4.7 4.7 0 1 0-9.4 0M10.4 10.4 14 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
        {snap.chip && (
          <span className="pd-search-chip">
            <span className="pd-search-chip-name">{chipWords(snap.chip, name)}</span>
          </span>
        )}
        <input
          ref={input}
          id={id}
          type="text"
          role="combobox"
          aria-label={place === "bar" ? "Search Pardner" : THREAD_LABEL}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId(id)}
          aria-activedescendant={
            open && snap.selectedIndex !== undefined ? optionId(id, snap.selectedIndex) : undefined
          }
          placeholder={place === "bar" ? "Search Pardner" : "Search"}
          autoComplete="off"
          spellCheck={false}
          value={snap.text}
          onChange={(event) => field.setText(event.target.value)}
          onKeyDown={keyed}
          onCompositionStart={field.compositionStart}
          onCompositionEnd={field.compositionEnd}
          onFocus={field.focused}
          onBlur={field.focusLost}
          onClick={field.reopen}
        />
        {place === "bar" && (
          <span className="pd-search-hint" aria-hidden="true">
            ⌘F
          </span>
        )}
      </label>
      {open && <Dropdown id={id} search={search} field={field} snap={snap} reading={state} />}
    </search>
  );
}
