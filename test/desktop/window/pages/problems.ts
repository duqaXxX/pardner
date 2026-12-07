// What a page under the content policy must never do, written down where the test can read it:
// a console error or warning, an uncaught error, a request or style the policy blocked, a resource that
// failed to load. Imported first by an entry, so that it sees everything the modules after it do.
declare global {
  var __problems: string[];
  var __pwn: (id: string) => void;
  var __hits: string[];
}

globalThis.__problems = [];
globalThis.__hits = [];
globalThis.__pwn = (id) => {
  globalThis.__hits.push(String(id));
};
const note = (what: string) => globalThis.__problems.push(what);

for (const level of ["error", "warn"] as const) {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    note(`console.${level}: ${args.map(String).join(" ")}`);
    original(...args);
  };
}
// Capture phase: a resource that fails to load does not bubble its `error`.
window.addEventListener(
  "error",
  (event) => note(`error: ${event.message || String(event.target)}`),
  true,
);
window.addEventListener("unhandledrejection", (event) =>
  note(`rejection: ${String(event.reason)}`),
);
document.addEventListener("securitypolicyviolation", (event) =>
  note(`blocked: ${event.violatedDirective} ${event.blockedURI}`),
);
