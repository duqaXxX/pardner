import { Cross } from "../icons.tsx";
import { Button } from "./button.tsx";

/** The cross that closes what it stands in, named by what it closes. */
export function CloseButton({ label, onClose }: { label: string; onClose(): void }) {
  return (
    <Button kind="icon" aria-label={label} title={label} onClick={onClose}>
      <Cross size={13} stroke={1.8} />
    </Button>
  );
}
