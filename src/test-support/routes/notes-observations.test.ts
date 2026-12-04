import type { APIContext, APIRoute } from "astro";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { NOTES_REJECTION_CODES, type NotesRejectionCode } from "@/lib/services/match-notes";
import { createFakeSupabase, type FakeSupabase, setActiveFakeSupabase } from "@/test-support/fake-supabase";
import { DELETE as deleteNote, PUT as putNote } from "@/pages/api/matches/[id]/notes/[noteId]";
import {
  DELETE as deleteObservation,
  PUT as putObservation,
} from "@/pages/api/matches/[id]/observations/[observationId]";

// The real module imports astro:env/server, which Vitest cannot resolve; the routes get the fake instead.
vi.mock("@/lib/supabase", () => import("@/test-support/fake-supabase"));

const MATCH_ID = "11111111-1111-4111-8111-111111111111";
const MISSING_MATCH_ID = "33333333-3333-4333-8333-333333333333";
const PLAYER_1 = "22222222-2222-4222-8222-222222222222";
const PLAYER_2 = "66666666-6666-4666-8666-666666666666";
const GOAL_P1 = "77777777-7777-4777-8777-777777777777";
const GOAL_P2 = "88888888-8888-4888-8888-888888888888";
const MISSING_GOAL = "99999999-9999-4999-8999-999999999999";
const NOTE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SEEDED_NOTE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OBSERVATION_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const USER_ID = "00000000-0000-4000-8000-0000000000aa";
// Distinctive, so the assertion that the note never reaches the server log cannot pass by accident.
const NOTE_TEXT = "Forehand secret xyzzy";

let fake: FakeSupabase;
let warn: MockInstance<typeof console.warn>;

beforeEach(() => {
  fake = createFakeSupabase({
    matches: [
      {
        id: MATCH_ID,
        player_id: PLAYER_1,
        format: "best_of_3_sets",
        with_advantage: true,
        first_server: "player",
        events: [],
        revision: 0,
      },
    ],
    // Both players belong to the same account; only GOAL_P1 belongs to the match's player.
    goals: [
      { id: GOAL_P1, player_id: PLAYER_1 },
      { id: GOAL_P2, player_id: PLAYER_2 },
    ],
    notes: [{ id: SEEDED_NOTE_ID, match_id: MATCH_ID, text: NOTE_TEXT }],
  });
  setActiveFakeSupabase(fake);
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  setActiveFakeSupabase(null);
  vi.restoreAllMocks();
});

function call(
  handler: APIRoute,
  method: "PUT" | "DELETE",
  path: string,
  params: Record<string, string>,
  body?: string,
  headers: Record<string, string> = {},
) {
  const request = new Request(`http://localhost${path}`, {
    method,
    headers: body === undefined ? headers : { "Content-Type": "application/json", ...headers },
    body,
  });
  const context = { params, request, cookies: {}, locals: { user: { id: USER_ID } } } as unknown as APIContext;
  return handler(context);
}

function noteRequest(
  handler: APIRoute,
  method: "PUT" | "DELETE",
  matchId: string,
  noteId: string,
  body?: string,
  headers: Record<string, string> = {},
) {
  const path = `/api/matches/${encodeURIComponent(matchId)}/notes/${encodeURIComponent(noteId)}`;
  return call(handler, method, path, { id: matchId, noteId }, body, headers);
}

function observationRequest(
  matchId: string,
  observationId: string,
  body: string,
  headers: Record<string, string> = {},
) {
  const path = `/api/matches/${encodeURIComponent(matchId)}/observations/${encodeURIComponent(observationId)}`;
  return call(putObservation, "PUT", path, { id: matchId, observationId }, body, headers);
}

function deleteObservationRequest(matchId: string, observationId: string) {
  const path = `/api/matches/${encodeURIComponent(matchId)}/observations/${encodeURIComponent(observationId)}`;
  return call(deleteObservation, "DELETE", path, { id: matchId, observationId });
}

function noteBody(text: unknown) {
  return JSON.stringify({ text });
}

function observationBody(goalId: unknown) {
  return JSON.stringify({ goal_id: goalId });
}

