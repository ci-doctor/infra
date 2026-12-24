// Run: npm test   (node --test, Node 24+)
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import worker, { clean } from "./worker.ts";

const URL_ = "https://telemetry.cidoc.dev/i/v1/analytics/events";
const ID = "01a28514-0826-7c77-8705-2441c6483495";
const ENV = { POSTHOG_HOST: "https://posthog.test", POSTHOG_PROJECT_TOKEN: "phc_real" };

// The shape posthog-python 8.18 sends, after ci-doctor's own allowlist.
const event = (properties: object = {}, extra: object = {}) => ({
  event: "$mcp_tool_call", uuid: ID, distinct_id: `ses_${ID}`, session_id: `ses_${ID}`,
  timestamp: "2026-12-17T17:36:52.280363+00:00", options: { process_person_profile: false },
  properties: {
    $mcp_tool_name: "analyze_run", $mcp_duration_ms: 0.83, $mcp_is_error: false, $mcp_client_name: "claude-code",
    $mcp_client_version: "2.1.0", $mcp_protocol_version: "2026-07-28", $mcp_llm_model: "claude-opus-5-5", ...properties,
  },
  ...extra,
});
const post = (batch: unknown, headers = {}, env: object = ENV) =>
  worker.fetch(new Request(URL_, {
    method: "POST",
    headers: {
      authorization: "Bearer placeholder", "user-agent": "posthog-python/8.17.5", "posthog-attempt": "1",
      "cf-connecting-ip": "203.0.113.9", "x-forwarded-for": "203.0.113.9", cookie: "a=b", ...headers,
    },
    body: typeof batch === "string" ? batch : JSON.stringify({ created_at: "2026-12-17T17:36:52.363688+00:00", batch }),
  }), env as never);

let sent: { url: string; headers: Headers; body: string }[];
const realFetch = globalThis.fetch;
beforeEach(() => {
  sent = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, headers: new Headers(init.headers), body: String(init.body) });
    return new Response('{"results":{}}', { status: 200, headers: { "retry-after": "7" } });
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

test("forwards a valid batch with the real token, and returns PostHog's answer unchanged", async () => {
  const response = await post([event()]);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("retry-after"), "7");
  assert.equal(sent[0].url, "https://posthog.test/i/v1/analytics/events");
  assert.equal(sent[0].headers.get("authorization"), "Bearer phc_real");
  assert.equal(sent[0].headers.get("posthog-attempt"), "1");
});

test("never forwards the sender's IP address or cookies", async () => {
  await post([event()]);
  const wire = JSON.stringify([...sent[0].headers]) + sent[0].body;
  assert.ok(!wire.includes("203.0.113.9"));
  assert.equal(sent[0].headers.get("cookie"), null);
});

test("drops only the event with an unknown field", async () => {
  await post([event(), event({ $mcp_error_message: "x" })]);
  assert.equal(JSON.parse(sent[0].body).batch.length, 1);
});

test("keeps a brief as ci-doctor sends it, its matcher list empty or not", () => {
  const brief = {
    ci: "github", phase: "script", reason: "script_failure", rule: "step_script", confidence: "high",
    coverage: "specific", custom_fired: 0, evidence: "full", evidence_tokens: 1200, contract: 1,
  };
  for (const fired of [["pytest.summary", "python.traceback"], []]) {
    const out = clean({ ...event(), event: "brief", properties: { ...brief, fired } }) as any;
    assert.deepEqual(out.properties.fired, fired);
  }
});

test("keeps an analyze_run call with its matchers, and one from before it had them", () => {
  const found = { jobs: 3, jobs_unrecognised: 1, matchers_rev: "9f2c41d07ab3", contract: 2 };
  for (const fired of [["pytest.summary", "ruff.check"], []]) {
    const out = clean(event({ ...found, fired })) as any;
    assert.deepEqual(out.properties.fired, fired);
    assert.equal(out.properties.matchers_rev, "9f2c41d07ab3");
  }
  assert.ok(clean(event({ contract: 1 })));  // 1.0.0rc1
});

test("refuses anything that could be free text", () => {
  for (const value of [
    "/home/me/app.py", "https://x.test/a", "me@x.test", "a: b", "line\nline", "a/b/c", "x".repeat(81), { a: 1 }, null, ["a@b"],
  ]) assert.equal(clean(event({ rule: value })), null, String(value));
});

test("refuses unknown events, lasting IDs and unknown top-level fields", () => {
  assert.equal(clean(event({}, { event: "$exception" })), null);
  assert.equal(clean(event({}, { distinct_id: "fennet" })), null);
  assert.equal((clean(event({}, { secret: "x" })) as object).hasOwnProperty("secret"), false);
});

test("always personless and without location, whatever the client says", () => {
  const out = clean(event({ $geoip_disable: false }, { options: { process_person_profile: true } })) as any;
  assert.deepEqual(out.options, { process_person_profile: false });
  assert.equal(out.properties.$geoip_disable, true);
});

test("refuses bad requests without calling PostHog", async () => {
  const limited = { ...ENV, LIMITER: { limit: async () => ({ success: false }) } };
  assert.equal((await post("{")).status, 400);
  assert.equal((await post([])).status, 400);
  assert.equal((await post(Array(101).fill(event()))).status, 400);
  assert.equal((await post("x".repeat(256 * 1024 + 1))).status, 413);
  assert.equal((await post([event()], {}, limited)).status, 429);
  assert.equal((await post([event()], {}, { ...ENV, POSTHOG_PROJECT_TOKEN: "" })).status, 503);
  assert.equal((await worker.fetch(new Request("https://telemetry.cidoc.dev/flags"), ENV as never)).status, 404);
  assert.equal((await worker.fetch(new Request(URL_), ENV as never)).status, 405);
  assert.equal((await worker.fetch(new Request("https://telemetry.cidoc.dev/health"), ENV as never)).status, 200);
  assert.equal(sent.length, 0);
});
