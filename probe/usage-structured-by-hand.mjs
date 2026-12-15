// By hand, at an SDK release, for the legs the probe's claim P51 cannot reach (a Team login, an API
// key): the structured `/usage` of the Agent SDK against the text of `/usage`, for the account the
// machine is logged in to. Two reads, each on its own SDK process:
//   control: `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })`, a
//            control request on a session that gets no prompt;
//   text:    the prompt `/usage`, whose answer carries the text, in the `result` of the result record
//            (the field our `UsageProbe` reads the text from today), and `usage_report`. No model turn runs and nothing is billed.
// It prints key names, numbers, reset dates and the lines of the text that carry "% used"; never an
// email, an organisation or a token.
//
// Run from the repository: timeout -k 10 120 node probe/usage-structured-by-hand.mjs <default|apikey> [path to sdk.mjs]
// Compare the output with the rules at the top of src/agent/claude/usage-structured.ts.
// `apikey` sets a fake ANTHROPIC_API_KEY in an empty config directory: no request leaves the process.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const which = process.argv[2] ?? "default";
// The installed release unless a path to another `sdk.mjs` is given.
const { query } = await import(
  process.argv[3] === undefined
    ? "@anthropic-ai/claude-agent-sdk"
    : pathToFileURL(process.argv[3]).href
);

const scratch = mkdtempSync(join(tmpdir(), "pardner-probe-usage-"));
const env = { ...process.env };
for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"]) {
  delete env[name];
}
if (which === "apikey") {
  env.CLAUDE_CONFIG_DIR = join(scratch, "config");
  env.ANTHROPIC_API_KEY = "pardner-probe-fake-value";
}
// `persistSession: false`: a run leaves no transcript folder under ~/.claude/projects.
const options = { cwd: scratch, env, settingSources: [], persistSession: false };

const window = (w) =>
  w === undefined
    ? "absent"
    : w === null
      ? null
      : {
          utilization: w.utilization,
          precise: w.utilization_precise ?? "absent",
          resets_at: w.resets_at,
        };

// The undocumented `limits` array: key names, and the scalars of each entry (a window's name, a
// percentage, a date), cut short.
const scalar = (v) => {
  if (v !== null && typeof v === "object") return `<${Array.isArray(v) ? "array" : "object"}>`;
  return typeof v === "string" ? v.slice(0, 40) : v;
};
const limitsOf = (l) => {
  if (l === undefined) return "absent";
  if (!Array.isArray(l)) return typeof l;
  return l.map((e) => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, scalar(v)])));
};

const shape = (u) => ({
  keys: Object.keys(u).sort(),
  subscription_type: u.subscription_type,
  rate_limits_available: u.rate_limits_available,
  rate_limits:
    u.rate_limits === null || u.rate_limits === undefined
      ? u.rate_limits
      : {
          keys: Object.keys(u.rate_limits).sort(),
          limits: limitsOf(u.rate_limits.limits),
          five_hour: window(u.rate_limits.five_hour),
          seven_day: window(u.rate_limits.seven_day),
          seven_day_opus: window(u.rate_limits.seven_day_opus),
          seven_day_sonnet: window(u.rate_limits.seven_day_sonnet),
          model_scoped: (u.rate_limits.model_scoped ?? "absent") === "absent"
            ? "absent"
            : u.rate_limits.model_scoped.map((m) => ({
                display_name: m.display_name,
                utilization: m.utilization,
                resets_at: m.resets_at,
              })),
          extra_usage:
            u.rate_limits.extra_usage === undefined
              ? "absent"
              : u.rate_limits.extra_usage === null
                ? null
                : {
                    keys: Object.keys(u.rate_limits.extra_usage).sort(),
                    is_enabled: u.rate_limits.extra_usage.is_enabled,
                  },
        },
});

const never = (async function* () {
  await new Promise(() => {});
})();

const out = { which, control: null, text: null };

// 1. The control request.
{
  const q = query({ prompt: never, options });
  try {
    out.control = {
      methodPresent: typeof q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET === "function",
    };
    if (out.control.methodPresent) {
      const u = await Promise.race([
        q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
        new Promise((_, no) => setTimeout(() => no(new Error("control request timed out")), 40_000)),
      ]);
      out.control.answer = shape(u);
    }
  } catch (e) {
    out.control.error = String(e?.message ?? e).slice(0, 200);
  } finally {
    q.close();
  }
}

// 2. The prompt `/usage`.
{
  const q = query({ prompt: "/usage", options });
  const lines = [];
  let report = "none";
  let result = null;
  try {
    const stop = setTimeout(() => q.close(), 60_000);
    for await (const m of q) {
      if (m.type === "assistant" || m.type === "user") {
        const content = m.message?.content;
        const parts = typeof content === "string" ? [content] : (content ?? []).map((c) => c.text ?? "");
        for (const t of parts) {
          for (const l of String(t).split("\n")) if (/% used|Current|resets/i.test(l)) lines.push(l.slice(0, 200));
        }
        if (m.usage_report !== undefined) report = shape(m.usage_report);
      }
      if (m.type === "result") {
        result = { subtype: m.subtype, num_turns: m.num_turns, cost: m.total_cost_usd };
        break;
      }
    }
    clearTimeout(stop);
    out.text = { lines, usage_report: report, result };
  } catch (e) {
    out.text = { lines, usage_report: report, result, error: String(e?.message ?? e).slice(0, 200) };
  } finally {
    q.close();
  }
}

console.log(JSON.stringify(out, null, 1));
rmSync(scratch, { recursive: true, force: true });
process.exit(0);
