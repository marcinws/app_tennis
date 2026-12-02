import type { APIContext } from "astro";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { LOG_REJECTION_CODES, type LogRejectionCode } from "@/lib/services/match-sync";
import type { MatchAction } from "@/lib/services/scoring";
import { createFakeSupabase, type FakeSupabase, setActiveFakeSupabase } from "@/test-support/fake-supabase";
import { PUT } from "@/pages/api/matches/[id]/log";

// The real module imports astro:env/server, which Vitest cannot resolve; the route gets the fake instead.
vi.mock("@/lib/supabase", () => import("@/test-support/fake-supabase"));

const MATCH_ID = "11111111-1111-4111-8111-111111111111";
const MISSING_MATCH_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "00000000-0000-4000-8000-0000000000aa";
const P: MatchAction = { type: "point", winner: "player" };
// 48 points for the player win best_of_3_sets 6:0 6:0.
const FINISHED_MATCH: MatchAction[] = Array.from({ length: 48 }, () => P);

let fake: FakeSupabase;
let warn: MockInstance<typeof console.warn>;

beforeEach(() => {
  fake = createFakeSupabase({
    matches: [
      {
        id: MATCH_ID,
        player_id: "22222222-2222-4222-8222-222222222222",
        format: "best_of_3_sets",
        with_advantage: true,
        first_server: "player",
        events: [],
        revision: 0,
      },
    ],
  });
  setActiveFakeSupabase(fake);
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  setActiveFakeSupabase(null);
  vi.restoreAllMocks();
});

function put(id: string, body: string, headers: Record<string, string> = {}) {
  const request = new Request(`http://localhost/api/matches/${encodeURIComponent(id)}/log`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...headers },
    body,
  });
  const context = { params: { id }, request, cookies: {}, locals: { user: { id: USER_ID } } } as unknown as APIContext;
  return PUT(context);
}

function logBody(events: unknown, baseRevision = 0) {
  return JSON.stringify({ base_revision: baseRevision, events });
}

// Every 4xx path of the route, as [name, match id, body, headers, status, code].
const REJECTION_CASES: [string, string, string, Record<string, string>, number, LogRejectionCode][] = [
  ["an id that is not a uuid", "not-a-uuid", logBody([P]), {}, 404, "match_not_found"],
  ["a missing match", MISSING_MATCH_ID, logBody([P]), {}, 404, "match_not_found"],
  ["an oversized body", MATCH_ID, logBody([P]), { "Content-Length": "200000" }, 413, "payload_too_large"],
  ["malformed JSON", MATCH_ID, "{not json", {}, 400, "invalid_body"],
  ["a body without base_revision", MATCH_ID, JSON.stringify({ events: [P] }), {}, 400, "invalid_body"],
  ["an unknown action", MATCH_ID, logBody([{ type: "point", winner: "nobody" }]), {}, 400, "invalid_log"],
  ["an action after the match end", MATCH_ID, logBody([...FINISHED_MATCH, P]), {}, 400, "action_after_match_end"],
  [
    "an impossible game score",
    MATCH_ID,
    logBody([{ type: "game_score", player: 5, opponent: 2 }]),
    {},
    400,
    "invalid_game_score",
  ],
];

describe("PUT /api/matches/[id]/log rejections", () => {
  // Catches: a code the queue treats as permanent that no test drives through the real route.
  it("drives every code in LOG_REJECTION_CODES through the route", () => {
    expect(new Set(REJECTION_CASES.map(([, , , , , code]) => code))).toEqual(new Set(LOG_REJECTION_CODES));
  });

  it.each(REJECTION_CASES)("logs a warning without the log for %s", async (_name, id, body, headers, status, code) => {
    const response = await put(id, body, headers);

    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: code });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("Rejected a match log request", {
      route: "log",
      method: "PUT",
      matchId: id,
      userId: USER_ID,
      error: code,
      status,
    });
    // The log itself (the parent's data) never reaches the server log.
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain('"events"');
    expect(logged).not.toContain('"type"');
    expect(logged).not.toContain('"winner"');
    expect(fake.writes.matches).toBe(0);
  });

  it("clips an oversized match id in the warning", async () => {
    const id = "x".repeat(200);
    const response = await put(id, logBody([P]));

    expect(response.status).toBe(404);
    expect(warn).toHaveBeenCalledWith(
      "Rejected a match log request",
      expect.objectContaining({ matchId: "x".repeat(64), error: "match_not_found" }),
    );
  });

  it("does not warn on a save or a conflict", async () => {
    expect((await put(MATCH_ID, logBody([P]))).status).toBe(200);
    expect((await put(MATCH_ID, logBody([{ type: "switch_server" }]))).status).toBe(409);
    expect(warn).not.toHaveBeenCalled();
  });
});
