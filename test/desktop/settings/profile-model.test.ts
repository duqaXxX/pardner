/**
 * The Profile pane's state, over calls the test records and answers (the pane's
 * cases). What belongs to a closed window or an ended pairing has no case here: the main
 * process destroys the Settings window then, and its page with it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Sent } from "../../../app/host-interface.ts";
import type { Made, PictureSource } from "../../../app/pages/settings/picture.ts";
import {
  createProfileModel,
  notice,
  type Patch,
  picturesShown,
} from "../../../app/pages/settings/profile-model.ts";
import type { ShownProfile } from "../../../app/pages/shared/reading/reading.ts";

const A = new Uint8Array([1, 2]);
const B = new Uint8Array([3, 4, 5]);
const copy = (bytes: Uint8Array) => new Uint8Array(bytes);
const QUEUED: Sent = { is: "queued", name: "01".repeat(16) };
const refused = (why: string): Sent => ({ is: "refused", why });

const NOT_SAVED = "Pardner could not store your profile on this Mac.";
const NOT_CONNECTED = "Pardner is not connected. Try again in a moment.";
const NOT_READY = "Pardner is still reading your devices. Try again in a moment.";
const FAILED = "Pardner could not do this. Try again.";
const BAD_NAME = "Pardner could not save your profile: check your name and try again.";
const BAD_PICTURE = "This file is not a picture Pardner can use.";
const OTHER = "Pardner could not save your profile. Try again in a moment.";
const NAME_RULE = "Use up to 64 characters, with no hidden characters and no @.";

// `null`: a person with no profile yet, who has no name.
const standing = (name: string | null = "Ada", more: Partial<ShownProfile> = {}): ShownProfile => ({
  ...(name !== null && { name }),
  current: true,
  behind: false,
  base: true,
  ...more,
});
const noBase = standing(null, { base: false });

/** A promise and what ends it. */
function gate<T>() {
  let open = (_: T) => {};
  const promise = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}
/** Every answer already given has been taken. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

function rig(first: ShownProfile = standing()) {
  const patches: Patch[] = [];
  const checked: string[] = [];
  const calls = {
    shown: first,
    answer: (_: Patch): Sent | Promise<Sent> => QUEUED,
    fits: true,
    made: (_: PictureSource): Made | Promise<Made> => ({ bytes: copy(A) }),
    person: async (): Promise<string | undefined> => "ab".repeat(32),
  };
  const model = createProfileModel({
    shown: () => calls.shown,
    write: async (patch) => {
      patches.push(patch);
      return calls.answer(patch);
    },
    fits: async (name) => {
      checked.push(name);
      return calls.fits;
    },
    person: () => calls.person(),
    picture: async (source) => calls.made(source),
  });
  const source: PictureSource = { size: 1, read: async () => A };
  return {
    model,
    patches,
    checked,
    calls,
    /** The `profile-write` effect that shows `shown`. */
    written(shown: ShownProfile) {
      calls.shown = shown;
      model.written();
    },
    async choose(bytes: Uint8Array) {
      calls.made = () => ({ bytes: copy(bytes) });
      await model.choose(source);
      await settled();
    },
    /** A trigger of the name's commit, with its answer taken. */
    async commit() {
      model.commitName();
      await settled();
    },
    source,
    state: () => model.get(),
  };
}

test("the field shows the shown name until edited, and an edit stays over a rename elsewhere", async () => {
  const r = rig(standing(null));
  assert.equal(r.state().edited, undefined);
  r.model.type("Ada L");
  r.calls.shown = standing("Grace");
  assert.equal(r.state().edited, "Ada L");
});

test("the lines the device state gives", () => {
  assert.equal(notice(standing("Ada", { current: false }), "connected"), "Reading your profile…");
  assert.equal(
    notice(standing("Ada", { current: false, behind: true }), "connected"),
    "Your profile from your other devices is still being read.",
  );
  assert.equal(notice(standing(), "connected"), undefined);
  assert.equal(
    notice(standing("Ada", { current: false }), "unreached"),
    "Not connected. Your profile can be changed once connected.",
  );
  assert.equal(notice(standing(), "unreached"), undefined, "a profile that is current");
});

