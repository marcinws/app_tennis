// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { notesStorageKey, type NotesOp } from "@/lib/services/match-notes";
import { createSyncHarness, fetchScript, reload, type SyncHarness } from "@/test-support/sync-harness";
import { createMatchNotesStore } from "./match-notes-store";

// The real module imports astro:env/server, which Vitest cannot resolve; the routes get the fake instead.
vi.mock("@/lib/supabase", () => import("@/test-support/fake-supabase"));

const MATCH_ID = "11111111-1111-4111-8111-111111111111";
const PLAYER_ID = "22222222-2222-4222-8222-222222222222";
const GOAL_ID = "33333333-3333-4333-8333-333333333333";
// A valid uuid with no goal row behind it.
const MISSING_GOAL_ID = "44444444-4444-4444-8444-444444444444";
const NOTES_PATH = `/api/matches/${MATCH_ID}/notes`;
const OBSERVATIONS_PATH = `/api/matches/${MATCH_ID}/observations`;
const STALLED = "Match note sync stalled on a client error";
const REJECTED = "Server rejected a match note operation";

let harness: SyncHarness;
let store: ReturnType<typeof createMatchNotesStore>;
let consoleError: MockInstance<typeof console.error>;
let consoleWarn: MockInstance<typeof console.warn>;

function createStore() {
  return createMatchNotesStore(MATCH_ID, { observations: [], notes: [] });
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  // The store logs every failed request; the tests assert its effects and the lines that matter.
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  // The routes log every 4xx they return.
  consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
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
    goals: [{ id: GOAL_ID, player_id: PLAYER_ID }],
  });
  store = createStore();
});

