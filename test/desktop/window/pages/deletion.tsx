// The deletion alerts over a real model, with a host that records what it is asked to delete and answers what the test says.
import "./problems.ts";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../../app/pages/shared/tokens.css";
import "../../../../app/pages/shared/fonts.css";
import "../../../../app/pages/shared/base.css";
import type { Sent } from "../../../../app/host-interface.ts";
import { DeletionAlerts } from "../../../../app/pages/shared/deletion/alerts.tsx";
import type { Ask } from "../../../../app/pages/shared/deletion/ask.ts";
import { createDeletions } from "../../../../app/pages/shared/deletion/deletions.ts";

declare global {
  /** What the next deletions are answered with. */
  var answerWith: (sent: Sent) => void;
  /** The name of the one message of each deletion the host was asked, in order. */
  var asked: () => string[];
  /** Opens the question about the message named `name`, as a menu that answers does. */
  var askAbout: (name: string) => void;
  /** `Delete` of a question that is not on screen: its answer comes after what the test does next in the same turn. */
  var deleteUnseen: (name: string) => void;
  /** The failure the model holds, shown or not. */
  var failure: () => string | null;
}

const channel = "01".repeat(32);
const ask = (name: string): Ask => ({
  subject: "message",
  channel,
  targets: [{ device: "02".repeat(32), name }],
  working: false,
});

const names: string[] = [];
let answer: Sent = { is: "queued", name: "00".repeat(16) };
const deletions = createDeletions({
  host: {
    deleteMessages: async ({ targets }) => {
      names.push(...targets.map((target) => target.name));
      return answer;
    },
    deleteChannel: async () => answer,
  },
  loadThread: async () => true,
});

globalThis.answerWith = (sent) => {
  answer = sent;
};
globalThis.asked = () => names;
globalThis.askAbout = (name) => deletions.request(ask(name));
globalThis.deleteUnseen = (name) => deletions.confirm(ask(name));
globalThis.failure = () => deletions.snapshot().failure ?? null;

const root = document.getElementById("root") as HTMLElement;
flushSync(() =>
  createRoot(root).render(
    <>
      <button type="button" id="opener" onClick={() => deletions.request(ask("first"))}>
        Delete…
      </button>
      <DeletionAlerts deletions={deletions} />
    </>,
  ),
);
document.documentElement.dataset.ready = "true";
