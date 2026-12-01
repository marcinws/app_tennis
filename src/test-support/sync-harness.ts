// Test harness for the sync queues: a stubbed global fetch that hands each request to the real route handler
// (running on the in-memory fake Supabase), with per-request failure scripts and a log of what was sent.
//
// The test file must replace the Supabase module before anything imports it:
//   vi.mock("@/lib/supabase", () => import("@/test-support/fake-supabase"));
// The real module imports astro:env/server, which Vitest cannot resolve.
import type { APIContext, APIRoute } from "astro";
import { vi } from "vitest";
import * as logRoute from "@/pages/api/matches/[id]/log";
import * as noteRoute from "@/pages/api/matches/[id]/notes/[noteId]";
import * as observationRoute from "@/pages/api/matches/[id]/observations/[observationId]";
import { createFakeSupabase, type FakeSupabaseSeed, setActiveFakeSupabase } from "./fake-supabase";

// What happens to one request. Unscripted requests use the default, which starts as "pass".
export type FetchScript =
  // Hands the request to the route and returns its response.
  | { kind: "pass" }
  // No network: fetch rejects and the route is never called.
  | { kind: "offline" }
  // The route runs (and writes), then the response is lost on the way back.
  | { kind: "lostResponse" }
  // Something other than the route answers, e.g. the middleware's 503 or a foreign 403 page.
  | { kind: "respond"; status: number; body: unknown }
  // An expired session: the middleware redirects to sign-in.
  | { kind: "redirect" };

export const fetchScript = {
  pass: { kind: "pass" },
  offline: { kind: "offline" },
  lostResponse: { kind: "lostResponse" },
  redirect: { kind: "redirect" },
  // A string body is sent as HTML, anything else as JSON.
  respond: (status: number, body: unknown): FetchScript => ({ kind: "respond", status, body }),
} as const satisfies Record<string, FetchScript | ((status: number, body: unknown) => FetchScript)>;

export interface SentRequest {
  method: string;
  path: string;
  body: unknown;
  script: FetchScript["kind"];
}

interface RouteMatch {
  handler: APIRoute;
  params: Record<string, string>;
}

const TEST_USER_ID = "00000000-0000-4000-8000-0000000000aa";
const MATCHES_PREFIX = "/api/matches/";
// A request that is still running after this many idle loops means settle() cannot finish it.
const SETTLE_IDLE_LOOPS = 3;
const SETTLE_MAX_LOOPS = 200;

function routeHandler(module: Partial<Record<string, APIRoute>>, method: string): APIRoute | null {
  return module[method] ?? null;
}

function matchRoute(method: string, path: string): RouteMatch | null {
  if (!path.startsWith(MATCHES_PREFIX)) {
    return null;
  }
  const parts = path.slice(MATCHES_PREFIX.length).split("/").map(decodeURIComponent);
  if (parts.length === 2 && parts[1] === "log") {
    const handler = routeHandler(logRoute, method);
    return handler === null ? null : { handler, params: { id: parts[0] } };
  }
  if (parts.length === 3 && parts[1] === "notes") {
    const handler = routeHandler(noteRoute, method);
    return handler === null ? null : { handler, params: { id: parts[0], noteId: parts[2] } };
  }
  if (parts.length === 3 && parts[1] === "observations") {
    const handler = routeHandler(observationRoute, method);
    return handler === null ? null : { handler, params: { id: parts[0], observationId: parts[2] } };
  }
  return null;
}

// Only what the three routes read: params, request, cookies (handed to the mocked createClient) and locals.user.
function apiContext(request: Request, params: Record<string, string>): APIContext {
  const cookies = {
    set() {
      throw new Error("sync-harness: the routes are not expected to set cookies");
    },
  };
  return { params, request, cookies, locals: { user: { id: TEST_USER_ID } } } as unknown as APIContext;
}

function scriptedResponse(script: Extract<FetchScript, { kind: "respond" | "redirect" }>): Response {
  if (script.kind === "redirect") {
    return new Response(null, { status: 302, headers: { Location: "/auth/signin" } });
  }
  if (typeof script.body === "string") {
    return new Response(script.body, { status: script.status, headers: { "Content-Type": "text/html" } });
  }
  return new Response(JSON.stringify(script.body), {
    status: script.status,
    headers: { "Content-Type": "application/json" },
  });
}

