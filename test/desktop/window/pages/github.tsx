// The test entry of the GitHub panel alone, with a stand-in for each thing a later part wires to it: a commit's card, an issue's and a pull
// request's, and the New issue window. It records what each was asked to open.
import "./problems.ts";
import { createRoot } from "react-dom/client";
import "../../../../desktop/pages/shared/tokens.css";
import "../../../../desktop/pages/shared/base.css";
import { inFrame } from "../../../../desktop/pages/composer/view/animation-frame.ts";
import { createComposers } from "../../../../desktop/pages/composer/view/composers.ts";
import { webField } from "../../../../desktop/pages/composer/view/web-field.ts";
import { mainExchange } from "../../../../desktop/pages/panels/exchange/exchange.ts";
import { createGithubModel } from "../../../../desktop/pages/panels/github/model.ts";
import { GithubPanel } from "../../../../desktop/pages/panels/github/panel.tsx";
import { showAppearance } from "../../../../desktop/pages/shared/theme.ts";
import { startShell } from "../../../../desktop/pages/shell/state.ts";

declare global {
  var __githubAsked: unknown[];
  var __show: (channel: string) => void;
}
globalThis.__githubAsked = [];

const { host, reading, link, layout } = startShell(window.host, showAppearance);
const exchange = mainExchange({ host, reading, link, githubPanel: () => true });
const model = createGithubModel(exchange);
const stores = { reading, link };
const composers = createComposers({
  host,
  frame: inFrame,
  field: webField,
  expand: () => {},
  world: () => {
    const { devices, channels } = link.get();
    return { reading: reading.snapshot().reading, devices, channels };
  },
  changes: (listener) => {
    const offReading = reading.subscribe(listener);
    const offLink = link.subscribe(listener);
    return () => {
      offReading();
      offLink();
    };
  },
});

const root = createRoot(document.getElementById("root") as HTMLElement);
globalThis.__show = (channel) =>
  root.render(
    <GithubPanel
      at={{
        channel,
        thread: undefined,
        selector: undefined,
        onClose: () => {},
        exchange,
        openFile: () => {},
      }}
      openCommit={(commit, list, place) =>
        globalThis.__githubAsked.push(["commit", commit.sha, list.repository, place])
      }
      openItem={(item, list, place, filter) =>
        globalThis.__githubAsked.push([
          "item",
          item,
          list.repository,
          place,
          ...(filter ? [filter] : []),
        ])
      }
      model={model}
      reading={reading}
      composers={composers}
      stores={stores}
      host={host}
      picks={layout.picks}
      newIssue={(place, repository) => globalThis.__githubAsked.push(["new", place, repository])}
    />,
  );
