import type { APIContext } from "astro";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { LOG_REJECTION_CODES, type LogRejectionCode } from "@/lib/services/match-sync";
import type { MatchAction } from "@/lib/services/scoring";
import { createFakeSupabase, type FakeSupabase, setActiveFakeSupabase } from "@/test-support/fake-supabase";
import { PUT } from "@/pages/api/matches/[id]/log";

// The real module imports astro:env/server, which Vitest cannot resolve; the route gets the fake instead.
vi.mock("@/lib/supabase", () => import("@/test-support/fake-supabase"));

const MATCH_ID = "11111111-1111-4111-8111-111111111111";
const SHORT_NO_AD_MATCH_ID = "44444444-4444-4444-8444-444444444444";
const SUPER_TIEBREAK_MATCH_ID = "55555555-5555-4555-8555-555555555555";
const MISSING_MATCH_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "00000000-0000-4000-8000-0000000000aa";
const P: MatchAction = { type: "point", winner: "player" };
// 48 points for the player win best_of_3_sets 6:0 6:0.
const FINISHED_MATCH: MatchAction[] = Array.from({ length: 48 }, () => P);
const SWITCH: MatchAction = { type: "switch_server" };

type Side = "player" | "opponent";

// Four straight points per game, so each game goes to the given side whatever the advantage rule.
function gamesFor(...winners: Side[]): MatchAction[] {
  return winners.flatMap((winner) => Array.from({ length: 4 }, (): MatchAction => ({ type: "point", winner })));
}

// Games alternately won by the player and the opponent, ending at n:n in games.
function levelGames(n: number): MatchAction[] {
  return gamesFor(...Array.from({ length: n }, (): Side[] => ["player", "opponent"]).flat());
}

function repeat<T>(item: T, count: number): T[] {
  return Array.from({ length: count }, () => item);
}

function gameScore(player: number, opponent: number): MatchAction {
  return { type: "game_score", player, opponent };
}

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
      {
        id: SHORT_NO_AD_MATCH_ID,
        player_id: "22222222-2222-4222-8222-222222222222",
        format: "short_sets",
        with_advantage: false,
        first_server: "player",
        events: [],
        revision: 0,
      },
      {
        id: SUPER_TIEBREAK_MATCH_ID,
        player_id: "22222222-2222-4222-8222-222222222222",
        format: "two_sets_super_tiebreak",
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
  // Boundaries of the log parser and the body schema; each has an accepted pair in ACCEPTED_BOUNDARY_CASES.
  ["2001 actions", MATCH_ID, logBody(repeat(SWITCH, 2001)), {}, 400, "invalid_log"],
  ["a game_score count of 100", MATCH_ID, logBody([gameScore(100, 98)]), {}, 400, "invalid_log"],
  ["a fractional game_score count", MATCH_ID, logBody([gameScore(1.5, 0)]), {}, 400, "invalid_log"],
  ["events as an object", MATCH_ID, logBody({ 0: P }), {}, 400, "invalid_log"],
  ["a negative base_revision", MATCH_ID, logBody([P], -1), {}, 400, "invalid_body"],
  ["a fractional base_revision", MATCH_ID, logBody([P], 1.5), {}, 400, "invalid_body"],
];

// The nearest accepted value for each boundary above, so over-strict parsing turns red too.
const ACCEPTED_BOUNDARY_CASES: [string, MatchAction[]][] = [
  // switch_server never ends the match, so a log of exactly the maximum length is legal.
  ["2000 actions", repeat(SWITCH, 2000)],
  // Reachable after a long deuce game: the opponent levelled at 97:97, then the player won two points.
  ["a game_score of 99:97 in an advantage game", [gameScore(99, 97)]],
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

describe("PUT /api/matches/[id]/log boundaries", () => {
  // Catches: a parser or body limit tightened below the legal maximum.
  it.each(ACCEPTED_BOUNDARY_CASES)("accepts %s", async (_name, events) => {
    const response = await put(MATCH_ID, logBody(events));

    expect(response.status).toBe(200);
    expect(fake.writes.matches).toBe(1);
    expect(warn).not.toHaveBeenCalled();
  });

  // Catches: unvalidated client fields stored in the match log as received.
  it("stores an action without its unknown keys", async () => {
    const response = await put(MATCH_ID, logBody([{ type: "point", winner: "player", note: "extra" }]));

    expect(response.status).toBe(200);
    expect(fake.match(MATCH_ID)?.events).toEqual([P]);
  });
});

// Game scores that depend on the format stored with the match, as
// [name, match id, prefix, rejected score, nearest accepted score]. Expectations follow the rules of tennis.
const FORMAT_CASES: [string, string, MatchAction[], [number, number], [number, number]][] = [
  // A no-advantage game ends on the fourth point, so 4:3 is final and 5:3 cannot happen.
  ["a no-advantage game in short_sets", SHORT_NO_AD_MATCH_ID, [], [5, 3], [4, 3]],
  // The tie-break at 6:6 ends at 7:5, so 8:5 cannot happen; 8:6 needs the two-point lead.
  ["a tie-break in best_of_3_sets", MATCH_ID, levelGames(6), [8, 5], [8, 6]],
  // short_sets plays its tie-break at 4:4, still to 7.
  ["a tie-break in short_sets", SHORT_NO_AD_MATCH_ID, levelGames(4), [8, 5], [7, 5]],
  // At one set all the super tie-break to 10 replaces the third set and ends at 10:8.
  [
    "a super tie-break in two_sets_super_tiebreak",
    SUPER_TIEBREAK_MATCH_ID,
    // Set one 6:0 to the player, set two 6:0 to the opponent.
    gamesFor(...repeat<Side>("player", 6), ...repeat<Side>("opponent", 6)),
    [11, 8],
    [10, 8],
  ],
];

describe("PUT /api/matches/[id]/log format rules", () => {
  // Catches: the route validating game scores against a default format instead of the stored one.
  it.each(FORMAT_CASES)("rejects an impossible score in %s", async (_name, id, prefix, [player, opponent]) => {
    const response = await put(id, logBody([...prefix, gameScore(player, opponent)]));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_game_score" });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("Rejected a match log request", {
      route: "log",
      method: "PUT",
      matchId: id,
      userId: USER_ID,
      error: "invalid_game_score",
      status: 400,
    });
    expect(fake.writes.matches).toBe(0);
  });

  // Catches: over-strict validation refusing the nearest legal score.
  it.each(FORMAT_CASES)("accepts the nearest legal score in %s", async (_name, id, prefix, _rejected, accepted) => {
    const response = await put(id, logBody([...prefix, gameScore(...accepted)]));

    expect(response.status).toBe(200);
    expect(fake.writes.matches).toBe(1);
  });

  // Catches: the route ignoring with_advantage, which would refuse 5:3 after deuce.
  it("accepts 5:3 in an advantage game", async () => {
    const response = await put(MATCH_ID, logBody([gameScore(5, 3)]));

    expect(response.status).toBe(200);
    expect(fake.writes.matches).toBe(1);
  });
});