function requestBody(init: RequestInit | undefined): unknown {
  const body = init?.body;
  if (body === undefined || body === null) {
    return undefined;
  }
  if (typeof body !== "string") {
    throw new Error("only string request bodies are supported");
  }
  return JSON.parse(body) as unknown;
}

// Call with fake timers on (vi.useFakeTimers()) and a fresh localStorage; dispose() in afterEach.
export function createSyncHarness(seed: FakeSupabaseSeed = {}) {
  const fake = createFakeSupabase(seed);
  const scripts: FetchScript[] = [];
  const requests: SentRequest[] = [];
  // Route exceptions and unrouted requests; the store would read them as network errors, so settle() rethrows them.
  const unexpected: unknown[] = [];
  let defaultScript: FetchScript = fetchScript.pass;
  let running = 0;

  async function callRoute(route: RouteMatch, method: string, url: URL, init: RequestInit | undefined) {
    const request = new Request(url, {
      method,
      headers: init?.headers,
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    try {
      return await route.handler(apiContext(request, route.params));
    } catch (error) {
      unexpected.push(error);
      throw error;
    }
  }

  // A harness misuse must fail the test, not look like a network error to the store.
  function fail(message: string, cause?: unknown): never {
    const error = new Error(`sync-harness: ${message}`, { cause });
    unexpected.push(error);
    throw error;
  }

  async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    if (typeof input !== "string") {
      return fail("fetch is expected to be called with a string URL");
    }
    const method = init?.method ?? "GET";
    const url = new URL(input, "http://localhost");
    let body: unknown;
    try {
      body = requestBody(init);
    } catch (error) {
      return fail(`unreadable request body for ${method} ${url.pathname}`, error);
    }
    const script = scripts.shift() ?? defaultScript;
    requests.push({ method, path: url.pathname, body, script: script.kind });

    const route = matchRoute(method, url.pathname);
    if (route === null) {
      return fail(`no route for ${method} ${url.pathname}`);
    }

    running += 1;
    try {
      switch (script.kind) {
        case "offline":
          throw new TypeError("Failed to fetch (sync-harness: offline)");
        case "respond":
        case "redirect":
          return scriptedResponse(script);
        case "lostResponse":
          await callRoute(route, method, url, init);
          throw new TypeError("Failed to fetch (sync-harness: response lost)");
        case "pass":
          return await callRoute(route, method, url, init);
      }
    } finally {
      running -= 1;
    }
  }

  setActiveFakeSupabase(fake);
  vi.stubGlobal("fetch", fakeFetch);

  return {
    fake,
    requests,

    // Scripts the next requests in order; later requests use the default.
    script(...next: FetchScript[]) {
      scripts.push(...next);
    },

    // E.g. fetchScript.offline for a phone without network until it is set back to fetchScript.pass.
    setDefault(script: FetchScript) {
      defaultScript = script;
    },

    // Advances fake time by `ms` (a bounded amount, so endless retries stop), then lets every
    // started request and its follow-up promises finish. Fails the test on a route exception.
    async settle(ms = 0) {
      await vi.advanceTimersByTimeAsync(ms);
      let idle = 0;
      for (let loop = 0; idle < SETTLE_IDLE_LOOPS; loop += 1) {
        if (loop >= SETTLE_MAX_LOOPS) {
          throw new Error(`sync-harness: ${running} request(s) still running after settle()`);
        }
        await vi.advanceTimersByTimeAsync(0);
        idle = running === 0 ? idle + 1 : 0;
      }
      if (unexpected.length > 0) {
        throw unexpected[0];
      }
    },

    dispose() {
      setActiveFakeSupabase(null);
      vi.unstubAllGlobals();
    },
  };
}

export type SyncHarness = ReturnType<typeof createSyncHarness>;

interface StartableStore {
  start(): void;
  stop(): void;
}

// A page reload: the old store stops, a new one starts on the same localStorage and server state.
export function reload<S extends StartableStore>(old: S, create: () => S): S {
  old.stop();
  const next = create();
  next.start();
  return next;
}
