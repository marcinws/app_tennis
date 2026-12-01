// In-memory stand-in for the Supabase client used by the match sync routes in tests.
// It supports exactly the query chains of src/pages/api/matches/[id]/log.ts, notes/[noteId].ts and
// observations/[observationId].ts, and throws on anything else, so a changed route query turns a
// test red instead of reading `undefined` as success. One owner only: RLS is out of scope here.

export interface FakeMatchRow {
  id: string;
  player_id: string;
  format: string;
  with_advantage: boolean;
  first_server: "player" | "opponent";
  events: unknown;
  revision: number;
}

export interface FakeGoalRow {
  id: string;
  player_id: string;
}

export interface FakeNoteRow {
  id: string;
  match_id: string;
  text: string;
}

export interface FakeObservationRow {
  id: string;
  match_id: string;
  player_id: string;
  goal_id: string;
}

export interface FakeSupabaseSeed {
  matches?: FakeMatchRow[];
  goals?: FakeGoalRow[];
  notes?: FakeNoteRow[];
  observations?: FakeObservationRow[];
}

// Successful writes per table: a matched UPDATE, an INSERT that stored a row, a DELETE that removed one.
export interface FakeWrites {
  matches: number;
  match_notes: number;
  match_observations: number;
}

interface FakeError {
  code: string;
  message: string;
  details: string | null;
  hint: string | null;
}

interface FakeResult {
  data: unknown;
  error: FakeError | null;
}

type Operation =
  | { kind: "select"; columns: string[] }
  | { kind: "update"; values: Record<string, unknown> }
  | { kind: "insert"; row: Record<string, unknown> }
  | { kind: "delete" };

type TableName = "matches" | "match_notes" | "match_observations";

const TABLES: readonly string[] = ["matches", "match_notes", "match_observations"];
const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";

function unsupported(what: string): never {
  throw new Error(`fake-supabase: unsupported call ${what}; extend src/test-support/fake-supabase.ts for this query`);
}

function pgError(code: string, message: string): FakeError {
  return { code, message, details: null, hint: null };
}

function parseColumns(columns: unknown): string[] {
  if (typeof columns !== "string" || columns.trim() === "") {
    return unsupported(`select(${JSON.stringify(columns)})`);
  }
  return columns.split(",").map((column) => column.trim());
}

function sameKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value).sort();
  return keys.length === expected.length && [...expected].sort().every((key, index) => keys[index] === key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createFakeSupabase(seed: FakeSupabaseSeed = {}) {
  const matches = new Map<string, FakeMatchRow>((seed.matches ?? []).map((row) => [row.id, structuredClone(row)]));
  const goals = (seed.goals ?? []).map((row) => ({ ...row }));
  const notes = (seed.notes ?? []).map((row) => ({ ...row }));
  const observations = (seed.observations ?? []).map((row) => ({ ...row }));
  const writes: FakeWrites = { matches: 0, match_notes: 0, match_observations: 0 };

  function pick(row: FakeMatchRow, columns: string[]): Record<string, unknown> {
    const picked: Record<string, unknown> = {};
    for (const column of columns) {
      if (!(column in row)) {
        return unsupported(`matches.select("${columns.join(", ")}") with unknown column ${column}`);
      }
      picked[column] = structuredClone(row[column as keyof FakeMatchRow]);
    }
    return picked;
  }

  function filterValue(filters: [string, unknown][], expected: readonly string[], what: string): unknown[] {
    if (filters.length !== expected.length || filters.some(([column], index) => column !== expected[index])) {
      return unsupported(`${what} with filters ${JSON.stringify(filters.map(([column]) => column))}`);
    }
    return filters.map(([, value]) => value);
  }

  function runMatches(op: Operation, filters: [string, unknown][], returning: string[] | null, single: boolean) {
    if (!single) {
      return unsupported(`matches.${op.kind}() without maybeSingle()`);
    }
    if (op.kind === "select") {
      const [id] = filterValue(filters, ["id"], "matches.select()");
      const row = typeof id === "string" ? matches.get(id) : undefined;
      return { data: row === undefined ? null : pick(row, op.columns), error: null };
    }
    if (op.kind === "update") {
      if (!sameKeys(op.values, ["events", "revision"])) {
        return unsupported(`matches.update(${JSON.stringify(Object.keys(op.values))})`);
      }
      if (returning?.join(",") !== "revision") {
        return unsupported(`matches.update().select(${JSON.stringify(returning)})`);
      }
      const [id, revision] = filterValue(filters, ["id", "revision"], "matches.update()");
      const row = typeof id === "string" ? matches.get(id) : undefined;
      // Compare-and-set: no row matches when the stored revision moved on.
      if (row === undefined || row.revision !== revision) {
        return { data: null, error: null };
      }
      const next = op.values.revision;
      if (typeof next !== "number") {
        return unsupported(`matches.update() with revision ${JSON.stringify(next)}`);
      }
      matches.set(row.id, { ...row, events: structuredClone(op.values.events), revision: next });
      writes.matches += 1;
      return { data: { revision: next }, error: null };
    }
    return unsupported(`matches.${op.kind}()`);
  }

  function insertNote(row: Record<string, unknown>): FakeResult {
    if (!sameKeys(row, ["id", "match_id", "text"])) {
      return unsupported(`match_notes.insert(${JSON.stringify(Object.keys(row))})`);
    }
    const { id, match_id: matchId, text } = row;
    if (typeof id !== "string" || typeof matchId !== "string" || typeof text !== "string") {
      return unsupported("match_notes.insert() with non-string values");
    }
    if (notes.some((note) => note.id === id)) {
      return { data: null, error: pgError(UNIQUE_VIOLATION, "duplicate key value violates unique constraint") };
    }
    if (!matches.has(matchId)) {
      return { data: null, error: pgError(FOREIGN_KEY_VIOLATION, "insert violates foreign key constraint") };
    }
    notes.push({ id, match_id: matchId, text });
    writes.match_notes += 1;
    return { data: null, error: null };
  }

  function insertObservation(row: Record<string, unknown>): FakeResult {
    if (!sameKeys(row, ["id", "match_id", "player_id", "goal_id"])) {
      return unsupported(`match_observations.insert(${JSON.stringify(Object.keys(row))})`);
    }
    const { id, match_id: matchId, player_id: playerId, goal_id: goalId } = row;
    if (typeof id !== "string" || typeof matchId !== "string" || typeof playerId !== "string") {
      return unsupported("match_observations.insert() with non-string values");
    }
    if (typeof goalId !== "string") {
      return unsupported("match_observations.insert() with non-string goal_id");
    }
    if (observations.some((observation) => observation.id === id)) {
      return { data: null, error: pgError(UNIQUE_VIOLATION, "duplicate key value violates unique constraint") };
    }
    // Both composite foreign keys share player_id: the match and the goal must belong to the same player.
    const matchOk = matches.get(matchId)?.player_id === playerId;
    const goalOk = goals.some((goal) => goal.id === goalId && goal.player_id === playerId);
    if (!matchOk || !goalOk) {
      return { data: null, error: pgError(FOREIGN_KEY_VIOLATION, "insert violates foreign key constraint") };
    }
    observations.push({ id, match_id: matchId, player_id: playerId, goal_id: goalId });
    writes.match_observations += 1;
    return { data: null, error: null };
  }

  function deleteRow(
    table: "match_notes" | "match_observations",
    filters: [string, unknown][],
    single: boolean,
    returning: string[] | null,
  ): FakeResult {
    if (single || returning !== null) {
      return unsupported(`${table}.delete() with select() or maybeSingle()`);
    }
    const [id, matchId] = filterValue(filters, ["id", "match_id"], `${table}.delete()`);
    const rows: { id: string; match_id: string }[] = table === "match_notes" ? notes : observations;
    const index = rows.findIndex((row) => row.id === id && row.match_id === matchId);
    if (index !== -1) {
      rows.splice(index, 1);
      writes[table] += 1;
    }
    return { data: null, error: null };
  }

  function execute(
    table: TableName,
    op: Operation,
    filters: [string, unknown][],
    returning: string[] | null,
    single: boolean,
  ): FakeResult {
    if (table === "matches") {
      return runMatches(op, filters, returning, single);
    }
    if (op.kind === "insert") {
      if (filters.length > 0 || returning !== null || single) {
        return unsupported(`${table}.insert() with a chained filter or select`);
      }
      return table === "match_notes" ? insertNote(op.row) : insertObservation(op.row);
    }
    if (op.kind === "delete") {
      return deleteRow(table, filters, single, returning);
    }
    return unsupported(`${table}.${op.kind}()`);
  }

  // One query chain. Every method the routes use is here; any other property access throws.
  function builder(table: TableName) {
    let op: Operation | null = null;
    const filters: [string, unknown][] = [];
    let returning: string[] | null = null;
    let single = false;
    let finished = false;

    function setOp(next: Operation) {
      if (op !== null) {
        return unsupported(`${table}.${op.kind}().${next.kind}()`);
      }
      op = next;
    }

    function run(): FakeResult {
      if (op === null) {
        return unsupported(`${table} awaited without an operation`);
      }
      if (finished) {
        return unsupported(`${table} chain awaited twice`);
      }
      finished = true;
      return execute(table, op, filters, returning, single);
    }

    const chain: Record<string, unknown> = {
      select(columns: unknown) {
        if (op === null) {
          setOp({ kind: "select", columns: parseColumns(columns) });
        } else if (op.kind === "update" && returning === null) {
          returning = parseColumns(columns);
        } else {
          return unsupported(`${table}.${op.kind}().select()`);
        }
        return proxy;
      },
      update(values: unknown) {
        if (!isRecord(values)) {
          return unsupported(`${table}.update(${JSON.stringify(values)})`);
        }
        setOp({ kind: "update", values });
        return proxy;
      },
      insert(row: unknown) {
        if (!isRecord(row)) {
          return unsupported(`${table}.insert() with a non-object row`);
        }
        setOp({ kind: "insert", row });
        return proxy;
      },
      delete() {
        setOp({ kind: "delete" });
        return proxy;
      },
      eq(column: unknown, value: unknown) {
        if (typeof column !== "string" || op === null) {
          return unsupported(`${table}.eq(${JSON.stringify(column)}) before an operation`);
        }
        filters.push([column, value]);
        return proxy;
      },
      maybeSingle() {
        single = true;
        return proxy;
      },
      // Type-only in supabase-js; the routes call it last, so it returns the same awaitable chain.
      overrideTypes() {
        return proxy;
      },
      then(onFulfilled?: (value: FakeResult) => unknown, onRejected?: (reason: unknown) => unknown) {
        return new Promise<FakeResult>((resolve) => {
          resolve(run());
        }).then(onFulfilled, onRejected);
      },
    };

    const proxy: Record<string, unknown> = new Proxy(chain, {
      get(target, property, receiver) {
        if (typeof property === "symbol" || property in target) {
          return Reflect.get(target, property, receiver) as unknown;
        }
        return unsupported(`${table}.${property}()`);
      },
    });
    return proxy;
  }

  const client = {
    from(table: unknown) {
      if (typeof table !== "string" || !TABLES.includes(table)) {
        return unsupported(`from(${JSON.stringify(table)})`);
      }
      return builder(table as TableName);
    },
  };

  return {
    client,
    writes,
    match(id: string): FakeMatchRow | null {
      const row = matches.get(id);
      return row === undefined ? null : structuredClone(row);
    },
    notes(): FakeNoteRow[] {
      return notes.map((row) => ({ ...row }));
    },
    observations(): FakeObservationRow[] {
      return observations.map((row) => ({ ...row }));
    },
  };
}

export type FakeSupabase = ReturnType<typeof createFakeSupabase>;

let active: FakeSupabase | null = null;

// The harness points this at its fake; the test's vi.mock("@/lib/supabase") factory hands it to the routes.
export function setActiveFakeSupabase(fake: FakeSupabase | null) {
  active = fake;
}

// Same signature as createClient in src/lib/supabase.ts, which tests replace with this.
export function createClient(_requestHeaders: Headers, _cookies: unknown) {
  if (active === null) {
    throw new Error("fake-supabase: no active fake; create the sync harness before calling a route");
  }
  return active.client;
}
