// The preload of a page test's window (design 6): `window.host` is the fake host, which the driver
// in the main process steers. Built to CommonJS by `fakePreload()` of `page-driver.ts`, as the
// product's preload is.
import { contextBridge, ipcRenderer } from "electron";
import { type Emitted, type Fixtures, fakeHost, type PageWindow } from "../fake-host.ts";

const setup = ipcRenderer.sendSync("driver:fixtures") as { fixtures: Fixtures; window: PageWindow };
const fake = fakeHost(setup.fixtures, setup.window);

// A held method answers only at its release, so that a case can look at the page while its answer is pending. A print also keeps
// what the document held when it was asked: only here are the call and the document seen at one moment.
const held = new Map((setup.window.held ?? []).map((name) => [name, [] as (() => void)[]]));
const methods = fake.host as unknown as Record<string, (...args: unknown[]) => unknown>;
const shown = globalThis as unknown as { document: { documentElement: { outerHTML: string } } };
for (const [name, method] of Object.entries(methods))
  methods[name] = (...args) => {
    const answer = method(...args);
    if (name === "printWindow")
      Object.assign(fake.calls.at(-1) as object, {
        document: shown.document.documentElement.outerHTML,
      });
    const waiting = held.get(name);
    return waiting
      ? new Promise<void>((resolve) => waiting.push(resolve)).then(() => answer)
      : answer;
  };

// This file is typed without the DOM's names, as the main process's are.
const page = globalThis as unknown as {
  addEventListener(
    type: string,
    listener: (event: { isTrusted: boolean }) => void,
    options: object,
  ): void;
  requestAnimationFrame(run: () => void): void;
};

// An operation is answered once the page has it, so that the driver knows what the page has seen.
ipcRenderer.on("driver:op", (_event, id: number, op: string, data: unknown) => {
  // What follows an input: the page's animation frame callbacks have run in this frame, and a timer queued in it runs after those the
  // page's listeners set with no delay. The preload's own timers, which no page replaces.
  if (op === "settle")
    return void page.requestAnimationFrame(() =>
      setTimeout(() => ipcRenderer.send("driver:done", id, null)),
    );
  if (op === "set") fake.set(data as Fixtures);
  if (op === "hold") held.set(data as string, []);
  if (op === "release") {
    for (const release of held.get(data as string) ?? []) release();
    held.delete(data as string);
  }
  if (op === "emit") {
    const { event, payload } = data as { event: Emitted; payload: never };
    fake.emit(event, payload);
  }
  ipcRenderer.send("driver:done", id, op === "calls" ? fake.calls : null);
});

// `sendInputEvent` returns before the page has the event: the driver waits for these. Added by the
// preload, so first on `window`, where no listener of the page can stop an event before it.
for (const type of [
  "keydown",
  "keyup",
  "pointerdown",
  "pointerup",
  "pointermove",
  "wheel",
  "resize",
])
  page.addEventListener(
    type,
    // Not what a case dispatches itself.
    (event) => event.isTrusted && ipcRenderer.send("driver:input", type),
    { capture: true, passive: true },
  );

contextBridge.exposeInMainWorld("host", fake.host);
