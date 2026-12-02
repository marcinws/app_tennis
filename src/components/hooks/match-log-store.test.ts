// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { storageKey } from "@/lib/services/match-sync";
import type { MatchAction } from "@/lib/services/scoring";
import { createSyncHarness, fetchScript, reload, type SyncHarness } from "@/test-support/sync-harness";
import { createMatchLogStore } from "./match-log-store";

// The real module imports astro:env/server, which Vitest cannot resolve; the routes get the fake instead.
vi.mock("@/lib/supabase", () => import("@/test-support/fake-supabase"));

const MATCH_ID = "11111111-1111-4111-8111-111111111111";
const PLAYER_ID = "22222222-2222-4222-8222-222222222222";
const LOG_PATH = `/api/matches/${MATCH_ID}/log`;

// Distinct actions, so a log with a wrong or missing action never compares equal.
const P: MatchAction = { type: "point", winner: "player" };
const O: MatchAction = { type: "point", winner: "opponent" };
const S: MatchAction = { type: "switch_server" };

let harness: SyncHarness;
let store: ReturnType<typeof createMatchLogStore>;
let consoleError: MockInstance<typeof console.error>;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  // The store logs every failed request; the tests assert its effects instead.
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  // The route logs every 4xx it returns; log.test.ts asserts that line.
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  harness = createSyncHarness({
    matches: [
      {
        id: MATCH_ID,
        player_id: PLAYER_ID,
        format: "best_of_3_sets",
        with_advantage: true,
        first_server: "player",
        events: [],
        revision: 0,
      },
    ],
  });
  store = createMatchLogStore(MATCH_ID, { actions: [], revision: 0 });
});

afterEach(() => {
  store.stop();
  harness.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

// The phone's copy as stored, or null when it was dropped.
function phoneCopy(): unknown {
  const raw = localStorage.getItem(storageKey(MATCH_ID));
  return raw === null ? null : (JSON.parse(raw) as unknown);
}

function goOnline() {
  harness.setDefault(fetchScript.pass);
  window.dispatchEvent(new Event("online"));
}

// Another phone saves through the real route. Call only with no scripts queued.
async function secondPhoneSaves(baseRevision: number, events: MatchAction[]) {
  harness.script(fetchScript.pass);
  const response = await fetch(LOG_PATH, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ base_revision: baseRevision, events }),
  });
  expect(response.status).toBe(200);
}