test("the mark shows the chosen picture, then the profile's, and none once removed", async () => {
  const r = rig();
  assert.deepEqual(picturesShown(r.state(), standing()), []);
  assert.deepEqual(picturesShown(r.state(), standing("Ada", { icon: A })), [A]);
  r.calls.shown = standing("Ada", { icon: A });
  r.model.removePicture();
  assert.deepEqual(picturesShown(r.state(), r.calls.shown), []);
  r.calls.shown = standing();
  await r.choose(B);
  assert.deepEqual(picturesShown(r.state(), r.calls.shown), [B]);
});

test("a name is sent alone, in the same turn as its trigger, trimmed", async () => {
  const r = rig();
  r.model.type("  Grace \n");
  r.model.commitName();
  assert.deepEqual(
    r.patches,
    [{ name: "Grace" }],
    "posted at once: a closing window waits for nothing",
  );
  await settled();
  assert.equal(r.state().problem, undefined);
  assert.equal(r.state().edited, "  Grace \n", "the edit stays until the effect shows it saved");
});

test("a trigger with nothing typed sends nothing, and two in one turn send once", () => {
  const r = rig();
  r.model.commitName();
  assert.deepEqual(r.patches, []);
  r.model.type("Grace");
  // Return, then the window closing before any answer.
  r.model.commitName();
  r.model.commitName();
  assert.deepEqual(r.patches, [{ name: "Grace" }]);
});

test("an edit equal to the standing name, or empty, is dropped", async () => {
  const r = rig();
  for (const typed of [" Ada ", "   ", ""]) {
    r.model.type(typed);
    await r.commit();
    assert.equal(r.state().edited, undefined, JSON.stringify(typed));
  }
  await r.commit();
  assert.deepEqual(r.patches, []);
});

test("nothing is committed while the device is not current, and the next trigger on a current one commits", async () => {
  const r = rig(standing("Ada", { current: false }));
  r.model.type("Grace");
  await r.commit();
  assert.deepEqual(r.patches, []);
  assert.equal(r.state().edited, "Grace");
  r.calls.shown = standing();
  await r.commit();
  assert.deepEqual(r.patches, [{ name: "Grace" }]);
});

test("a name the protocol refuses says why, keeps the edit and can be sent again", async () => {
  const r = rig();
  r.calls.answer = () => refused("bad-input");
  r.calls.fits = false;
  r.model.type("bad @name");
  await r.commit();
  assert.equal(r.state().problem, NAME_RULE);
  assert.equal(r.state().edited, "bad @name");
  await r.commit();
  assert.deepEqual(r.checked, ["bad @name", "bad @name"]);
  assert.equal(r.patches.length, 2);
  r.calls.answer = () => QUEUED;
  r.model.type("bad name");
  await r.commit();
  assert.equal(r.state().problem, undefined);
});

test("a name of more than 64 code points is not sent, and says the same", async () => {
  const r = rig();
  r.model.type("\u{1F600}".repeat(65));
  await r.commit();
  assert.deepEqual(r.patches, []);
  assert.equal(r.state().problem, NAME_RULE);
  r.model.type("\u{1F600}".repeat(64));
  await r.commit();
  assert.equal(r.patches.length, 1);
  assert.equal(r.state().problem, undefined);
});

test("each refusal says something plain, keeps the name and frees it for the next trigger", async () => {
  for (const [answer, line] of [
    [refused("bad-input"), BAD_NAME],
    [refused("not-ready"), NOT_READY],
    [refused("something-new"), OTHER],
    [{ is: "not-saved" } as Sent, NOT_SAVED],
    [{ is: "ended" } as Sent, NOT_CONNECTED],
  ] as const) {
    const r = rig();
    r.calls.answer = () => answer;
    r.model.type("Grace");
    await r.commit();
    assert.equal(r.state().problem, line);
    assert.equal(r.state().edited, "Grace");
    await r.commit();
    assert.equal(r.patches.length, 2, line);
  }
});

