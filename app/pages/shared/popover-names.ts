import { useState } from "react";

let popovers = 0;

/** The id of a popover `of` a kind, and the anchor it stands under: several of them can be on screen at once. */
export function usePopoverNames(of: string): { id: string; anchor: string } {
  const [names] = useState(() => {
    const n = ++popovers;
    return { id: `pd-${of}-${n}`, anchor: `--pd-${of}-${n}` };
  });
  return names;
}
