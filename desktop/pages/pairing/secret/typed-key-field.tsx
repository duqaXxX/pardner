/**
 * The field a recovery key is typed into (P9 design 4.3; the frozen app's `KeyCaptureView`): a focusable element, not an
 * `input`, so a paste does nothing, which shows a dot for each symbol and no character. It takes the focus as it appears. Its
 * accessibility value is the count. The line under it, with its words, is the caller's.
 */
import { type RefObject, useEffect, useRef, useSyncExternalStore } from "react";
import { RECOVERY_SYMBOL_COUNT } from "../../../recovery-text.ts";
import type { TypedKey } from "./typed-key.ts";
import "./typed-key-field.css";

const HELP = "Type the characters of the key you wrote down. Case and dashes do not matter.";
/** The dots' places, four a group as the key is shown. */
const GROUPS = Array.from({ length: Math.ceil(RECOVERY_SYMBOL_COUNT / 4) }, (_, group) =>
  Array.from({ length: 4 }, (_, i) => group * 4 + i).filter((at) => at < RECOVERY_SYMBOL_COUNT),
);

export function TypedKeyField({
  typed,
  label,
  onReturn,
  ref,
}: {
  typed: TypedKey;
  label: string;
  /** Return, which the field does not take. */
  onReturn?: () => void;
  ref?: RefObject<HTMLDivElement | null>;
}) {
  const count = useSyncExternalStore(typed.subscribe, typed.count);
  const own = useRef<HTMLDivElement>(null);
  const field = ref ?? own;
  useEffect(() => field.current?.focus(), [field]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: an input would take a paste and hold the characters
    <div
      ref={field}
      className="pd-typed-key"
      role="textbox"
      tabIndex={0}
      aria-label={label}
      aria-description={HELP}
      onKeyDown={(event) => {
        const { key, metaKey, ctrlKey } = event;
        const { isComposing } = event.nativeEvent;
        if (key === "Enter" && !metaKey && !ctrlKey && !isComposing) return onReturn?.();
        if (typed.press({ key, metaKey, ctrlKey, isComposing })) event.preventDefault();
      }}
    >
      <span className="pd-typed-key-said">
        {count} of {RECOVERY_SYMBOL_COUNT} characters typed
      </span>
      <span className="pd-typed-key-dots" aria-hidden="true">
        {GROUPS.map((places) => (
          <span key={places[0]} className="pd-typed-key-group">
            {places.map((at) => (
              <span key={at} className="pd-typed-key-dot" data-typed={at < count || undefined} />
            ))}
          </span>
        ))}
      </span>
    </div>
  );
}