test("a request that fails says so, keeps the edit and frees it", async () => {
  const r = rig();
  r.calls.answer = () => Promise.reject(new Error("refused: profile:set (wrong shape)"));
  r.model.type("Grace");
  await r.commit();
  assert.equal(r.state().problem, FAILED);
  assert.equal(r.state().edited, "Grace");
  await r.commit();
  assert.equal(r.patches.length, 2);
});

test("between the answer and the effect the edit stays and the value is not sent twice", async () => {
  const r = rig();
  r.model.type("Grace");
  await r.commit();
  await r.commit();
  r.written(standing("Ada", { current: false }));
  assert.equal(r.state().edited, "Grace", "an effect that is not the commit's");
  r.calls.shown = standing();
  await r.commit();
  assert.equal(r.patches.length, 1);
  r.written(standing("Grace"));
  assert.equal(r.state().edited, undefined);
  r.model.type("Ada");
  await r.commit();
  assert.equal(r.patches.length, 2, "the slot is free again");
});

test("an effect that comes before the answer clears the edit, and the answer changes nothing", async () => {
  const r = rig();
  const answer = gate<Sent>();
  r.calls.answer = () => answer.promise;
  r.model.type("Grace");
  r.model.commitName();
  r.written(standing("Grace"));
  assert.equal(r.state().edited, undefined);
  answer.open(QUEUED);
  await settled();
  assert.equal(r.state().problem, undefined);
  assert.equal(r.state().edited, undefined);
});

test("what is typed or chosen after a commit stays when its effect comes", async () => {
  const r = rig();
  r.model.type("Grace");
  await r.commit();
  r.model.type("Grace H");
  await r.choose(B);
  r.written(standing("Grace"));
  assert.equal(r.state().edited, "Grace H");
  assert.deepEqual(r.state().picture, B);
});

test("an earlier call's outcome does not clear a later commit's value", async () => {
  const r = rig();
  const first = gate<Sent>();
  r.calls.answer = (patch) => (patch.name === "Grace" ? first.promise : QUEUED);
  r.model.type("Grace");
  r.model.commitName();
  r.model.type("Linus");
  await r.commit();
  first.open(refused("not-ready"));
  await settled();
  assert.equal(r.state().problem, NOT_READY);
  await r.commit();
  assert.deepEqual(
    r.patches.map((patch) => patch.name),
    ["Grace", "Linus"],
  );
});

test("another device's later profile shows, and the name typed again is sent", async () => {
  const r = rig(standing("Margaret", { icon: B }));
  r.model.type("Mags");
  await r.commit();
  r.written(standing("Mags", { icon: B }));
  assert.equal(r.state().edited, undefined);
  r.written(standing("Margaret", { icon: B }));
  r.model.type("Mags");
  await r.commit();
  assert.deepEqual(
    r.patches.map((patch) => patch.name),
    ["Mags", "Mags"],
  );
});

test("the person's id is read each time the pane opens", async () => {
  const r = rig();
  assert.equal(r.state().person, undefined);
  r.model.open();
  await settled();
  assert.equal(r.state().person, "ab".repeat(32));
  r.calls.person = () => Promise.reject(new Error("not allowed"));
  r.model.open();
  await settled();
  assert.equal(r.state().person, "ab".repeat(32), "a read that fails leaves the one shown");
});

test("a chosen picture is sent alone when it is made, and the same one again is no call", async () => {
  const r = rig();
  await r.choose(A);
  assert.deepEqual(r.patches, [{ picture: A }]);
  assert.deepEqual(r.checked, []);
  assert.deepEqual(r.state().picture, A);
  await r.choose(A);
  assert.equal(r.patches.length, 1, "in flight");
  r.written(standing("Ada", { icon: copy(A) }));
  assert.equal(r.state().picture, undefined);
  await r.choose(A);
  assert.equal(r.patches.length, 1, "the picture the profile has is no edit");
  assert.equal(r.state().picture, undefined);
});

