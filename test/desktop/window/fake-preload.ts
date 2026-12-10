// The preload of a page test's window (design 6): `window.host` is the fake host, which the driver
// in the main process steers. Built to CommonJS by `fakePreload()` of `page-driver.ts`, as the
// product's preload is.
import { contextBridge, ipcRenderer } from "electron";
import { type Emitted, type Fixtures, fakeHost, type PageWindow } from "../fake-host.ts";

const setup = ipcRenderer.sendSync("driver:fixtures") as { fixtures: Fixtures; window: PageWindow };
const fake = fakeHost(setup.fixtures, setup.window);

// An operation is answered once the page has it, so that the driver knows what the page has seen.
ipcRenderer.on("driver:op", (_event, id: number, op: string, data: unknown) => {
  if (op === "set") fake.set(data as Fixtures);
  if (op === "emit") {
    const { event, payload } = data as { event: Emitted; payload: never };
    fake.emit(event, payload);
  }
  ipcRenderer.send("driver:done", id, op === "calls" ? fake.calls : null);
});

// `sendInputEvent` returns before the page has the event: the driver waits for these. Added by the
// preload, so first on `window`, where no listener of the page can stop an event before it.
// This file is typed without the DOM's names, as the main process's are.
const page = globalThis as unknown as {
  addEventListener(
    type: string,
    listener: (event: { isTrusted: boolean }) => void,
    options: object,
  ): void;
};
for (const type of ["keydown", "keyup", "pointerdown", "pointerup", "pointermove", "wheel"])
  page.addEventListener(
    type,
    // Not what a case dispatches itself.
    (event) => event.isTrusted && ipcRenderer.send("driver:input", type),
    { capture: true, passive: true },
  );

contextBridge.exposeInMainWorld("host", fake.host);
