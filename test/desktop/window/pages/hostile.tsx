// Hostile text through the renderer. `?renderer=safe` draws it as React does, as text nodes and
// attribute values; `?renderer=unsafe` makes the mistake the layers behind the renderer exist for
// (text into `innerHTML`), so that each layer is measured with the ones before it failed.
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { EVIL_FIELD, hostileTexts } from "./hostile-texts.ts";

declare global {
  var __pwn: (id: string) => void;
  var __result: unknown;
}

const query = new URLSearchParams(location.search);
const unsafe = query.get("renderer") === "unsafe";
const hits: string[] = [];
globalThis.__pwn = (id) => {
  hits.push(String(id));
};

const texts = [...hostileTexts(`http://127.0.0.1:${query.get("port")}`), EVIL_FIELD];
const content = document.getElementById("content") as HTMLElement;
let thrown = 0;
let firstError = "";
if (unsafe) {
  for (const text of texts) {
    try {
      const row = document.createElement("div");
      row.innerHTML = text;
      content.append(row);
    } catch (error) {
      thrown++;
      firstError ||= String(error).slice(0, 160);
    }
  }
} else {
  const rows = texts.map((text, n) => (
    <p key={`${n}-${text.length}`} title={text} data-who={text}>
      {text}
    </p>
  ));
  flushSync(() => createRoot(content).render(rows));
}

await new Promise((resolve) => setTimeout(resolve, 1500));
const count = (selector: string) => content.querySelectorAll(selector).length;
globalThis.__result = {
  texts: texts.length,
  rows: content.children.length,
  thrown,
  firstError,
  scriptRan: hits,
  // Every element a hostile text could have made, by what it is.
  elements: {
    script: count("script"),
    iframe: count("iframe"),
    img: count("img"),
    svg: count("svg"),
    a: count("a"),
    form: count("form"),
    style: count("style"),
    link: count("link"),
    meta: count("meta"),
    base: count("base"),
    object: count("object, embed"),
    input: count("input"),
    webview: count("webview"),
    template: count("template"),
    withHandler: [...content.querySelectorAll("*")].filter((node) =>
      node.getAttributeNames().some((name) => name.startsWith("on")),
    ).length,
  },
  // The text of every row, as written: React shows it as text, whatever it says.
  shownAsText: content.textContent?.includes("<script>__pwn") ?? false,
  location: location.href,
  baseUri: document.baseURI,
};
