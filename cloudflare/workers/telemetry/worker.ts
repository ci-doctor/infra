// telemetry.cidoc.dev: the only address ci-doctor sends telemetry to.
// It speaks the PostHog SDK's capture protocol, keeps events whose every field ci-doctor's
// contract names, and forwards them without the sender's IP address.

// `ci-doctor telemetry schema > contract.json`: the client's own list, never edited by hand.
import contract from "./contract.json" with { type: "json" };

const CAPTURE_PATH = "/i/v1/analytics/events";
const MAX_BYTES = 256 * 1024;
const MAX_EVENTS = 100;

const EVENTS = new Set(contract.accepts.events);
const PROPERTIES = new Set(contract.accepts.properties);

// The SDK's headers PostHog requires. Everything else, the IP headers first, is left behind.
const HEADERS = [
  "user-agent", "posthog-sdk-info", "posthog-attempt", "posthog-request-id", "posthog-request-timestamp",
];

const UUID = /^(ses_)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const TIME = /^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/;
// An ID, a version or an enum value: no sentence, URL, absolute path or email fits.
const WORD = /^[A-Za-z0-9][\w.+ -]*(\/[\w.+-]+)?$/;

interface Env {
  POSTHOG_HOST: string;
  POSTHOG_PROJECT_TOKEN: string;
  LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const isWord = (v: unknown) => typeof v === "string" && v.length <= 80 && WORD.test(v);
const isValue = (v: unknown) =>
  typeof v === "boolean" || Number.isFinite(v) || isWord(v) ||
  (Array.isArray(v) && v.length <= 200 && v.every(isWord));
const matches = (v: unknown, pattern: RegExp) => typeof v === "string" && pattern.test(v);

/** The event rebuilt from its known fields, or null when anything in it is unknown. */
export function clean(event: unknown): Json | null {
  if (!isObject(event) || !isObject(event.properties)) return null;
  if (typeof event.event !== "string" || !EVENTS.has(event.event)) return null;
  if (!matches(event.uuid, UUID) || !matches(event.distinct_id, UUID) || !matches(event.timestamp, TIME)) return null;
  if (event.session_id !== undefined && !matches(event.session_id, UUID)) return null;
  if (!Object.entries(event.properties).every(([key, value]) => PROPERTIES.has(key) && isValue(value))) return null;
  return {
    event: event.event,
    uuid: event.uuid,
    distinct_id: event.distinct_id,
    timestamp: event.timestamp,
    ...(event.session_id === undefined ? {} : { session_id: event.session_id }),
    // Set here too, so no client can create a person or a location.
    options: { process_person_profile: false },
    properties: { ...event.properties, $geoip_disable: true },
  };
}

const refuse = (status: number, error: string) => Response.json({ error }, { status });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/health") return new Response("ok\n");
    if (pathname !== CAPTURE_PATH) return refuse(404, "not_found");
    if (request.method !== "POST") return refuse(405, "method_not_allowed");
    if (!env.POSTHOG_PROJECT_TOKEN) return refuse(503, "not_configured");

    const ip = request.headers.get("cf-connecting-ip") ?? "";
    if (env.LIMITER && !(await env.LIMITER.limit({ key: ip })).success) return refuse(429, "rate_limited");

    if (Number(request.headers.get("content-length")) > MAX_BYTES) return refuse(413, "too_large");
    const text = await request.text();
    if (text.length > MAX_BYTES) return refuse(413, "too_large");

    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return refuse(400, "invalid_json");
    }
    if (!isObject(body) || !Array.isArray(body.batch) || body.batch.length > MAX_EVENTS) return refuse(400, "invalid_batch");
    if (!matches(body.created_at, TIME)) return refuse(400, "invalid_batch");
    const batch = body.batch.map(clean).filter((event) => event !== null);
    if (batch.length === 0) return refuse(400, "no_valid_events");

    const headers = new Headers({
      "content-type": "application/json",
      authorization: `Bearer ${env.POSTHOG_PROJECT_TOKEN}`,
    });
    for (const name of HEADERS) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    // Returned as it is: the SDK reads a result per event from it.
    return fetch(env.POSTHOG_HOST + CAPTURE_PATH, {
      method: "POST",
      headers,
      body: JSON.stringify({ created_at: body.created_at, batch }),
    });
  },
};
