// The test entry of the main window's side column: the app's own shell, with stand-ins in place of the Files panel, the GitHub panel and
// GitHub's card. The test raises and drops the card with a `stand-card` event.
import "./problems.ts";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../../../../app/pages/shared/tokens.css";
import "../../../../app/pages/shared/fonts.css";
import "../../../../app/pages/shared/base.css";
import type { PanelAt, SideSlots } from "../../../../app/pages/panels/column/column.tsx";
import { PanelHead } from "../../../../app/pages/panels/column/head.tsx";
import { TextHost, withTables } from "../../../../app/pages/shared/markdown/host.ts";
import { showAppearance } from "../../../../app/pages/shared/theme.ts";
import { App } from "../../../../app/pages/shell/app.tsx";
import { startShell } from "../../../../app/pages/shell/state.ts";

// The channel of every stand-in ever mounted: a panel of the later units asks its bot as it mounts.
declare global {
  var __mounted: string[];
}
globalThis.__mounted = [];

function StandIn({ name, at }: { name: string; at: PanelAt }) {
  // The mount alone is recorded.
  useEffect(() => void globalThis.__mounted.push(at.channel), []);
  return (
    <>
      <PanelHead selector={at.selector} onClose={at.onClose}>
        <p>{name} of this channel</p>
      </PanelHead>
      <div className="pd-panel-body" data-channel={at.channel} data-thread={at.thread ?? ""}>
        <input aria-label={`${name} field`} />
      </div>
    </>
  );
}

const standIn = (name: string) => (at: PanelAt) => <StandIn name={name} at={at} />;

const slots: SideSlots = { files: standIn("files"), github: standIn("github") };
const covered: SideSlots = { ...slots, card: <div className="stand-card">a card</div> };

const shell = startShell(window.host, showAppearance);
const texts = withTables(window.host);

function Page() {
  const [card, setCard] = useState(false);
  useEffect(() => {
    const heard = (event: Event) => setCard((event as CustomEvent<boolean>).detail);
    addEventListener("stand-card", heard);
    return () => removeEventListener("stand-card", heard);
  }, []);
  return (
    <TextHost value={texts}>
      <App shell={shell} slots={card ? covered : slots} />
    </TextHost>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(<Page />);
