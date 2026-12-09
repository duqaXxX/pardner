import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Button } from "../../shared/components/button.tsx";
import { linkAddress } from "../field/ops.ts";
import "./link-popover.css";

/**
 * The address of a link, asked where the Link tool is (Swift's `LinkPopover`): one text field and `Add link`, which is off while what is
 * typed is no web address (`linkAddress`, the field's own rule: Swift shows no words for a refusal, the button is simply off), and
 * `Remove link` when `onRemove` is given (the card gives it while the caret is in a link). Enter adds, Escape closes. The address is
 * passed as typed: the field's `tool("link", address)` reads it by the same rule, once. An apply or a removal closes the popover
 * afterwards, as Swift's does. The card mounts it open and takes the focus back to the field in `onClose`.
 */
export function LinkPopover({
  initial = "",
  onApply,
  onRemove,
  onClose,
}: {
  initial?: string;
  onApply: (address: string) => void;
  onRemove?: (() => void) | undefined;
  onClose: () => void;
}) {
  const [address, setAddress] = useState(initial);
  const addressField = useRef<HTMLInputElement>(null);
  const valid = linkAddress(address) !== null;

  // The focus is on the field of the address as the popover opens, an address that was given selected so that typing replaces it.
  useEffect(() => {
    addressField.current?.focus();
    addressField.current?.select();
  }, []);

  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    onApply(address);
    onClose();
  };
  const keys = (event: KeyboardEvent) => {
    // An input method's own Escape and Enter belong to the composition.
    if (event.nativeEvent.isComposing) return;
    // Both keys are the popover's: an Escape that went on would close the window around the card (its document listener), and a
    // Return that went on would send the message while the link is being added. The form's own submit by Enter is the default action.
    if (event.key === "Enter") event.stopPropagation();
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };

  return (
    <form className="pd-link-popover" onSubmit={add} onKeyDown={keys}>
      <input
        ref={addressField}
        type="text"
        className="pd-link-address"
        aria-label="Link address"
        placeholder="Link address"
        autoComplete="off"
        spellCheck={false}
        value={address}
        aria-invalid={address !== "" && !valid ? true : undefined}
        onChange={(event) => setAddress(event.target.value)}
      />
      <div className="pd-link-actions">
        {onRemove ? (
          <Button
            onClick={() => {
              onRemove();
              onClose();
            }}
          >
            Remove link
          </Button>
        ) : null}
        <Button type="submit" kind="prominent" disabled={!valid}>
          Add link
        </Button>
      </div>
    </form>
  );
}