// Every 4xx path of PUT notes, as [name, match id, note id, body, headers, status, code].
const NOTE_REJECTION_CASES: [string, string, string, string, Record<string, string>, number, NotesRejectionCode][] = [
  ["a match id that is not a uuid", "not-a-uuid", NOTE_ID, noteBody(NOTE_TEXT), {}, 404, "not_found"],
  ["a note id that is not a uuid", MATCH_ID, "not-a-uuid", noteBody(NOTE_TEXT), {}, 404, "not_found"],
  ["an oversized body", MATCH_ID, NOTE_ID, noteBody(NOTE_TEXT), { "Content-Length": "4097" }, 413, "payload_too_large"],
  ["malformed JSON", MATCH_ID, NOTE_ID, `{"text": "${NOTE_TEXT}"`, {}, 400, "invalid_body"],
  ["a body without text", MATCH_ID, NOTE_ID, JSON.stringify({ note: NOTE_TEXT }), {}, 400, "invalid_body"],
  ["text that is not a string", MATCH_ID, NOTE_ID, noteBody([NOTE_TEXT]), {}, 400, "invalid_body"],
  ["whitespace-only text", MATCH_ID, NOTE_ID, noteBody(" \t\n "), {}, 400, "text_empty"],
  // Boundary of the length limit; the accepted pair of 200 characters is below.
  [
    "201 characters",
    MATCH_ID,
    NOTE_ID,
    noteBody(`${NOTE_TEXT} ${"a".repeat(200 - NOTE_TEXT.length)}`),
    {},
    400,
    "text_too_long",
  ],
  ["a missing match", MISSING_MATCH_ID, NOTE_ID, noteBody(NOTE_TEXT), {}, 404, "match_not_found"],
];

// Every 4xx path of PUT observations, as [name, match id, observation id, body, headers, status, code].
const OBSERVATION_REJECTION_CASES: [
  string,
  string,
  string,
  string,
  Record<string, string>,
  number,
  NotesRejectionCode,
][] = [
  ["a match id that is not a uuid", "not-a-uuid", OBSERVATION_ID, observationBody(GOAL_P1), {}, 404, "not_found"],
  ["an observation id that is not a uuid", MATCH_ID, "not-a-uuid", observationBody(GOAL_P1), {}, 404, "not_found"],
  [
    "an oversized body",
    MATCH_ID,
    OBSERVATION_ID,
    observationBody(GOAL_P1),
    { "Content-Length": "1025" },
    413,
    "payload_too_large",
  ],
  ["malformed JSON", MATCH_ID, OBSERVATION_ID, `{"goal_id": "${GOAL_P1}"`, {}, 400, "invalid_body"],
  ["a goal_id that is not a uuid", MATCH_ID, OBSERVATION_ID, observationBody("not-a-uuid"), {}, 400, "invalid_body"],
  ["a missing match", MISSING_MATCH_ID, OBSERVATION_ID, observationBody(GOAL_P1), {}, 404, "match_not_found"],
  ["a missing goal", MATCH_ID, OBSERVATION_ID, observationBody(MISSING_GOAL), {}, 404, "goal_not_found"],
  // Would link player 2's goal to player 1's match, a state that must never be stored.
  ["a goal of another player", MATCH_ID, OBSERVATION_ID, observationBody(GOAL_P2), {}, 404, "goal_not_found"],
];

describe("notes and observations rejection codes", () => {
  // Catches: a code the queue treats as permanent that no test drives through a real route.
  it("drives every code in NOTES_REJECTION_CODES through a route", () => {
    const codes = [...NOTE_REJECTION_CASES, ...OBSERVATION_REJECTION_CASES].map(([, , , , , , code]) => code);
    expect(new Set(codes)).toEqual(new Set(NOTES_REJECTION_CODES));
  });
});

