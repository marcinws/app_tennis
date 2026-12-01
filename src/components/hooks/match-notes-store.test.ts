// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notesStorageKey } from "@/lib/services/match-notes";
import { createSyncHarness, type SyncHarness } from "@/test-support/sync-harness";
import { createMatchNotesStore } from "./match-notes-store";

// The real module imports astro:env/server, which Vitest cannot resolve; the routes get the fake instead.
vi.mock("@/lib/supabase", () => import("@/test-support/fake-supabase"));

const MATCH_ID = "11111111-1111-4111-8111-111111111111";
const PLAYER_ID = "22222222-2222-4222-8222-222222222222";
const GOAL_ID = "33333333-3333-4333-8333-333333333333";

let harness: SyncHarness;
let store: ReturnType<typeof createMatchNotesStore>;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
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
  store = createMatchNotesStore(MATCH_ID, { observations: [], notes: [] });
});

afterEach(() => {
  store.stop();
  harness.dispose();
  vi.useRealTimers();
  localStorage.clear();
});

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
  });
});
