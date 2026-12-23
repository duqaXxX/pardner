/**
 * The phone page's `window.host` (iPhone app design, M4): one method per request and per event of the
 * window kind `phone`, over the shell's one handler, to the main half as the shell gives it a request.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decode, encode } from "../../app/codec.ts";
import { EVENT_METHODS, type HostApi, REQUESTS, WINDOWS } from "../../app/host-interface.ts";
import { installHost, type Posted } from "../../app/pages/phone/host.ts";
import { phoneShell } from "../support/phone-shell.ts";
import { OTHER } from "./good-arguments.ts";

type Page = { host: HostApi; hostEvent(event: string, text: string): void };

function installed(post: (message: Posted) => Promise<string> = async () => encode(undefined)) {
  const target = {} as Page;
  const posted: Posted[] = [];
  installHost(target, (message) => {
    posted.push(message);
    return post(message);
  });
  return { target, posted };
}

test("window.host has a method for each request and event of the kind phone, and nothing else", () => {
  const { target } = installed();
  const names = [
    ...WINDOWS.phone.may.map((channel) => REQUESTS[channel].as),
    ...WINDOWS.phone.hears.map((event) => EVENT_METHODS[event]),
  ];
  assert.deepEqual(Object.keys(target.host).sort(), names.sort());
  assert.ok(Object.isFrozen(target.host));
  for (const name of ["host", "hostEvent"] as const) {
    const property = Object.getOwnPropertyDescriptor(target, name);
    assert.equal(property?.writable, false, name);
    assert.equal(property?.configurable, false, name);
  }
});

test("a request posts its channel and its arguments as the codec's text, and answers the decoded value", async () => {
  const bytes = new Uint8Array([0, 255]);
  const { target, posted } = installed(async () => encode({ is: "file", bytes }));
  assert.deepEqual(await target.host.fetchFile({ channel: OTHER, blob: OTHER }), {
    is: "file",
    bytes,
  });
  await target.host.appInfo();
  assert.deepEqual(
    posted.map(({ channel, args }) => [channel, decode(args)]),
    [
      ["files:fetch", [{ channel: OTHER, blob: OTHER }]],
      ["app:info", []],
    ],
  );
});

test("a refusal rejects the request, and so does an argument the codec does not carry", async () => {
  const { target, posted } = installed(async () => {
    throw new Error("refused: app:info (wrong sender)");
  });
  await assert.rejects(target.host.appInfo(), /wrong sender/);
  const cyclic: Record<string, unknown> = {};
  cyclic.url = cyclic;
  await assert.rejects(target.host.openLink(cyclic as never), Error);
  assert.equal(posted.length, 1, "nothing is posted for it");
});

test("an event reaches each listener of it, decoded, until the listener is removed", () => {
  const { target } = installed();
  const heard: unknown[] = [];
  const listener = (payload: unknown) => heard.push(payload);
  const off = target.host.onLight(listener);
  const again = target.host.onLight(listener);
  target.host.onPhase((phase) => heard.push(phase));
  target.hostEvent("link:light", encode("connected"));
  assert.deepEqual(heard, ["connected", "connected"]);
  off();
  off();
  heard.length = 0;
  target.hostEvent("link:light", encode("off"));
  assert.deepEqual(heard, ["off"], "one of the two is left");
  again();
  heard.length = 0;
  target.hostEvent("link:light", encode("off"));
  target.hostEvent("link:gate", encode({}));
  target.hostEvent("constructor", encode({}));
  assert.deepEqual(heard, []);
});

test("the page's requests reach the main half, and its events come back to the page", async () => {
  const phone = phoneShell();
  const view = phone.open();
  const { target } = installed(async ({ channel, args }) => {
    const answer = await new Promise<{ is: string; text?: string; message?: string }>((reply) =>
      phone.page().request({ view, origin: "app://phone" }, channel, args, reply),
    );
    if (answer.is !== "ok") throw new Error(answer.message);
    return answer.text ?? "";
  });
  const heard: unknown[] = [];
  target.host.onPrefs((prefs) => heard.push(prefs.lastChannel));
  await target.host.setPrefs({ lastChannel: OTHER });
  assert.equal((await target.host.prefs()).lastChannel, OTHER);
  for (const { event, payload } of phone.sent) target.hostEvent(event, encode(payload));
  assert.deepEqual(heard, [OTHER]);
});