describe("PUT /api/matches/[id]/notes/[noteId]", () => {
  // Catches: a refused note that leaves no trace in the server log, or one that leaks the parent's text.
  it.each(NOTE_REJECTION_CASES)(
    "logs a warning without the note for %s",
    async (_name, matchId, noteId, body, headers, status, code) => {
      const response = await noteRequest(putNote, "PUT", matchId, noteId, body, headers);

      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error: code });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith("Rejected a match note request", {
        route: "notes",
        method: "PUT",
        matchId,
        noteId,
        userId: USER_ID,
        error: code,
        status,
      });
      // The note itself (the parent's data) never reaches the server log.
      expect(JSON.stringify(warn.mock.calls)).not.toContain("xyzzy");
      expect(fake.writes.match_notes).toBe(0);
    },
  );

  // Catches: a length limit tightened below the 200 characters the database allows.
  it("accepts 200 characters", async () => {
    const text = `${NOTE_TEXT} ${"a".repeat(199 - NOTE_TEXT.length)}`;
    expect(Array.from(text)).toHaveLength(200);

    const response = await noteRequest(putNote, "PUT", MATCH_ID, NOTE_ID, noteBody(text));

    expect(response.status).toBe(200);
    expect(fake.writes.match_notes).toBe(1);
    expect(warn).not.toHaveBeenCalled();
  });

  // Catches: the limit counted in UTF-16 units instead of code points (like Postgres char_length),
  // which would refuse a 200-character note with emoji that the database accepts.
  it("accepts 200 characters outside the BMP", async () => {
    const text = "🎾".repeat(200);
    expect(text).toHaveLength(400);

    const response = await noteRequest(putNote, "PUT", MATCH_ID, NOTE_ID, noteBody(text));

    expect(response.status).toBe(200);
    expect(fake.writes.match_notes).toBe(1);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/matches/[id]/notes/[noteId]", () => {
  // Catches: a delete with a malformed id reaching the database or leaving no trace in the log.
  it.each([
    ["a match id that is not a uuid", "not-a-uuid", SEEDED_NOTE_ID],
    ["a note id that is not a uuid", MATCH_ID, "not-a-uuid"],
  ])("rejects %s without a write", async (_name, matchId, noteId) => {
    const response = await noteRequest(deleteNote, "DELETE", matchId, noteId);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("Rejected a match note request", {
      route: "notes",
      method: "DELETE",
      matchId,
      noteId,
      userId: USER_ID,
      error: "not_found",
      status: 404,
    });
    expect(fake.writes.match_notes).toBe(0);
    expect(fake.notes()).toHaveLength(1);
  });
});

describe("PUT /api/matches/[id]/observations/[observationId]", () => {
  // Catches: a refused observation that leaves no trace in the server log, or one stored anyway.
  it.each(OBSERVATION_REJECTION_CASES)(
    "logs a warning for %s",
    async (_name, matchId, observationId, body, headers, status, code) => {
      const response = await observationRequest(matchId, observationId, body, headers);

      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error: code });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith("Rejected a match observation request", {
        route: "observations",
        method: "PUT",
        matchId,
        observationId,
        userId: USER_ID,
        error: code,
        status,
      });
      expect(fake.writes.match_observations).toBe(0);
    },
  );

  // Catches: an ownership check so strict that the match player's own goal is refused.
  it("accepts a goal of the match's player", async () => {
    const response = await observationRequest(MATCH_ID, OBSERVATION_ID, observationBody(GOAL_P1));

    expect(response.status).toBe(200);
    expect(fake.writes.match_observations).toBe(1);
    expect(fake.observations()).toEqual([
      { id: OBSERVATION_ID, match_id: MATCH_ID, player_id: PLAYER_1, goal_id: GOAL_P1 },
    ]);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/matches/[id]/observations/[observationId]", () => {
  // Catches: a delete with a malformed id reaching the database or leaving no trace in the log.
  it.each([
    ["a match id that is not a uuid", "not-a-uuid", OBSERVATION_ID],
    ["an observation id that is not a uuid", MATCH_ID, "not-a-uuid"],
  ])("rejects %s without a write", async (_name, matchId, observationId) => {
    const response = await deleteObservationRequest(matchId, observationId);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("Rejected a match observation request", {
      route: "observations",
      method: "DELETE",
      matchId,
      observationId,
      userId: USER_ID,
      error: "not_found",
      status: 404,
    });
    expect(fake.writes.match_observations).toBe(0);
  });
});
