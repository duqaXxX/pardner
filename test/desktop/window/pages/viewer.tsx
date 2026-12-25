// The test entry of the file viewer: the app's own shell, with a stand-in in place of the Files panel that hands the test the viewer's
// opener, which the file cards and the call paths of a later unit use, and a stand-in GitHub card the test raises.
import "./problems.ts";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import "../../../../app/pages/shared/tokens.css";
import "../../../../app/pages/shared/fonts.css";
import "../../../../app/pages/shared/base.css";
import type { PanelAt, SideSlots } from "../../../../app/pages/panels/column/column.tsx";
import { PanelHead } from "../../../../app/pages/panels/column/head.tsx";
import type { ViewerTarget } from "../../../../app/pages/panels/viewer/model.ts";
import { TextHost, withTables } from "../../../../app/pages/shared/markdown/host.ts";
import { showAppearance } from "../../../../app/pages/shared/theme.ts";
import { App } from "../../../../app/pages/shell/app.tsx";
import { startShell } from "../../../../app/pages/shell/state.ts";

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
const texts = withTables(window.host);
function Entry() {
  const [up, setUp] = useState(false);
  globalThis.__card = setUp;
  const card = up && <div className="stand-card">a GitHub card</div>;
  return (
    <TextHost value={texts}>
      <App shell={shell} slots={{ ...slots, card }} />
    </TextHost>
  );
}
createRoot(document.getElementById("root") as HTMLElement).render(<Entry />);
