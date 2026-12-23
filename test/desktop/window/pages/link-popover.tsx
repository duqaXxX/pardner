// The test page of the composer's link popover (`composer/view/link-popover.tsx`): `mount(config)` shows it afresh with an initial address
// and, with `remove`, the Remove link button; what it told its card is in `calls`, in order, as `apply:<address>`, `remove` and `close`.
import "./problems.ts";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../../app/pages/shared/tokens.css";
import "../../../../app/pages/shared/fonts.css";
import "../../../../app/pages/shared/base.css";
import { LinkPopover } from "../../../../app/pages/composer/view/link-popover.tsx";

declare global {
  var calls: string[];
  var mount: (config: { initial?: string; remove?: boolean }) => void;
}

globalThis.calls = [];
const root = createRoot(document.getElementById("root") as HTMLElement);
globalThis.mount = ({ initial, remove }) => {
  globalThis.calls = [];
  flushSync(() =>
    root.render(
      <LinkPopover
        key={Math.random()}
        {...(initial === undefined ? {} : { initial })}
        onApply={(address) => globalThis.calls.push(`apply:${address}`)}
        onRemove={remove ? () => globalThis.calls.push("remove") : undefined}
        onClose={() => globalThis.calls.push("close")}
      />,
    ),
  );
  document.documentElement.dataset.ready = "true";
};