test("a refused file keeps the last choice and says why, and a good one takes the line back", async () => {
  const r = rig();
  await r.choose(A);
  for (const [why, line] of [
    ["too-small", "The image is smaller than 16 pixels a side."],
    ["unfit", "Pardner could not make this picture small enough. Try another one."],
    ["unreadable", "Pardner cannot read this file as an image."],
  ] as const) {
    r.calls.made = () => ({ refused: why });
    await r.model.choose(r.source);
    assert.equal(r.state().pictureProblem, line);
    assert.deepEqual(r.state().picture, A);
  }
  r.calls.made = () => Promise.reject(new Error("boom"));
  await r.model.choose(r.source);
  assert.equal(r.state().pictureProblem, "Pardner cannot read this file as an image.");
  assert.equal(r.patches.length, 1);
  await r.choose(B);
  assert.equal(r.state().pictureProblem, undefined);
});

test("removing the profile's picture is sent at once, and not twice", async () => {
  const r = rig(standing("Ada", { icon: A }));
  r.model.removePicture();
  assert.deepEqual(r.patches, [{ picture: "remove" }]);
  r.model.removePicture();
  assert.equal(r.patches.length, 1);
  r.written(standing());
  assert.equal(r.state().picture, undefined);
});

test("removing a chosen picture with none standing is no call", async () => {
  const r = rig();
  await r.choose(B);
  r.model.removePicture();
  assert.equal(r.state().picture, undefined);
  assert.equal(r.patches.length, 1);
});

test("Remove, a later choice and a device that stopped being current each drop a picture still being made", async () => {
  const r = rig();
  const slow = gate<Made>();
  r.calls.made = () => slow.promise;
  const first = r.model.choose(r.source);
  r.model.removePicture();
  slow.open({ bytes: copy(A) });
  await first;
  assert.equal(r.state().picture, undefined);
  assert.deepEqual(r.patches, []);

  const older = gate<Made>();
  r.calls.made = () => older.promise;
  const second = r.model.choose(r.source);
  await r.choose(B);
  older.open({ bytes: copy(A) });
  await second;
  assert.deepEqual(r.state().picture, B);
  assert.deepEqual(r.patches, [{ picture: B }]);

  const late = rig();
  const held = gate<Made>();
  late.calls.made = () => held.promise;
  const third = late.model.choose(late.source);
  late.calls.shown = standing("Ada", { current: false });
  held.open({ bytes: copy(A) });
  await third;
  assert.equal(late.state().picture, undefined);
  assert.deepEqual(late.patches, []);
});

test("with no profile to build over, the picture waits for the name, which sends both", async () => {
  const r = rig(noBase);
  await r.choose(A);
  assert.deepEqual(r.patches, []);
  assert.deepEqual(picturesShown(r.state(), noBase), [A]);
  await r.commit();
  assert.deepEqual(r.patches, []);
  r.model.type("Ada");
  await r.commit();
  await r.commit();
  assert.deepEqual(r.patches, [{ name: "Ada", picture: A }]);
  r.written(standing("Ada", { icon: copy(A) }));
  assert.equal(r.state().edited, undefined);
  assert.equal(r.state().picture, undefined);
});

test("a picture made after the name's lone commit is sent at the effect that gives a base", async () => {
  const r = rig(noBase);
  r.model.type("Ada");
  await r.commit();
  await r.choose(A);
  assert.equal(r.patches.length, 1);
  r.written(standing("Ada"));
  assert.deepEqual(r.patches, [{ name: "Ada" }, { picture: A }]);
  r.written(standing("Ada"));
  assert.equal(r.patches.length, 2);
});

test("a name's commit does not carry a picture already in flight", async () => {
  const r = rig();
  await r.choose(A);
  r.model.type("Grace");
  await r.commit();
  assert.deepEqual(r.patches, [{ picture: A }, { name: "Grace" }]);
});

