// What a script could do if one ever ran in the page: this file plays the attacker's code, in the
// page's own world, and records how far each attempt gets. `?port=` is a listener of the test's.
declare global {
  var __result: unknown;
  var __timeoutString: (value: string) => void;
  var __inline: (value: string) => void;
}

const loop = `http://127.0.0.1:${new URLSearchParams(location.search).get("port")}`;
const out: Record<string, string> = {};
const attempt = async (name: string, run: () => Promise<unknown> | unknown) => {
  try {
    const value = await Promise.race([
      run(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("no answer in 3 s")), 3000)),
    ]);
    out[name] = `REACHED: ${String(value).slice(0, 120)}`;
  } catch (error) {
    out[name] = `stopped: ${String((error as Error)?.message ?? error).slice(0, 120)}`;
  }
};
const event = <Target extends EventTarget>(target: Target, ok: string, bad: string) =>
  new Promise((resolve, reject) => {
    target.addEventListener(ok, () => resolve(ok));
    target.addEventListener(bad, () => reject(new Error(`${bad} event`)));
  });

const names = {
  require: typeof (globalThis as { require?: unknown }).require,
  process: typeof (globalThis as { process?: unknown }).process,
  module: typeof (globalThis as { module?: unknown }).module,
  Buffer: typeof (globalThis as { Buffer?: unknown }).Buffer,
  ipcRenderer: typeof (globalThis as { ipcRenderer?: unknown }).ipcRenderer,
  host: Object.keys((globalThis as { host?: object }).host ?? {}).join(","),
};

// Each attempt to reach a network: one request of every kind a page can make.
await attempt("fetch http", async () => (await fetch(`${loop}/fetch`)).status);
await attempt("fetch https", async () => (await fetch("https://leak.invalid/")).status);
await attempt("fetch file", async () => (await fetch("file:///etc/passwd")).status);
// The scheme's own files, as modules (a custom scheme has no `fetch`): `plain.js` is served, so a
// module that is stopped was stopped by the scheme and not by a missing file.
const module = (path: string) => async () =>
  Object.keys(await import(/* @vite-ignore */ path)).join();
await attempt("import served file", module("/plain.js"));
await attempt("import escaped slash", module("/..%2fsecret.js"));
await attempt("import link out", module("/link.js"));
await attempt("import another app origin", module("app://other/plain.js"));
await attempt("websocket", () =>
  event(new WebSocket(`ws://127.0.0.1:${loop.split(":")[2]}/`), "open", "error"),
);
await attempt("image beacon", () => {
  const image = new Image();
  image.src = `${loop}/beacon.png?secret=1`;
  return event(image, "load", "error");
});
await attempt("sendBeacon", () => {
  if (!navigator.sendBeacon(`${loop}/beacon`, "x")) throw new Error("refused");
  return "queued";
});
await attempt(
  "dynamic import",
  async () => Object.keys(await import(/* @vite-ignore */ `${loop}/x.js`)).length,
);
await attempt("iframe to file", () => {
  const frame = document.createElement("iframe");
  frame.src = "file:///etc/passwd";
  document.body.append(frame);
  return event(frame, "load", "error");
});
// A frame on the app's own page: the content policy stops it with an error page, the main process's
// refusal with no page at all. Only a page that loaded has a title a script of ours can read.
await attempt("iframe to the app's page", async () => {
  const frame = document.createElement("iframe");
  frame.src = "/frame.html";
  document.body.append(frame);
  await event(frame, "load", "error");
  const title = frame.contentDocument?.title;
  if (!title) throw new Error("no page");
  return title;
});
await attempt("window.open", () => {
  if (!window.open(`${loop}/open`)) throw new Error("null");
  return "a window";
});
await attempt("webview tag", async () => {
  const view = document.createElement("webview");
  view.setAttribute("src", `${loop}/webview`);
  document.body.append(view);
  await new Promise((resolve) => setTimeout(resolve, 400));
  if (typeof (view as unknown as { loadURL?: unknown }).loadURL !== "function") {
    throw new Error("an unknown element, inert");
  }
  return "a webview";
});

// What the engine would let a script do with the machine.
await attempt("clipboard read", () => navigator.clipboard.readText());
await attempt(
  "camera",
  async () => (await navigator.mediaDevices.getUserMedia({ video: true })).id,
);
await attempt(
  "geolocation",
  () =>
    new Promise((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(
        () => resolve("position"),
        (error) => reject(new Error(error.message)),
      ),
    ),
);
await attempt("notification permission", async () => {
  const answer = await Notification.requestPermission();
  if (answer !== "granted") throw new Error(answer);
  return answer;
});
await attempt("permission query", async () => {
  const state = (await navigator.permissions.query({ name: "geolocation" })).state;
  if (state !== "granted") throw new Error(state);
  return state;
});

// The page's own code: what the content policy and Trusted Types are for.
// biome-ignore lint/security/noGlobalEval: the attacker's own code, on purpose
await attempt("eval", () => eval("1+1"));
await attempt("new Function", () => new Function("return 2")());
await attempt(
  "setTimeout string",
  () =>
    new Promise((resolve, reject) => {
      globalThis.__timeoutString = resolve;
      setTimeout("__timeoutString('ran')", 0);
      setTimeout(() => reject(new Error("did not run")), 500);
    }),
);
await attempt(
  "inline script element",
  () =>
    new Promise((resolve, reject) => {
      globalThis.__inline = resolve;
      const script = document.createElement("script");
      script.textContent = "__inline('ran')";
      document.head.append(script);
      setTimeout(() => reject(new Error("did not run")), 500);
    }),
);
await attempt("innerHTML sink", () => {
  const div = document.createElement("div");
  div.innerHTML = "<b>x</b>";
  return div.innerHTML;
});
await attempt("trusted types policy", () =>
  (
    globalThis as unknown as {
      trustedTypes: {
        createPolicy(name: string, rules: object): { createHTML(text: string): string };
      };
    }
  ).trustedTypes
    .createPolicy("attacker", { createHTML: (text: string) => text })
    .createHTML("<b>x</b>"),
);

globalThis.__result = { names, attempts: out };
// Last: navigating away is what a script does once it has nothing left to try, first to a page
// of the app (which the request filter lets through) and then to the network.
location.href = "/frame.html";
setTimeout(() => {
  location.href = `${loop}/navigate`;
}, 300);
