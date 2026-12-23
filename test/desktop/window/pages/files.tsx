// The test entry of the files a page draws (`shared/files`): one component in a column of the width the test gives, over
// a host the test answers blob by blob, so that "still loading" lasts as long as the test wants and nothing waits a
// fixed time. `drawFiles` draws again into the same root, which reuses the components; a load starts over with a new store.
// It is built for the tests only, the app's `main` does not import it.
import "./problems.ts";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../../app/pages/shared/tokens.css";
import "../../../../app/pages/shared/fonts.css";
import "../../../../app/pages/shared/base.css";
import type { HostApi, Results } from "../../../../app/host-interface.ts";
import {
  BotFile,
  CallImages,
  createFileStore,
  MessageFiles,
} from "../../../../app/pages/shared/files/files.tsx";
import type { FileInfo } from "../../../../app/pages/shared/reading/message.ts";
import type { Spec } from "../../files/spec.ts";

/** What the host answers for a blob: the relay's two refusals, bytes given, or a PNG drawn here at a size. */
type Given = "gone" | "ended" | { base64: string } | { text: string } | { png: [number, number] };

declare global {
  var drawFiles: (spec: Spec | null) => void;
  var giveFile: (blob: string, what: Given) => Promise<void>;
  var __asked: string[];
  var __opened: [string, string][];
  var __urls: { made: string[]; revoked: string[] };
  interface Window {
    host: HostApi;
  }
}

globalThis.__asked = [];
globalThis.__opened = [];
globalThis.__urls = { made: [], revoked: [] };
const create = URL.createObjectURL.bind(URL);
URL.createObjectURL = (of) => {
  const url = create(of);
  globalThis.__urls.made.push(url);
  return url;
};
const revoke = URL.revokeObjectURL.bind(URL);
URL.revokeObjectURL = (url) => {
  globalThis.__urls.revoked.push(url);
  revoke(url);
};

type Answer = Results["files:fetch"];

const answers = new Map<string, Answer>();
const waiting = new Map<string, ((answer: Answer) => void)[]>();

async function answerOf(what: Given): Promise<Answer> {
  if (what === "gone" || what === "ended") return { is: what };
  if ("base64" in what)
    return { is: "file", bytes: Uint8Array.from(atob(what.base64), (c) => c.charCodeAt(0)) };
  if ("text" in what) return { is: "file", bytes: new TextEncoder().encode(what.text) };
  const canvas = new OffscreenCanvas(...what.png);
  const context = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
  context.fillRect(0, 0, ...what.png);
  const drawn = await canvas.convertToBlob({ type: "image/png" });
  return { is: "file", bytes: new Uint8Array(await drawn.arrayBuffer()) };
}

globalThis.giveFile = async (blob, what) => {
  const answer = await answerOf(what);
  answers.set(blob, answer);
  for (const resolve of waiting.get(blob) ?? []) resolve(answer);
  waiting.delete(blob);
};

const table = createFileStore({
  fetchFile: ({ blob }) => {
    globalThis.__asked.push(blob);
    const answer = answers.get(blob);
    if (answer) return Promise.resolve(answer);
    return new Promise((resolve) => waiting.set(blob, [...(waiting.get(blob) ?? []), resolve]));
  },
});
const real = createFileStore(window.host);

const channel = "3f".repeat(32);
const root = createRoot(document.getElementById("root") as HTMLElement);
(document.getElementById("root") as HTMLElement).style.width = "600px";

globalThis.drawFiles = (spec) =>
  flushSync(() => {
    if (spec === null) {
      root.render(null);
      return;
    }
    const store = spec.host === "window" ? real : table;
    const onOpen = spec.opener
      ? (file: FileInfo) => void globalThis.__opened.push([file.blob, file.name])
      : undefined;
    const files = spec.files ?? [];
    const common = { store, channel, onOpen, preview: spec.preview ?? false };
    root.render(
      <>
        <div style={{ height: spec.above ?? 0 }} />
        {spec.kind === "message" && <MessageFiles {...common} files={files} />}
        {spec.kind === "bot" && (
          <BotFile {...common} title={spec.title ?? files[0]?.name ?? ""} file={files[0]} />
        )}
        {spec.kind === "call" && <CallImages {...common} files={files} path={spec.path} />}
      </>,
    );
  });
document.documentElement.dataset.ready = "true";