test("a refused name leaves the picture kept with it", async () => {
  const r = rig(noBase);
  r.calls.answer = () => refused("bad-input");
  r.calls.fits = false;
  await r.choose(A);
  r.model.type("bad @name");
  await r.commit();
  assert.deepEqual(r.state().picture, A);
});

test("a bad input is about the picture only when one was sent", async () => {
  const named = rig(standing("Ada", { icon: A }));
  named.calls.answer = () => refused("bad-input");
  named.model.removePicture();
  await settled();
  assert.equal(named.state().problem, BAD_NAME, "a removal has no file");
  const filed = rig();
  filed.calls.answer = () => refused("bad-input");
  await filed.choose(B);
  assert.equal(filed.state().problem, BAD_PICTURE);
  assert.equal(filed.state().picture, undefined, "the refused picture is dropped");
});

test("a refused picture leaves a newer choice, which stays in flight", async () => {
  const r = rig();
  const first = gate<Sent>();
  r.calls.answer = (patch) =>
    patch.picture && patch.picture.length === A.length ? first.promise : QUEUED;
  await r.choose(A);
  await r.choose(B);
  first.open(refused("bad-input"));
  await settled();
  assert.deepEqual(r.state().picture, B);
  await r.choose(B);
  assert.equal(r.patches.length, 2);
});

test("a device not ready drops the picture and keeps the name", async () => {
  const r = rig(noBase);
  r.calls.answer = () => refused("not-ready");
  await r.choose(A);
  r.model.type("Ada");
  await r.commit();
  assert.equal(r.state().picture, undefined);
  assert.equal(r.state().edited, "Ada");
  assert.equal(r.state().problem, NOT_READY);
});

test("each change is told to who listens", async () => {
  const r = rig();
  let told = 0;
  const off = r.model.subscribe(() => told++);
  const before = r.state();
  r.model.type("G");
  assert.equal(told, 1);
  assert.notEqual(r.state(), before);
  off();
  r.model.type("Gr");
  assert.equal(told, 1);
});

test("a write the relay refuses says so on the pane, until the next try", async () => {
  const r = rig();
  r.model.type("Grace");
  await r.commit();
  r.model.refused("Not saved. The relay is full.");
  assert.equal(r.state().problem, "Not saved. The relay is full.");
  r.model.type("Grace H");
  await r.commit();
  assert.equal(r.state().problem, undefined);
});

test("a name or a picture the relay refused leaves its field for the one in force, and the same value is sent again", async () => {
  const r = rig();
  r.model.type("Grace");
  await r.commit();
  await r.choose(B);
  r.model.refused("Not saved.");
  assert.deepEqual(
    [r.state().edited, r.state().picture, r.state().problem],
    [undefined, undefined, "Not saved."],
  );
  r.model.type("Grace");
  await r.commit();
  await r.choose(B);
  assert.deepEqual(r.patches.slice(2), [{ name: "Grace" }, { picture: B }]);
});

test("a refusal leaves a name typed since in the field", async () => {
  const r = rig();
  r.model.type("Grace");
  await r.commit();
  r.model.type("Grace Hopper");
  r.model.refused("Not saved.");
  assert.equal(r.state().edited, "Grace Hopper");
});

test("a refused write releases its own field alone: a name still on its way stays", async () => {
  const r = rig();
  const names = ["aa".repeat(16), "bb".repeat(16)];
  r.calls.answer = () => ({ is: "queued", name: names[r.patches.length - 1] as string });
  await r.choose(B);
  r.model.type("Grace");
  await r.commit();
  assert.equal(r.patches.length, 2, "the picture, then the name");
  r.model.refused("Not saved.", names[0]);
  assert.equal(r.state().picture, undefined);
  assert.equal(r.state().edited, "Grace");
  await r.commit();
  assert.equal(r.patches.length, 2, "the name is in flight and is not sent again");
  r.model.refused("Not saved.", names[1]);
  assert.equal(r.state().edited, undefined);
});
