// The test entry of the GitHub panel alone, with a stand-in for each thing a later part wires to it: a commit's card, an issue's and a pull
// request's, and the New issue window. It records what each was asked to open.
import "./problems.ts";
import { createRoot } from "react-dom/client";
import "../../../../app/pages/shared/tokens.css";
import "../../../../app/pages/shared/fonts.css";
import "../../../../app/pages/shared/base.css";
import { inFrame } from "../../../../app/pages/composer/view/animation-frame.ts";
import { createComposers } from "../../../../app/pages/composer/view/composers.ts";
import { webField } from "../../../../app/pages/composer/view/web-field.ts";
import { mainExchange } from "../../../../app/pages/panels/exchange/exchange.ts";
import { createGithubModel } from "../../../../app/pages/panels/github/model.ts";
import { GithubPanel } from "../../../../app/pages/panels/github/panel.tsx";
import { TextHost, withTables } from "../../../../app/pages/shared/markdown/host.ts";
import { showAppearance } from "../../../../app/pages/shared/theme.ts";
import { startShell } from "../../../../app/pages/shell/state.ts";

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
const texts = withTables(window.host);
globalThis.__show = (channel) =>
  root.render(
    <TextHost value={texts}>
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
      />
    </TextHost>,
  );
