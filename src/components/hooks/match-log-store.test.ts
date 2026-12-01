// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storageKey } from "@/lib/services/match-sync";
import { createSyncHarness, type SyncHarness } from "@/test-support/sync-harness";
import { createMatchLogStore } from "./match-log-store";

// The real module imports astro:env/server, which Vitest cannot resolve; the routes get the fake instead.
vi.mock("@/lib/supabase", () => import("@/test-support/fake-supabase"));

const MATCH_ID = "11111111-1111-4111-8111-111111111111";
const PLAYER_ID = "22222222-2222-4222-8222-222222222222";

let harness: SyncHarness;
let store: ReturnType<typeof createMatchLogStore>;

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
  });
  store = createMatchLogStore(MATCH_ID, { actions: [], revision: 0 });
});

afterEach(() => {
  store.stop();
  harness.dispose();
  vi.useRealTimers();
  localStorage.clear();
});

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
  });
});
