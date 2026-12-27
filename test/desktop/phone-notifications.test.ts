/**
 * The phone's main half and iOS's notifications (iPhone push design 4) over the stand-in shell: what iOS said last is given to
 * every person's link at each change and each fork, and iOS's request is made once a person is paired.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToLink } from "../../app/link-wire.ts";
import type { AppNotifications } from "../../app/main/host.ts";
import { phoneShell, twoOnPhone } from "../support/phone-shell.ts";
import { tick } from "../support/tick.ts";

const TOKEN = new Uint8Array(32).fill(5);
const APP = { environment: "sandbox", topic: "io.example.app.dev" } as const;
const allowed = (token?: Uint8Array): AppNotifications => ({
  is: "allowed",
  ...APP,
  ...(token && { token }),
});
const REGISTERED = { registration: { token: TOKEN, ...APP } };
const PAIRED = { is: "event", event: "link:phase", payload: { is: "paired" } } as const;

/** What a link was given by `push:register`, in order. */
const given = (link: { posted: ToLink[] }) =>
  link.posted.flatMap((m) =>
    m.is === "call" && m.channel === "push:register" ? [m.argument] : [],
  );

/** A person added by the page: their link, forked at the switch to them. */
async function adding(phone: ReturnType<typeof phoneShell>) {
  const answer = phone.request("persons:add");
  await tick();
  phone.page().loaded(phone.renewed());
  await answer;
  const added = phone.links.at(-1);
  assert.ok(added);
  return added;
}

test("every link is given the registration at each change, and nothing while the token is not known", async () => {
  const { phone, inUse, other } = await twoOnPhone();
  phone.notified(allowed());
  assert.deepEqual([given(inUse), given(other)], [[], []]);
  phone.notified(allowed(TOKEN));
  phone.notified(allowed(TOKEN.slice()));
  assert.deepEqual([given(inUse), given(other)], [[REGISTERED], [REGISTERED]]);
  // Refused in iOS: the registration is taken back.
  phone.notified({ is: "refused" });
  assert.deepEqual(given(other), [REGISTERED, { registration: undefined }]);
  // Allowed again, the token not back yet: nothing is removed, also from a link forked then.
  phone.notified(allowed());
  assert.equal(given(inUse).length, 2);
  const added = await adding(phone);
  assert.deepEqual(given(added), []);
});

test("iOS is asked once a person is paired, while it has not been answered", async () => {
  const phone = phoneShell();
  phone.open();
  phone.notified({ is: "not-asked" });
  assert.equal(phone.asked(), 0, "no person is paired");
  phone.links[0]?.say(PAIRED);
  await tick();
  assert.equal(phone.asked(), 1);
  // The app is active again and iOS was not answered, as after a request made while it was not.
  phone.notified({ is: "not-asked" });
  assert.equal(phone.asked(), 2);
  for (const answer of [{ is: "refused" }, allowed()] as const) {
    phone.notified(answer);
    phone.links[0]?.say(PAIRED);
    await tick();
  }
  assert.equal(phone.asked(), 2);
});

test("a link forked later, or again after its process ended, is given what iOS said last", async () => {
  const phone = phoneShell();
  phone.open();
  phone.notified(allowed(TOKEN));
  const added = await adding(phone);
  assert.deepEqual(given(added), [REGISTERED]);
  added.exit();
  await phone.request("pairing:retry");
  const again = phone.links[2];
  assert.ok(again, "the link was not forked again");
  assert.deepEqual(given(again), [REGISTERED]);
});

test("a link forked again while its person is being removed is given nothing", async () => {
  const { phone, disk, other } = await twoOnPhone();
  phone.notified(allowed(TOKEN));
  const restarts: (() => void)[] = [];
  const timer = phone.host.timer;
  phone.host.timer = (ms, fire) => {
    if (ms === 0) return timer(ms, fire);
    restarts.push(fire);
    return () => {};
  };
  other.exit();
  const restart = restarts.at(-1);
  assert.ok(restart, "no restart waits");
  const write = disk.writeAtomic;
  // The restart comes once the removal is written down, before the half is ended.
  disk.writeAtomic = (path, bytes, options) => {
    const answer = write(path, bytes, options);
    if (new TextDecoder().decode(bytes).includes('"removing":["2"]')) {
      disk.writeAtomic = write;
      restart();
    }
    return answer;
  };
  assert.equal((await phone.request("persons:remove", { person: "2" })).is, "ok");
  const again = phone.links[2];
  assert.ok(again, "the link was not forked again");
  assert.equal(again.data, "/data/persons/2");
  assert.deepEqual(given(again), []);
});
