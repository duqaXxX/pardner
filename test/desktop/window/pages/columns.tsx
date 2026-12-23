// The frame's test page: the columns with nothing in them and a panel open, the widths as the page's own state. `?closed` has no panel;
// `globalThis.closes` counts the times the frame asked to close it.
import "./problems.ts";
import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../../app/pages/shared/tokens.css";
import "../../../../app/pages/shared/fonts.css";
import "../../../../app/pages/shared/base.css";
import { type Columns, Frame } from "../../../../app/pages/frame.tsx";
import { Dialog } from "../../../../app/pages/shared/components/dialog.tsx";

declare global {
  var closes: number;
  var dialog: (open: boolean) => void;
}

globalThis.closes = 0;

function Page() {
  const [columns, setColumns] = useState<Columns>({});
  const [asking, setAsking] = useState(false);
  globalThis.dialog = (open) => flushSync(() => setAsking(open));
  const closed = location.search === "?closed";
  return (
    <>
      <Frame
        columns={columns}
        onSize={setColumns}
        onSized={() => {}}
        // biome-ignore lint/complexity/noUselessFragments: an empty header is still a header
        header={<></>}
        // biome-ignore lint/complexity/noUselessFragments: an empty panel is still an open one
        panel={closed ? undefined : <></>}
        onClosePanel={() => {
          globalThis.closes += 1;
        }}
      />
      <Dialog
        open={asking}
        title="A question"
        confirmLabel="Yes"
        onConfirm={() => setAsking(false)}
        onCancel={() => setAsking(false)}
      >
        Something
      </Dialog>
    </>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(<Page />);
