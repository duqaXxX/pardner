// The sample page of the page test driver: it asks the host for the app's name, counts clicks,
// echoes what is typed, notes each key it sees and shows the preferences it is told of. It knows
// `host` only, as every page does.
import type { HostApi } from "../../../../desktop/host-interface.ts";

declare const host: HostApi;
const byId = (id: string) => document.getElementById(id) as HTMLElement;

host.appInfo().then(
  (info) => {
    byId("title").textContent = info.name;
  },
  (error: Error) => {
    byId("title").textContent = `error: ${error.message}`;
  },
);

let count = 0;
byId("more").addEventListener("click", (event) => {
  byId("count").textContent = String(++count);
  byId("more").dataset.trusted = String(event.isTrusted);
  void host.setPrefs({ notifyDone: count % 2 === 1 });
});
const field = byId("name") as HTMLInputElement;
field.addEventListener("input", () => {
  byId("echo").textContent = field.value;
});
field.addEventListener("keydown", (event) => {
  field.dataset.keys = `${field.dataset.keys ?? ""}${event.key};`;
});
host.onPrefs((prefs) => {
  document.body.dataset.appearance = prefs.appearance;
});