describe("match log store with the real log route", () => {
  it("saves a recorded point once and drops the phone's copy", async () => {
    store.start();
    await harness.settle();
    expect(harness.requests).toEqual([]);

    store.record({ type: "point", winner: "player" });
    await harness.settle();

    expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [{ type: "point", winner: "player" }], revision: 1 });
    expect(harness.fake.writes.matches).toBe(1);
    expect(localStorage.getItem(storageKey(MATCH_ID))).toBeNull();
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
    expect(harness.requests).toEqual([
      {
        method: "PUT",
        path: `/api/matches/${MATCH_ID}/log`,
        body: { base_revision: 0, events: [{ type: "point", winner: "player" }] },
        script: "pass",
      },
    ]);
    // The console is silenced for the failure tests; a clean save must not log anything.
    expect(consoleError).not.toHaveBeenCalled();
  });

  // 1. Catches: the copy lost on a network error, or no resume on `online`.
  it("keeps points recorded offline and saves them once when the phone is back online", async () => {
    harness.setDefault(fetchScript.offline);
    store.start();
    store.record(P);
    store.record(O);
    store.record(S);
    await harness.settle();

    expect(phoneCopy()).toEqual({ version: 1, actions: [P, O, S], baseRevision: 0, pending: true });
    expect(harness.fake.writes.matches).toBe(0);
    expect(store.getSnapshot().status).toEqual({ kind: "waiting" });

    goOnline();
    await harness.settle();

    expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P, O, S], revision: 1 });
    expect(harness.fake.writes.matches).toBe(1);
    expect(phoneCopy()).toBeNull();
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
  });

  // 2. Catches: a duplicate write after a lost response; "a final 200 means nothing was lost" is checked on the server.
  it("writes once when the response to a save is lost and the same log is sent again", async () => {
    harness.script(fetchScript.lostResponse);
    store.start();
    store.record(P);
    await harness.settle();

    // The server saved it, the phone does not know yet.
    expect(harness.fake.writes.matches).toBe(1);
    expect(phoneCopy()).toEqual({ version: 1, actions: [P], baseRevision: 0, pending: true });

    await harness.settle(1000);

    expect(harness.requests.map((request) => request.script)).toEqual(["lostResponse", "pass"]);
    expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P], revision: 1 });
    // Not 2: the retry with the same log is recognised by the route.
    expect(harness.fake.writes.matches).toBe(1);
    expect(phoneCopy()).toBeNull();
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
  });

  // 3. Catches: losing a point recorded while the lost request was in flight.
  it("saves a point recorded during a send whose response is lost", async () => {
    harness.script(fetchScript.lostResponse);
    store.start();
    store.record(P);
    // The send of [P] is in flight.
    store.record(O);
    await harness.settle(1000);

    expect(harness.requests.map((request) => request.body)).toEqual([
      { base_revision: 0, events: [P] },
      { base_revision: 0, events: [P, O] },
    ]);
    expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P, O], revision: 2 });
    // The lost save plus one extension.
    expect(harness.fake.writes.matches).toBe(2);
    expect(phoneCopy()).toBeNull();
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
  });

  // 4. Catches: the copy removed or the queue stopped on a transient server error.
  it.each([
    [500, "save_failed"],
    [503, "auth_unavailable"],
  ] as const)("keeps the copy and retries with backoff on %i %s", async (status, code) => {
    const failure = fetchScript.respond(status, { error: code });
    harness.script(failure, failure, failure);
    store.start();
    store.record(P);
    await harness.settle();

    expect(harness.requests).toHaveLength(1);
    expect(store.getSnapshot().status).toEqual({ kind: "error", detail: code });
    expect(phoneCopy()).toEqual({ version: 1, actions: [P], baseRevision: 0, pending: true });
    expect(harness.fake.writes.matches).toBe(0);

    // Second attempt after 1 s.
    await harness.settle(999);
    expect(harness.requests).toHaveLength(1);
    await harness.settle(1);
    expect(harness.requests).toHaveLength(2);

    // Third attempt 2 s later.
    await harness.settle(1999);
    expect(harness.requests).toHaveLength(2);
    await harness.settle(1);
    expect(harness.requests).toHaveLength(3);
    expect(store.getSnapshot().status).toEqual({ kind: "error", detail: code });
    expect(phoneCopy()).toEqual({ version: 1, actions: [P], baseRevision: 0, pending: true });
    expect(harness.fake.writes.matches).toBe(0);

    // The route is back for the fourth attempt, 4 s later.
    await harness.settle(4000);
    expect(harness.requests).toHaveLength(4);
    expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P], revision: 1 });
    expect(harness.fake.writes.matches).toBe(1);
    expect(phoneCopy()).toBeNull();
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
  });

  // 5. Catches: a malformed 200 taken as a save.
  it("keeps the copy and retries after a 200 without a revision", async () => {
    harness.script(fetchScript.respond(200, {}));
    store.start();
    store.record(P);
    await harness.settle();

    expect(store.getSnapshot().status).toEqual({ kind: "error", detail: "invalid_response" });
    expect(phoneCopy()).toEqual({ version: 1, actions: [P], baseRevision: 0, pending: true });
    expect(harness.fake.writes.matches).toBe(0);

    await harness.settle(1000);

    expect(harness.requests).toHaveLength(2);
    expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P], revision: 1 });
    expect(harness.fake.writes.matches).toBe(1);
    expect(phoneCopy()).toBeNull();
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
  });

  // 6. Catches: a reload starting from the server's log and losing the points on the phone.
  it("starts from the pending copy after a reload and extends a newer server log with the same prefix", async () => {
    harness.setDefault(fetchScript.offline);
    store.start();
    store.record(P);
    store.record(O);
    await harness.settle();
    // Meanwhile the server got [P] (revision 1), e.g. from another phone.
    await secondPhoneSaves(0, [P]);
    expect(harness.fake.writes.matches).toBe(1);

    harness.setDefault(fetchScript.pass);
    // The reloaded page renders the server's newer log.
    store = reload(store, () => createMatchLogStore(MATCH_ID, { actions: [P], revision: 1 }));
    expect(store.getSnapshot().actions).toEqual([P, O]);
    await harness.settle();

    expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P, O], revision: 2 });
    // The other phone's save plus one extension.
    expect(harness.fake.writes.matches).toBe(2);
    expect(phoneCopy()).toBeNull();
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
  });

  // 6 (variant). Catches: a reload overwriting a diverging server log, or dropping the phone's points.
  it("reports a conflict instead of overwriting when the server log diverged before a reload", async () => {
    harness.setDefault(fetchScript.offline);
    store.start();
    store.record(P);
    store.record(O);
    await harness.settle();
    await secondPhoneSaves(0, [S]);

    harness.setDefault(fetchScript.pass);
    store = reload(store, () => createMatchLogStore(MATCH_ID, { actions: [S], revision: 1 }));
    expect(store.getSnapshot().actions).toEqual([P, O]);
    await harness.settle();

    expect(store.getSnapshot().status).toEqual({ kind: "conflict" });
    expect(store.getSnapshot().conflict).toEqual({ serverCount: 1 });
    expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [S], revision: 1 });
    expect(harness.fake.writes.matches).toBe(1);
    expect(phoneCopy()).toEqual({ version: 1, actions: [P, O], baseRevision: 0, pending: true });
  });

  // 7. Catches: a duplicate write when the store is started again (StrictMode double effect, remount).
  it("writes once when the store is stopped and started again during a send", async () => {
    store.start();
    store.record(P);
    // The send of [P] is in flight; its response belongs to the old start and is dropped.
    store.stop();
    store.start();
    await harness.settle();

    expect(harness.requests.map((request) => request.body)).toEqual([
      { base_revision: 0, events: [P] },
      { base_revision: 0, events: [P] },
    ]);
    expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P], revision: 1 });
    expect(harness.fake.writes.matches).toBe(1);
    expect(store.getSnapshot().actions).toEqual([P]);
    expect(phoneCopy()).toBeNull();
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
  });

  describe("conflict with another phone", () => {
    // Shared start: the other phone saved [S], this phone records P on revision 0.
    async function reachConflict() {
      store.start();
      await secondPhoneSaves(0, [S]);
      store.record(P);
      await harness.settle();
    }

    // 8. Catches: silently dropping the phone's points on a conflict.
    it("stops with the copy kept, and keepServer keeps the phone's log as discarded", async () => {
      await reachConflict();

      expect(store.getSnapshot().status).toEqual({ kind: "conflict" });
      expect(store.getSnapshot().conflict).toEqual({ serverCount: 1 });
      expect(phoneCopy()).toEqual({ version: 1, actions: [P], baseRevision: 0, pending: true });
      expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [S], revision: 1 });
      expect(harness.fake.writes.matches).toBe(1);

      store.keepServer();
      await harness.settle();

      const discarded = localStorage.getItem(`match-log:${MATCH_ID}:discarded`);
      expect(discarded === null ? null : (JSON.parse(discarded) as unknown)).toEqual({
        version: 1,
        actions: [P],
        baseRevision: 0,
        pending: true,
      });
      expect(phoneCopy()).toEqual({ version: 1, actions: [S], baseRevision: 1, pending: false });
      expect(store.getSnapshot().actions).toEqual([S]);
      expect(store.getSnapshot().status).toEqual({ kind: "saved" });
      expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [S], revision: 1 });
      expect(harness.fake.writes.matches).toBe(1);
    });

    // 8. Catches: keepMine not reaching the server.
    it("puts the phone's log on the server with one more write after keepMine", async () => {
      await reachConflict();

      store.keepMine();
      await harness.settle();

      expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P], revision: 2 });
      expect(harness.fake.writes.matches).toBe(2);
      expect(phoneCopy()).toBeNull();
      expect(store.getSnapshot().status).toEqual({ kind: "saved" });
      expect(store.getSnapshot().conflict).toBeNull();
    });
  });

  // 9. Catches: undo removing the wrong action or never reaching the server while a send is in flight.
  it("saves the undo made while the longer log is being sent", async () => {
    harness.setDefault(fetchScript.offline);
    store.start();
    store.record(P);
    store.record(O);
    await harness.settle();

    goOnline();
    // The send of [P, O] is in flight.
    expect(harness.requests.at(-1)?.body).toEqual({ base_revision: 0, events: [P, O] });
    store.undo();
    await harness.settle();

    expect(harness.requests.map((request) => request.body)).toEqual([
      { base_revision: 0, events: [P] },
      { base_revision: 0, events: [P, O] },
      { base_revision: 1, events: [P] },
    ]);
    expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P], revision: 2 });
    expect(harness.fake.writes.matches).toBe(2);
    expect(phoneCopy()).toBeNull();
    expect(store.getSnapshot().actions).toEqual([P]);
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
  });

  // 9. Catches: undo removing an action other than the last one.
  it("removes exactly the last action on undo with no send in flight", async () => {
    store.start();
    store.record(P);
    await harness.settle();
    store.record(O);
    await harness.settle();
    expect(harness.fake.writes.matches).toBe(2);

    store.undo();
    await harness.settle();

    expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P], revision: 3 });
    expect(harness.fake.writes.matches).toBe(3);
    expect(phoneCopy()).toBeNull();
    expect(store.getSnapshot().actions).toEqual([P]);
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
  });

  // 10. Pinning test. Known behaviour, to be fixed in a separate change: after a lost response the server
  // already has [P, O], and the shorter log from undo neither equals nor extends it, so the route answers
  // 409 and the user sees a false conflict. Nothing is lost silently: the copy stays and keepMine saves it.
  it("reports a conflict for an undo after a lost response, and keepMine saves the undo", async () => {
    harness.setDefault(fetchScript.offline);
    store.start();
    store.record(P);
    store.record(O);
    await harness.settle();

    harness.script(fetchScript.lostResponse);
    goOnline();
    await harness.settle();
    expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P, O], revision: 1 });

    store.undo();
    await harness.settle();

    expect(store.getSnapshot().status).toEqual({ kind: "conflict" });
    expect(store.getSnapshot().conflict).toEqual({ serverCount: 2 });
    expect(phoneCopy()).toEqual({ version: 1, actions: [P], baseRevision: 0, pending: true });
    expect(harness.fake.writes.matches).toBe(1);

    store.keepMine();
    await harness.settle();

    expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P], revision: 2 });
    expect(harness.fake.writes.matches).toBe(2);
    expect(phoneCopy()).toBeNull();
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
  });

  // 11. Catches: a redirect to sign-in or a 401 read as a save.
  it.each([
    ["a redirect", fetchScript.redirect],
    ["401", fetchScript.respond(401, { error: "unauthorized" })],
  ])("stops as unauthorized on %s and resumes on the next action, not on online", async (_name, failure) => {
    harness.script(failure);
    store.start();
    store.record(P);
    await harness.settle();

    expect(store.getSnapshot().status).toEqual({ kind: "unauthorized" });
    expect(phoneCopy()).toEqual({ version: 1, actions: [P], baseRevision: 0, pending: true });
    expect(harness.fake.writes.matches).toBe(0);

    // Neither `online` nor time resumes a stopped queue.
    goOnline();
    await harness.settle(60_000);
    expect(harness.requests).toHaveLength(1);
    expect(store.getSnapshot().status).toEqual({ kind: "unauthorized" });

    store.record(O);
    await harness.settle();

    expect(harness.requests).toHaveLength(2);
    expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P, O], revision: 1 });
    expect(harness.fake.writes.matches).toBe(1);
    expect(phoneCopy()).toBeNull();
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
  });

  describe("client errors (Phase 3, F5)", () => {
    function stalledLogs() {
      return consoleError.mock.calls.filter(([message]) => message === "Match log sync stalled on a client error");
    }

    // Catches: a timeout, a rate limit or a foreign 4xx page stopping the queue as if the log were wrong.
    it.each([
      ["a foreign 403 page", fetchScript.respond(403, "<html><body>Forbidden</body></html>"), "http_403"],
      ["429", fetchScript.respond(429, null), "http_429"],
      ["408", fetchScript.respond(408, null), "http_408"],
    ])("keeps the copy and retries on %s, then saves once", async (_name, failure, detail) => {
      harness.script(failure, failure, failure);
      store.start();
      store.record(P);
      await harness.settle();

      expect(harness.requests).toHaveLength(1);
      expect(store.getSnapshot().status).toEqual({ kind: "error", detail });
      expect(phoneCopy()).toEqual({ version: 1, actions: [P], baseRevision: 0, pending: true });
      expect(harness.fake.writes.matches).toBe(0);

      await harness.settle(1000);
      expect(harness.requests).toHaveLength(2);
      await harness.settle(2000);
      expect(harness.requests).toHaveLength(3);
      expect(store.getSnapshot().status).toEqual({ kind: "error", detail });
      expect(phoneCopy()).toEqual({ version: 1, actions: [P], baseRevision: 0, pending: true });
      expect(harness.fake.writes.matches).toBe(0);

      // The route is back for the fourth attempt.
      await harness.settle(4000);
      expect(harness.requests).toHaveLength(4);
      expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P], revision: 1 });
      expect(harness.fake.writes.matches).toBe(1);
      expect(phoneCopy()).toBeNull();
      expect(store.getSnapshot().status).toEqual({ kind: "saved" });
    });

    // Catches: a queue stalled on a client error that leaves no trace, or a log line on every retry.
    it("logs a stalled queue once per retry series and again after a save and a new action", async () => {
      const forbidden = fetchScript.respond(403, "<html><body>Forbidden</body></html>");
      harness.script(forbidden, forbidden, forbidden);
      store.start();
      store.record(P);
      await harness.settle(1000 + 2000);

      expect(harness.requests).toHaveLength(3);
      expect(stalledLogs()).toEqual([
        ["Match log sync stalled on a client error", { matchId: MATCH_ID, status: 403, reason: "http_403" }],
      ]);

      await harness.settle(4000);
      expect(store.getSnapshot().status).toEqual({ kind: "saved" });
      expect(stalledLogs()).toHaveLength(1);

      harness.script(fetchScript.respond(429, null));
      store.record(O);
      await harness.settle();

      expect(stalledLogs()).toHaveLength(2);
      expect(stalledLogs()[1]).toEqual([
        "Match log sync stalled on a client error",
        { matchId: MATCH_ID, status: 429, reason: "http_429" },
      ]);

      await harness.settle(1000);
      expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [P, O], revision: 2 });
      expect(stalledLogs()).toHaveLength(2);
    });

    // Catches: a stall after a restart (StrictMode, remount) left without a trace because the flag survived.
    it("logs a stalled queue again after the store is stopped and started", async () => {
      const forbidden = fetchScript.respond(403, "<html><body>Forbidden</body></html>");
      harness.setDefault(forbidden);
      store.start();
      store.record(P);
      await harness.settle();
      expect(stalledLogs()).toHaveLength(1);

      store.stop();
      store.start();
      await harness.settle();

      expect(stalledLogs()).toHaveLength(2);
      // Nothing was saved and the phone keeps its copy through both series.
      expect(harness.fake.writes.matches).toBe(0);
      expect(phoneCopy()).toMatchObject({ actions: [P], pending: true });
    });

    // Catches: a log the route refuses being retried forever, or its copy being dropped.
    it("stops as rejected on the route's 400 invalid_game_score, keeps the copy and resumes on the next action", async () => {
      // No game can stand at 5:2: it was won at 4:2 already.
      const impossible: MatchAction = { type: "game_score", player: 5, opponent: 2 };
      store.start();
      store.record(impossible);
      await harness.settle();

      expect(harness.requests.map((request) => request.script)).toEqual(["pass"]);
      expect(store.getSnapshot().status).toEqual({ kind: "rejected", detail: "invalid_game_score" });
      expect(phoneCopy()).toEqual({ version: 1, actions: [impossible], baseRevision: 0, pending: true });
      expect(harness.fake.writes.matches).toBe(0);

      // Neither `online` nor time resumes a rejected log.
      goOnline();
      await harness.settle(60_000);
      expect(harness.requests).toHaveLength(1);
      expect(store.getSnapshot().status).toEqual({ kind: "rejected", detail: "invalid_game_score" });

      store.undo();
      await harness.settle();

      expect(harness.requests).toHaveLength(2);
      expect(harness.fake.match(MATCH_ID)).toMatchObject({ events: [], revision: 1 });
      expect(harness.fake.writes.matches).toBe(1);
      expect(phoneCopy()).toBeNull();
      expect(store.getSnapshot().status).toEqual({ kind: "saved" });
    });
  });
});
