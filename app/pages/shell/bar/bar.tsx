/**
 * The bar across the top of the main window (design 3): the logo, the name and the connection's dot at the left, after the room of the traffic lights, and the
 * search field in the middle. What no control covers moves the window.
 */

import { Tooltip } from "../../shared/components/tooltip.tsx";
import { Logo } from "../../shared/logo.tsx";
import type { ReadingStore } from "../../shared/reading/store.ts";
import { type Light, lightColour, lightWord } from "../../sidebar/model/light.ts";
import type { MainSearch } from "../search/main.ts";
import { SearchField } from "./search-field.tsx";
import "./bar.css";

export interface BarProps {
  light: Light;
  /** Why the app and the relay cannot work together (`linkWarning`), said with the light's word. */
  warning?: string;
  search: MainSearch;
  reading: ReadingStore;
}

export function Bar({ light, warning, search, reading }: BarProps) {
  const word = lightWord(light);
  // A tooltip and a label are plain text, so the backticks of a command go; a word that ends with an ellipsis takes no full stop.
  const said =
    warning === undefined
      ? word
      : `${word}${word.endsWith("…") ? "" : "."} ${warning.replaceAll("`", "")}`;
  return (
    <div className="pd-bar-row">
      <div className="pd-bar-brand">
        <div className="pd-bar-mark">
          <Logo size={32} bubble="var(--color-side-brand)" cut="var(--color-side)" />
          <span className="pd-bar-title">Pardner</span>
          <Tooltip text={said}>
            <span
              className="pd-bar-dot"
              role="img"
              aria-label={said}
              style={{ background: `var(${lightColour(light, warning !== undefined)})` }}
            />
          </Tooltip>
        </div>
      </div>
      <SearchField search={search.search} field={search.field} reading={reading} />
    </div>
  );
}
