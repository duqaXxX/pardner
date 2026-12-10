// The test entry of the file viewer: the app's own shell, with a stand-in in place of the Files panel that hands the test the viewer's
// opener, which the file cards and the call paths of a later unit use, and a stand-in GitHub card the test raises.
import "./problems.ts";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../../../desktop/pages/shared/tokens.css";
import "../../../../desktop/pages/shared/base.css";
import type { PanelAt, SideSlots } from "../../../../desktop/pages/panels/column/column.tsx";
import { PanelHead } from "../../../../desktop/pages/panels/column/head.tsx";
import type { ViewerTarget } from "../../../../desktop/pages/panels/viewer/model.ts";
import { showAppearance } from "../../../../desktop/pages/shared/theme.ts";
import { App } from "../../../../desktop/pages/shell/app.tsx";
import { startShell } from "../../../../desktop/pages/shell/state.ts";

declare global {
  var __open: (target: ViewerTarget) => void;
  var __card: (up: boolean) => void;
}

const slots: SideSlots = {
  files(at: PanelAt) {
    globalThis.__open = at.openFile;
    return (
      <PanelHead selector={at.selector} onClose={at.onClose}>
        <p>files of this channel</p>
      </PanelHead>
    );
  },
};

const shell = startShell(window.host, showAppearance);
function Entry() {
  const [up, setUp] = useState(false);
  globalThis.__card = setUp;
  const card = up && <div className="stand-card">a GitHub card</div>;
  return <App shell={shell} slots={{ ...slots, card }} />;
}
createRoot(document.getElementById("root") as HTMLElement).render(<Entry />);