afterEach(() => {
  store.stop();
  harness.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

// The phone's queue as stored, or null when the key was dropped.
function phoneQueue(): NotesOp[] | null {
  const raw = localStorage.getItem(notesStorageKey(MATCH_ID));
  return raw === null ? null : (JSON.parse(raw) as { version: 1; queue: NotesOp[] }).queue;
}

function rejectedList(): unknown {
  const raw = localStorage.getItem(`${notesStorageKey(MATCH_ID)}:rejected`);
  return raw === null ? null : (JSON.parse(raw) as unknown);
}

// Ids in the order the screen shows them.
function shownIds() {
  const { state } = store.getSnapshot();
  return { notes: state.notes.map((note) => note.id), observations: state.observations.map((item) => item.id) };
}

function lastNoteId(): string {
  const id = store.getSnapshot().state.notes.at(-1)?.id;
  if (id === undefined) {
    throw new Error("no note on screen");
  }
  return id;
}

function lastObservationId(): string {
  const id = store.getSnapshot().state.observations.at(-1)?.id;
  if (id === undefined) {
    throw new Error("no observation on screen");
  }
  return id;
}

function passedRequests(): string[] {
  return harness.requests.filter((request) => request.script === "pass").map(({ method, path }) => `${method} ${path}`);
}

function goOnline() {
  harness.setDefault(fetchScript.pass);
  window.dispatchEvent(new Event("online"));
}

function loggedLines(message: string) {
  return consoleError.mock.calls.filter(([first]) => first === message);
}

describe("match notes store with the real notes and observations routes", () => {
  it("saves a note and an observation once each and drops the phone's queue", async () => {
    store.start();
    await harness.settle();
    expect(harness.requests).toEqual([]);

    store.addNote("Dobry serwis");
    store.addObservation(GOAL_ID);
    await harness.settle();

    expect(harness.fake.notes()).toEqual([
      { id: expect.any(String) as string, match_id: MATCH_ID, text: "Dobry serwis" },
    ]);
    expect(harness.fake.observations()).toEqual([
      { id: expect.any(String) as string, match_id: MATCH_ID, player_id: PLAYER_ID, goal_id: GOAL_ID },
    ]);
    expect(harness.fake.writes).toEqual({ matches: 0, match_notes: 1, match_observations: 1 });
    expect(localStorage.getItem(notesStorageKey(MATCH_ID))).toBeNull();
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
    expect(harness.requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      `PUT /api/matches/${MATCH_ID}/notes/${harness.fake.notes()[0].id}`,
      `PUT /api/matches/${MATCH_ID}/observations/${harness.fake.observations()[0].id}`,
    ]);
    // The console is silenced for the failure tests; a clean save must not log anything.
    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();
  });

  // 1. Catches: an entry lost on a network error, or entries sent in another order than added.
  it("keeps entries added offline and saves them once each, in order, when the phone is back online", async () => {
    harness.setDefault(fetchScript.offline);
    store.start();
    store.addNote("Dobry serwis");
    const noteId = lastNoteId();
    store.addObservation(GOAL_ID);
    const firstObservationId = lastObservationId();
    store.addObservation(GOAL_ID);
    const secondObservationId = lastObservationId();
    await harness.settle();

    expect(phoneQueue()).toEqual([
      { type: "put_note", note: { id: noteId, text: "Dobry serwis", created_at: expect.any(String) as string } },
      { type: "put_observation", observation: { id: firstObservationId, goal_id: GOAL_ID } },
      { type: "put_observation", observation: { id: secondObservationId, goal_id: GOAL_ID } },
    ]);
    expect(harness.fake.writes).toEqual({ matches: 0, match_notes: 0, match_observations: 0 });
    // The screen shows all three as not yet confirmed.
    expect(shownIds()).toEqual({ notes: [noteId], observations: [firstObservationId, secondObservationId] });
    expect(store.getSnapshot().pending).toEqual(new Set([noteId, firstObservationId, secondObservationId]));
    expect(store.getSnapshot().status).toEqual({ kind: "waiting" });

    goOnline();
    await harness.settle();

    expect(passedRequests()).toEqual([
      `PUT ${NOTES_PATH}/${noteId}`,
      `PUT ${OBSERVATIONS_PATH}/${firstObservationId}`,
      `PUT ${OBSERVATIONS_PATH}/${secondObservationId}`,
    ]);
    expect(harness.fake.notes()).toEqual([{ id: noteId, match_id: MATCH_ID, text: "Dobry serwis" }]);
    expect(harness.fake.observations()).toEqual([
      { id: firstObservationId, match_id: MATCH_ID, player_id: PLAYER_ID, goal_id: GOAL_ID },
      { id: secondObservationId, match_id: MATCH_ID, player_id: PLAYER_ID, goal_id: GOAL_ID },
    ]);
    expect(harness.fake.writes).toEqual({ matches: 0, match_notes: 1, match_observations: 2 });
    expect(phoneQueue()).toBeNull();
    expect(shownIds()).toEqual({ notes: [noteId], observations: [firstObservationId, secondObservationId] });
    expect(store.getSnapshot().pending).toEqual(new Set());
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
  });

  // 2. Catches: a duplicate row after a lost response, or the entry kept in the queue forever (23505 → 200).
  it.each([
    [
      "a note",
      () => {
        store.addNote("Dobry serwis");
        return lastNoteId();
      },
      () => harness.fake.notes().map((row) => row.id),
      { matches: 0, match_notes: 1, match_observations: 0 },
    ],
    [
      "an observation",
      () => {
        store.addObservation(GOAL_ID);
        return lastObservationId();
      },
      () => harness.fake.observations().map((row) => row.id),
      { matches: 0, match_notes: 0, match_observations: 1 },
    ],
  ])("saves %s once when the response to its PUT is lost", async (_name, add, rowIds, writes) => {
    harness.script(fetchScript.lostResponse);
    store.start();
    const id = add();
    await harness.settle();

    // The server saved it, the phone does not know yet.
    expect(rowIds()).toEqual([id]);
    expect(harness.fake.writes).toEqual(writes);
    expect(phoneQueue()).toHaveLength(1);
    expect(store.getSnapshot().pending).toEqual(new Set([id]));

    await harness.settle(1000);

    expect(harness.requests.map((request) => request.script)).toEqual(["lostResponse", "pass"]);
    expect(rowIds()).toEqual([id]);
    // Not 2: the repeated insert hits the primary key and the route answers 200.
    expect(harness.fake.writes).toEqual(writes);
    expect(phoneQueue()).toBeNull();
    expect(store.getSnapshot().pending).toEqual(new Set());
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
  });

  // 3. Catches: an entry removed from the queue on a transient error.
  it.each([
    [500, { error: "save_failed" }, "save_failed"],
    [503, { error: "auth_unavailable" }, "auth_unavailable"],
    [408, null, "http_408"],
    [429, null, "http_429"],
  ] as const)("keeps the entry and retries with backoff on %i, then saves it once", async (status, body, detail) => {
    const failure = fetchScript.respond(status, body);
    harness.script(failure, failure, failure);
    store.start();
    store.addNote("Dobry serwis");
    const noteId = lastNoteId();
    await harness.settle();

    const queued = [
      { type: "put_note", note: { id: noteId, text: "Dobry serwis", created_at: expect.any(String) as string } },
    ];
    expect(harness.requests).toHaveLength(1);
    expect(store.getSnapshot().status).toEqual({ kind: "error", detail });
    expect(phoneQueue()).toEqual(queued);
    expect(shownIds().notes).toEqual([noteId]);
    expect(harness.fake.writes.match_notes).toBe(0);

    // Second attempt after 1 s, third 2 s later.
    await harness.settle(999);
    expect(harness.requests).toHaveLength(1);
    await harness.settle(1);
    expect(harness.requests).toHaveLength(2);
    await harness.settle(2000);
    expect(harness.requests).toHaveLength(3);
    expect(store.getSnapshot().status).toEqual({ kind: "error", detail });
    expect(phoneQueue()).toEqual(queued);
    expect(harness.fake.writes.match_notes).toBe(0);

    // The route is back for the fourth attempt, 4 s later.
    await harness.settle(4000);
    expect(harness.requests).toHaveLength(4);
    expect(harness.fake.notes()).toEqual([{ id: noteId, match_id: MATCH_ID, text: "Dobry serwis" }]);
    expect(harness.fake.writes.match_notes).toBe(1);
    expect(phoneQueue()).toBeNull();
    expect(shownIds().notes).toEqual([noteId]);
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
    expect(rejectedList()).toBeNull();
  });

  // 4. Catches: a regression of the 2026-11-26 fix, i.e. a foreign 4xx dropping the entry as if the route refused it.
  it.each([
    ["a foreign 403 page", fetchScript.respond(403, "<html><body>Forbidden</body></html>"), 403, "http_403"],
    ["a 404 without a route code", fetchScript.respond(404, { message: "Not Found" }), 404, "http_404"],
  ] as const)("keeps the entry and retries on %s, logging the stall once", async (_name, failure, status, detail) => {
    harness.script(failure, failure, failure);
    store.start();
    store.addNote("Dobry serwis");
    const noteId = lastNoteId();
    await harness.settle(1000 + 2000);

    expect(harness.requests).toHaveLength(3);
    expect(store.getSnapshot().status).toEqual({ kind: "error", detail });
    expect(phoneQueue()).toEqual([
      { type: "put_note", note: { id: noteId, text: "Dobry serwis", created_at: expect.any(String) as string } },
    ]);
    expect(shownIds().notes).toEqual([noteId]);
    expect(harness.fake.writes.match_notes).toBe(0);
    expect(rejectedList()).toBeNull();
    // One line for the whole series of retries, none as a rejection.
    expect(loggedLines(STALLED)).toEqual([
      [STALLED, { matchId: MATCH_ID, opType: "put_note", status, reason: detail }],
    ]);
    expect(loggedLines(REJECTED)).toEqual([]);

    // The route is back for the fourth attempt.
    await harness.settle(4000);
    expect(harness.requests).toHaveLength(4);
    expect(harness.fake.notes()).toEqual([{ id: noteId, match_id: MATCH_ID, text: "Dobry serwis" }]);
    expect(harness.fake.writes.match_notes).toBe(1);
    expect(phoneQueue()).toBeNull();
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
    expect(loggedLines(STALLED)).toHaveLength(1);
  });

  // 5. Catches: an entry the route refuses removed without a trace, or retried forever.
  it("drops an observation for a missing goal from the queue and the screen and keeps it as rejected", async () => {
    store.start();
    store.addObservation(MISSING_GOAL_ID);
    const observationId = lastObservationId();
    await harness.settle();

    // The real route answers 404 goal_not_found after the foreign key violation.
    expect(harness.requests.map((request) => request.script)).toEqual(["pass"]);
    expect(consoleWarn).toHaveBeenCalledWith(
      "Rejected a match observation request",
      expect.objectContaining({ observationId, error: "goal_not_found", status: 404 }),
    );
    expect(harness.fake.observations()).toEqual([]);
    expect(harness.fake.writes.match_observations).toBe(0);
    expect(phoneQueue()).toBeNull();
    expect(rejectedList()).toEqual([
      {
        op: { type: "put_observation", observation: { id: observationId, goal_id: MISSING_GOAL_ID } },
        error: "goal_not_found",
      },
    ]);
    expect(shownIds().observations).toEqual([]);
    expect(store.getSnapshot().status).toEqual({ kind: "rejected", detail: "goal_not_found" });
    expect(loggedLines(REJECTED)).toHaveLength(1);

    // Neither time nor `online` sends it again.
    goOnline();
    await harness.settle(60_000);
    expect(harness.requests).toHaveLength(1);
    expect(store.getSnapshot().status).toEqual({ kind: "rejected", detail: "goal_not_found" });
  });

  describe("delete before the add is confirmed", () => {
    // 6. Catches: a delete of a never-sent add reaching the server, or the pair left in the queue.
    // Offline, the head of the queue is still attempted (fetch rejects), so the note that is never sent is
    // the one queued behind it.
    it("drops an add and its delete when the add was never sent", async () => {
      harness.setDefault(fetchScript.offline);
      store.start();
      store.addNote("Pierwsza");
      const headId = lastNoteId();
      await harness.settle();
      store.addNote("Druga");
      const noteId = lastNoteId();
      store.removeNote(noteId);
      await harness.settle();

      expect(phoneQueue()).toEqual([
        { type: "put_note", note: { id: headId, text: "Pierwsza", created_at: expect.any(String) as string } },
      ]);
      expect(shownIds().notes).toEqual([headId]);

      goOnline();
      await harness.settle();

      // No request ever named the cancelled note.
      expect(harness.requests.filter((request) => request.path.endsWith(noteId))).toEqual([]);
      expect(passedRequests()).toEqual([`PUT ${NOTES_PATH}/${headId}`]);
      expect(harness.fake.notes()).toEqual([{ id: headId, match_id: MATCH_ID, text: "Pierwsza" }]);
      expect(harness.fake.writes.match_notes).toBe(1);
      expect(phoneQueue()).toBeNull();
      expect(store.getSnapshot().status).toEqual({ kind: "saved" });
    });

    // 6 (variant). Catches: an orphaned row on the server when the add was saved but its response was lost.
    it("removes the row on the server when a note whose PUT response was lost is deleted and the page reloads", async () => {
      harness.script(fetchScript.lostResponse);
      harness.setDefault(fetchScript.offline);
      store.start();
      store.addNote("Dobry serwis");
      const noteId = lastNoteId();
      await harness.settle();
      // The server has the row, the phone does not know yet.
      expect(harness.fake.notes()).toEqual([{ id: noteId, match_id: MATCH_ID, text: "Dobry serwis" }]);

      store.removeNote(noteId);
      await harness.settle();

      // The add was sent, so its delete stays in the queue instead of cancelling it.
      expect(phoneQueue()).toEqual([
        { type: "put_note", note: { id: noteId, text: "Dobry serwis", created_at: expect.any(String) as string } },
        { type: "delete_note", id: noteId },
      ]);
      expect(shownIds().notes).toEqual([]);

      harness.setDefault(fetchScript.pass);
      store = reload(store, createStore);
      expect(shownIds().notes).toEqual([]);
      await harness.settle();

      expect(passedRequests()).toEqual([`PUT ${NOTES_PATH}/${noteId}`, `DELETE ${NOTES_PATH}/${noteId}`]);
      expect(harness.fake.notes()).toEqual([]);
      // The insert from the lost response and the delete; the repeated PUT hit the primary key.
      expect(harness.fake.writes.match_notes).toBe(2);
      expect(phoneQueue()).toBeNull();
      expect(store.getSnapshot().status).toEqual({ kind: "saved" });
    });
  });

  // 7. Catches: the queue lost on a reload, or the old page still sending after it.
  it("starts from the phone's queue after a reload and saves it once the phone is back online", async () => {
    harness.setDefault(fetchScript.offline);
    store.start();
    store.addNote("Dobry serwis");
    const noteId = lastNoteId();
    store.addObservation(GOAL_ID);
    const observationId = lastObservationId();
    await harness.settle();

    store = reload(store, createStore);
    await harness.settle();

    expect(phoneQueue()).toEqual([
      { type: "put_note", note: { id: noteId, text: "Dobry serwis", created_at: expect.any(String) as string } },
      { type: "put_observation", observation: { id: observationId, goal_id: GOAL_ID } },
    ]);
    // The new page shows the queued entries on top of the (empty) server state.
    expect(shownIds()).toEqual({ notes: [noteId], observations: [observationId] });
    expect(store.getSnapshot().pending).toEqual(new Set([noteId, observationId]));
    expect(store.getSnapshot().status).toEqual({ kind: "waiting" });
    expect(harness.fake.writes).toEqual({ matches: 0, match_notes: 0, match_observations: 0 });

    goOnline();
    await harness.settle();

    // Exactly one request per entry: the stopped store sends nothing.
    expect(passedRequests()).toEqual([`PUT ${NOTES_PATH}/${noteId}`, `PUT ${OBSERVATIONS_PATH}/${observationId}`]);
    expect(harness.fake.notes()).toEqual([{ id: noteId, match_id: MATCH_ID, text: "Dobry serwis" }]);
    expect(harness.fake.observations()).toEqual([
      { id: observationId, match_id: MATCH_ID, player_id: PLAYER_ID, goal_id: GOAL_ID },
    ]);
    expect(harness.fake.writes).toEqual({ matches: 0, match_notes: 1, match_observations: 1 });
    expect(phoneQueue()).toBeNull();
    expect(store.getSnapshot().status).toEqual({ kind: "saved" });
  });
});
