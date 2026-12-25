/** The group of buttons of which one is pressed: the column's panels, the GitHub panel's lists and its issues' filter. */
import type { Ref } from "react";
import "./column.css";

/** `options` as the buttons of the group `label`, the one of `value` pressed; a `count` above zero follows its title. */
export function Selector<V extends string>({
  label,
  options,
  value,
  onChange,
  ref,
}: {
  label: string;
  options: readonly { readonly value: V; readonly title: string; readonly count?: number }[];
  value: V;
  onChange(value: V): void;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of buttons, not a form's fields
    <div ref={ref} className="pd-selector" role="group" aria-label={label}>
      {options.map(({ value: is, title, count = 0 }) => (
        <button type="button" key={is} aria-pressed={is === value} onClick={() => onChange(is)}>
          {title}
          {count > 0 && <span className="pd-selector-count">{count}</span>}
        </button>
      ))}
    </div>
  );
}
