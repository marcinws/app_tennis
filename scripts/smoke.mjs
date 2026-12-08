// Smoke test: proves the built app, the Cloudflare adapter and the Supabase auth flow still work together.
// Zero dependencies on purpose. Run against a live server: BASE_URL=http://localhost:4321 node scripts/smoke.mjs
// SMOKE_MODE=full (default) creates two accounts, a player and a match, and calls the Supabase Data API directly
// (SUPABASE_URL and SUPABASE_KEY from the environment or .env); SMOKE_MODE=production writes nothing, never reads .env
// and is the only mode safe for production. Full mode refuses a non-local BASE_URL or SUPABASE_URL unless
// SMOKE_ALLOW_REMOTE=1 is set.

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { URL, fileURLToPath } from "node:url";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:4321";
const MODE = process.env.SMOKE_MODE ?? "full";
const runId = Date.now();
const email = `smoke-${runId}@example.com`;
const emailB = `smoke-${runId}-b@example.com`;
const password = "Smoke-Test-Passw0rd!";
const jar = new Map();
const PLAYER_NAME = "Smoke Player";
const TOURNAMENT_NAME = "Smoke Cup";
// Three goals fill the active-goal limit; plain text so the pages render them verbatim.
const GOAL_TEXTS = ["Smoke goal serve", "Smoke goal return", "Smoke goal volley"];
// Contains GOAL_TEXTS[0], so the match page check below still finds it after the edit.
const EDITED_GOAL_TEXT = "Smoke goal serve edited";
const REPLACEMENT_GOAL_TEXT = "Smoke goal replacement";
let playerAId;
// Goal ids of account A by goal text, read from the goal forms; account B later tries to end one.
const goalIds = new Map();
let matchAId;
// Account A's short-set match without advantage, started after the last-match link check.
let shortMatchId;
// Ids picked by the "phone" for account A's observations and notes; the first of each is deleted again.
const OBSERVATION_IDS = [randomUUID(), randomUUID()];
const NOTE_IDS = [randomUUID(), randomUUID()];
const NOTE_TEXTS = ["Smoke note deleted", "Smoke note kept"];
const FILLED_TOURNAMENT_NAME = "Smoke Open";
// Account A's match left without a tournament name; account B later tries to fill it in.
let unnamedMatchId;

function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

function storeCookies(response) {
  for (const raw of response.headers.getSetCookie()) {
    const [pair, ...attrs] = raw.split(";");
    const [name, ...rest] = pair.split("=");
    const expired = attrs.some((a) => /max-age=0/i.test(a.trim()));
    if (expired) jar.delete(name.trim());
    else jar.set(name.trim(), rest.join("="));
  }
}

async function request(path, { method = "GET", form, json } = {}) {
  const response = await fetch(BASE_URL + path, {
    method,
    redirect: "manual",
    headers: {
      Cookie: cookieHeader(),
      Origin: BASE_URL,
      ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(json ? { "Content-Type": "application/json" } : {}),
    },
    body: form ? new URLSearchParams(form).toString() : json ? JSON.stringify(json) : undefined,
  });
  storeCookies(response);
  return { status: response.status, location: response.headers.get("location") ?? "", body: await response.text() };
}

// Reads the id of account A's player from the rename form on /players; later account B tries to rename it.
// Throws instead of failing the step, because every RLS check after it depends on the id.
async function capturePlayerId() {
  const actual = await request("/players");
  const forms = actual.body.matchAll(/<form[^>]*action="\/api\/players\/([0-9a-f-]{36})"[^>]*>([\s\S]*?)<\/form>/g);
  const match = [...forms].find(([, , inner]) => inner.includes(`value="${PLAYER_NAME}"`));
  if (!match) throw new Error(`No rename form for "${PLAYER_NAME}" on /players (status ${actual.status})`);
  playerAId = match[1];
  return actual;
}

function renameCapturedPlayer() {
  if (!playerAId) throw new Error("Player id of account A was not captured");
  return request(`/api/players/${playerAId}`, { method: "POST", form: { name: "Smoke Hijacked" } });
}

// Adds a goal to account A's player. Throws when the player id was not captured, so a missing id cannot pass as a rejected add.
function addGoalToCapturedPlayer(text) {
  if (!playerAId) throw new Error("Player id of account A was not captured");
  return request(`/api/players/${playerAId}/goals`, { method: "POST", form: { text } });
}

function requestCapturedPlayerGoals() {
  if (!playerAId) throw new Error("Player id of account A was not captured");
  return request(`/players/${playerAId}`);
}

// Reads the goal ids of account A from the edit forms on /players/<id>.
// Throws instead of failing the step, because the edit and RLS checks after it depend on the ids.
async function captureGoalIds() {
  const actual = await requestCapturedPlayerGoals();
  const forms = actual.body.matchAll(
    /<form[^>]*action="\/api\/players\/[0-9a-f-]{36}\/goals\/([0-9a-f-]{36})"[^>]*>([\s\S]*?)<\/form>/g,
  );
  for (const [, id, inner] of forms) {
    const text = GOAL_TEXTS.find((goalText) => inner.includes(`value="${goalText}"`));
    if (text) goalIds.set(text, id);
  }
  const missing = GOAL_TEXTS.filter((text) => !goalIds.has(text));
  if (missing.length > 0) throw new Error(`No edit form for goals ${missing.join(", ")} (status ${actual.status})`);
  return actual;
}

// Saves or ends one of account A's goals; throws when its id was not captured.
function changeCapturedGoal(text, form) {
  const goalId = goalIds.get(text);
  if (!playerAId || !goalId) throw new Error(`Id of goal "${text}" of account A was not captured`);
  return request(`/api/players/${playerAId}/goals/${goalId}`, { method: "POST", form });
}

// Starts a match for account A's player. Throws when the player id was not captured, so a missing id cannot pass as a rejected start.
function startMatchForCapturedPlayer(fields) {
  if (!playerAId) throw new Error("Player id of account A was not captured");
  return request("/api/matches", {
    method: "POST",
    form: {
      player_id: playerAId,
      tournament_name: "",
      format: "best_of_3_sets",
      with_advantage: "true",
      first_server: "player",
      ...fields,
    },
  });
}

// Starts account A's match and reads its id from the redirect; account B later tries to open it.
// Throws instead of failing the step, because the match checks after it depend on the id.
async function startAndCaptureMatch() {
  const actual = await startMatchForCapturedPlayer({ tournament_name: TOURNAMENT_NAME });
  const match = /^\/matches\/([0-9a-f-]{36})$/.exec(actual.location);
  if (!match)
    throw new Error(
      `No match id in the redirect after starting a match (status ${actual.status}, location "${actual.location}")`,
    );
  matchAId = match[1];
  return actual;
}

// Starts the short-set match without advantage and reads its id, like startAndCaptureMatch.
async function startAndCaptureShortMatch() {
  const actual = await startMatchForCapturedPlayer({ format: "short_sets", with_advantage: "false" });
  const match = /^\/matches\/([0-9a-f-]{36})$/.exec(actual.location);
  if (!match)
    throw new Error(
      `No match id in the redirect after starting a short-set match (status ${actual.status}, location "${actual.location}")`,
    );
  shortMatchId = match[1];
  return actual;
}

// Starts a match without a tournament name and reads its id, like startAndCaptureMatch.
async function startAndCaptureUnnamedMatch() {
  const actual = await startMatchForCapturedPlayer({});
  const match = /^\/matches\/([0-9a-f-]{36})$/.exec(actual.location);
  if (!match)
    throw new Error(
      `No match id in the redirect after starting an unnamed match (status ${actual.status}, location "${actual.location}")`,
    );
  unnamedMatchId = match[1];
  return actual;
}

function requestSummary(matchId) {
  if (!matchId) throw new Error("Match id of account A was not captured");
  return request(`/matches/${matchId}/summary`);
}

function fillTournamentName(matchId, name) {
  if (!matchId) throw new Error("Match id of account A was not captured");
  return request(`/api/matches/${matchId}/tournament`, { method: "POST", form: { tournament_name: name } });
}

function deleteMatch(matchId) {
  if (!matchId) throw new Error("Match id of account A was not captured");
  return request(`/api/matches/${matchId}/delete`, { method: "POST" });
}

function saveShortMatchLog(baseRevision, events) {
  if (!shortMatchId) throw new Error("Short-set match id of account A was not captured");
  return request(`/api/matches/${shortMatchId}/log`, { method: "PUT", json: { base_revision: baseRevision, events } });
}

function requestCapturedMatch() {
  if (!matchAId) throw new Error("Match id of account A was not captured");
  return request(`/matches/${matchAId}`);
}

// Saves or deletes an observation in account A's match at account A's first goal (or `goalId`).
function putCapturedObservation(observationId, goalId = goalIds.get(GOAL_TEXTS[0])) {
  if (!matchAId || !goalId) throw new Error("Match or goal id of account A was not captured");
  return request(`/api/matches/${matchAId}/observations/${observationId}`, {
    method: "PUT",
    json: { goal_id: goalId },
  });
}

function deleteCapturedObservation(observationId) {
  if (!matchAId) throw new Error("Match id of account A was not captured");
  return request(`/api/matches/${matchAId}/observations/${observationId}`, { method: "DELETE" });
}

function putCapturedNote(noteId, text) {
  if (!matchAId) throw new Error("Match id of account A was not captured");
  return request(`/api/matches/${matchAId}/notes/${noteId}`, { method: "PUT", json: { text } });
}

function deleteCapturedNote(noteId) {
  if (!matchAId) throw new Error("Match id of account A was not captured");
  return request(`/api/matches/${matchAId}/notes/${noteId}`, { method: "DELETE" });
}

const PLAYER_POINT = { type: "point", winner: "player" };
const OPPONENT_POINT = { type: "point", winner: "opponent" };
// 12 games of 4 points win the match 6:0 6:0, so the 49th point comes after the match has ended.
const MATCH_WINNING_POINTS = Array.from({ length: 48 }, () => PLAYER_POINT);
// A hand-entered 4:0 wins the game; 6:3 cannot happen in a game with advantage, which the smoke match uses.
const MANUAL_GAME_WON = { type: "game_score", player: 4, opponent: 0 };
const MANUAL_GAME_IMPOSSIBLE = { type: "game_score", player: 6, opponent: 3 };
// Without advantage the point at 40:40 wins the game (4:3), so 5:3 can only happen with advantage.
const DECIDING_POINT_GAME = { type: "game_score", player: 4, opponent: 3 };
const ADVANTAGE_GAME = { type: "game_score", player: 5, opponent: 3 };

// Saves the log of account A's match. Throws when the match id was not captured, so a missing id cannot pass as a rejected save.
function saveCapturedMatchLog(baseRevision, events) {
  if (!matchAId) throw new Error("Match id of account A was not captured");
  return request(`/api/matches/${matchAId}/log`, { method: "PUT", json: { base_revision: baseRevision, events } });
}

// Data API access for the full mode only: account B calls PostgREST directly, past the routes and their own checks.
// The production mode never loads .env and never calls the Data API.
let dataApi;
// Access tokens of accounts A and B, kept in memory only and never printed.
const dataApiTokens = new Map();
// Account A's own read of match A (revision and events) before account B's block, compared verbatim afterwards.
let matchABeforeDataApi;

// Full mode writes accounts and data, so it runs only against the local stack unless explicitly allowed.
function assertLocal(name, value) {
  if (process.env.SMOKE_ALLOW_REMOTE === "1") return;
  let host;
  try {
    host = new URL(value).hostname;
  } catch (error) {
    throw new Error(`${name} is not a valid URL`, { cause: error });
  }
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) {
    throw new Error(
      `Full smoke mode writes data, so ${name} must point to localhost or 127.0.0.1 (host "${host}"); ` +
        "use SMOKE_MODE=production, or SMOKE_ALLOW_REMOTE=1 for a non-production server",
    );
  }
}

// Loads SUPABASE_URL and SUPABASE_KEY lazily; variables already set in the environment win over .env.
function dataApiConfig() {
  if (dataApi) return dataApi;
  const envFile = fileURLToPath(new URL("../.env", import.meta.url));
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  for (const name of ["SUPABASE_URL", "SUPABASE_KEY"]) {
    // Names only: the values are secrets.
    if (!process.env[name]) throw new Error(`${name} is not set (environment or .env); the full smoke mode needs it`);
  }
  assertLocal("SUPABASE_URL", process.env.SUPABASE_URL);
  dataApi = { url: process.env.SUPABASE_URL.replace(/\/$/, ""), key: process.env.SUPABASE_KEY };
  return dataApi;
}

// Signs in through GoTrue with the password grant; session cookies of @supabase/ssr are chunked and encoded,
// so parsing them would be brittle. Returns an empty body, so the token can never reach the output.
async function signInDataApi(account, accountEmail) {
  const { url, key } = dataApiConfig();
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify({ email: accountEmail, password }),
  });
  const payload = await response.json().catch(() => ({}));
  if (response.ok && typeof payload.access_token !== "string")
    throw new Error(`GoTrue sign-in of account ${account} returned no access token`);
  if (response.ok) dataApiTokens.set(account, payload.access_token);
  return { status: response.status, location: "", body: "" };
}

function dataApiToken(account) {
  const token = dataApiTokens.get(account);
  if (!token) throw new Error(`Data API token of account ${account} was not obtained`);
  return token;
}

// Same shape as request(). Without `account` the call goes as `anon` (apikey only).
async function restRequest(path, { method = "GET", account, json, prefer } = {}) {
  const { url, key } = dataApiConfig();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: key,
      ...(account ? { Authorization: `Bearer ${dataApiToken(account)}` } : {}),
      ...(json ? { "Content-Type": "application/json" } : {}),
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: json ? JSON.stringify(json) : undefined,
  });
  return { status: response.status, location: "", body: await response.text() };
}

// Throws when an id was not captured, so a missing id cannot pass as a refusal (`id=eq.undefined` is a 400 or `[]`).
function capturedId(id, what) {
  if (!id) throw new Error(`${what} of account A was not captured`);
  return id;
}

const firstGoalId = () => capturedId(goalIds.get(GOAL_TEXTS[0]), `Id of goal "${GOAL_TEXTS[0]}"`);
const byId = (table, id, select) => `${table}?id=eq.${id}${select ? `&select=${select}` : ""}`;

// PATCH and DELETE return the changed rows, so zero rows reads as an exact `[]`; a wrong column would be a 400.
function restChange(method, path, account, json) {
  return restRequest(path, { method, account, json, prefer: "return=representation" });
}

// Account A reads match A before account B's block; the control after it compares the same body verbatim.
async function captureMatchABeforeDataApi() {
  const actual = await restRequest(byId("matches", capturedId(matchAId, "Match id"), "revision,events"), {
    account: "A",
  });
  const rows = actual.status === 200 ? JSON.parse(actual.body) : [];
  if (rows.length !== 1 || !Number.isInteger(rows[0].revision))
    throw new Error(`Account A could not read match A through the Data API (status ${actual.status})`);
  matchABeforeDataApi = { body: actual.body, revision: rows[0].revision };
  return actual;
}

const PERMISSION_DENIED = '"code":"42501"';
const FOREIGN_KEY_VIOLATION = '"code":"23503"';
const DATA_API_TABLES = ["players", "player_goals", "matches", "match_notes", "match_observations"];

const fullSteps = [
  ["home renders", () => request("/"), { status: 200 }],
  ["history redirects anonymous user", () => request("/matches"), { status: 302, location: "/auth/signin" }],
  ["players redirects anonymous user", () => request("/players"), { status: 302, location: "/auth/signin" }],
  ["new match redirects anonymous user", () => request("/matches/new"), { status: 302, location: "/auth/signin" }],
  [
    "signup creates account",
    () => request("/api/auth/signup", { method: "POST", form: { email, password } }),
    { status: 302, location: "/auth/confirm-email" },
  ],
  // Email confirmation is disabled for the smoke run, so signup must not tell the user to check their inbox.
  [
    "confirm page reports auto-confirmed account",
    () => request("/auth/confirm-email"),
    { status: 200, text: "Registration successful" },
  ],
  [
    "signin rejects wrong password",
    () => request("/api/auth/signin", { method: "POST", form: { email, password: "wrong" } }),
    { status: 302, location: "/auth/signin?error=invalid_credentials" },
  ],
  [
    "signin accepts correct password",
    () => request("/api/auth/signin", { method: "POST", form: { email, password } }),
    { status: 302, location: "/" },
  ],
  ["history renders for signed-in user", () => request("/matches"), { status: 200 }],
  ["players renders for signed-in user", () => request("/players"), { status: 200 }],
  [
    "adding a player redirects to the list",
    () => request("/api/players", { method: "POST", form: { name: PLAYER_NAME } }),
    { status: 302, location: "/players" },
  ],
  ["players list shows the new player", () => request("/players"), { status: 200, text: PLAYER_NAME }],
  [
    "duplicate player name is rejected",
    () => request("/api/players", { method: "POST", form: { name: " smoke   player " } }),
    { status: 302, location: "/players?error=" },
  ],
  ["player id is read from the rename form", capturePlayerId, { status: 200 }],
  ["goals page renders", requestCapturedPlayerGoals, { status: 200 }],
  [
    "a goal is added",
    () => addGoalToCapturedPlayer(GOAL_TEXTS[0]),
    {
      status: 302,
      // Getter: the player id is captured by an earlier step, after this array is built.
      get location() {
        return `/players/${playerAId}`;
      },
    },
  ],
  [
    "a goal is added",
    () => addGoalToCapturedPlayer(GOAL_TEXTS[1]),
    {
      status: 302,
      // Getter: the player id is captured by an earlier step, after this array is built.
      get location() {
        return `/players/${playerAId}`;
      },
    },
  ],
  [
    "a goal is added",
    () => addGoalToCapturedPlayer(GOAL_TEXTS[2]),
    {
      status: 302,
      // Getter: the player id is captured by an earlier step, after this array is built.
      get location() {
        return `/players/${playerAId}`;
      },
    },
  ],
  [
    "a fourth active goal is rejected",
    () => addGoalToCapturedPlayer("Smoke goal fourth"),
    {
      status: 302,
      get location() {
        return `/players/${playerAId}?error=goal_limit`;
      },
    },
  ],
  [
    "an empty goal is rejected",
    () => addGoalToCapturedPlayer("   "),
    {
      status: 302,
      get location() {
        return `/players/${playerAId}?error=text_empty`;
      },
    },
  ],
  ["goals page lists the goals", requestCapturedPlayerGoals, { status: 200, text: GOAL_TEXTS[0] }],
  ["goal ids are read from the goal forms", captureGoalIds, { status: 200 }],
  [
    "a goal text is changed",
    () => changeCapturedGoal(GOAL_TEXTS[0], { action: "save", text: EDITED_GOAL_TEXT }),
    {
      status: 302,
      get location() {
        return `/players/${playerAId}`;
      },
    },
  ],
  ["goals page shows the changed goal", requestCapturedPlayerGoals, { status: 200, text: EDITED_GOAL_TEXT }],
  [
    "a goal is ended",
    () => changeCapturedGoal(GOAL_TEXTS[1], { action: "end", text: GOAL_TEXTS[1] }),
    {
      status: 302,
      get location() {
        return `/players/${playerAId}`;
      },
    },
  ],
  // The redirect prefix also matches an error redirect, so the page check below proves the slot was freed.
  [
    "ending a goal frees a slot",
    () => addGoalToCapturedPlayer(REPLACEMENT_GOAL_TEXT),
    {
      status: 302,
      get location() {
        return `/players/${playerAId}`;
      },
    },
  ],
  [
    "goals page lists the new goal without the ended one",
    requestCapturedPlayerGoals,
    { status: 200, text: REPLACEMENT_GOAL_TEXT, absent: GOAL_TEXTS[1] },
  ],
  ["new match form lists the player", () => request("/matches/new"), { status: 200, text: PLAYER_NAME }],
  ["starting a match redirects to the match", startAndCaptureMatch, { status: 302, location: "/matches/" }],
  ["match page shows the tournament", requestCapturedMatch, { status: 200, text: TOURNAMENT_NAME }],
  ["match page shows the player's goals", requestCapturedMatch, { status: 200, text: GOAL_TEXTS[0] }],
  ["an observation is saved", () => putCapturedObservation(OBSERVATION_IDS[0]), { status: 200 }],
  // A retry whose response was lost: the id is already stored, so it succeeds without a duplicate.
  ["retrying the same observation succeeds", () => putCapturedObservation(OBSERVATION_IDS[0]), { status: 200 }],
  ["a second observation is saved", () => putCapturedObservation(OBSERVATION_IDS[1]), { status: 200 }],
  [
    "an observation at an unknown goal is rejected",
    () => putCapturedObservation(randomUUID(), randomUUID()),
    { status: 404, text: '"goal_not_found"' },
  ],
  // The ids travel in the island props on the match page.
  ["match page shows the observations", requestCapturedMatch, { status: 200, text: OBSERVATION_IDS[0] }],
  ["an observation is deleted", () => deleteCapturedObservation(OBSERVATION_IDS[0]), { status: 204 }],
  ["deleting it again succeeds", () => deleteCapturedObservation(OBSERVATION_IDS[0]), { status: 204 }],
  [
    "match page drops the deleted observation",
    requestCapturedMatch,
    { status: 200, text: OBSERVATION_IDS[1], absent: OBSERVATION_IDS[0] },
  ],
  ["a note is saved", () => putCapturedNote(NOTE_IDS[0], NOTE_TEXTS[0]), { status: 200 }],
  ["retrying the same note succeeds", () => putCapturedNote(NOTE_IDS[0], NOTE_TEXTS[0]), { status: 200 }],
  ["a second note is saved", () => putCapturedNote(NOTE_IDS[1], NOTE_TEXTS[1]), { status: 200 }],
  [
    "a note over 200 characters is rejected",
    () => putCapturedNote(randomUUID(), "a".repeat(201)),
    { status: 400, text: '"text_too_long"' },
  ],
  ["an empty note is rejected", () => putCapturedNote(randomUUID(), "   "), { status: 400, text: '"text_empty"' }],
  ["match page shows the notes", requestCapturedMatch, { status: 200, text: NOTE_TEXTS[0] }],
  ["a note is deleted", () => deleteCapturedNote(NOTE_IDS[0]), { status: 204 }],
  [
    "match page drops the deleted note",
    requestCapturedMatch,
    { status: 200, text: NOTE_TEXTS[1], absent: NOTE_TEXTS[0] },
  ],
  [
    "saving the first point bumps the revision",
    () => saveCapturedMatchLog(0, [PLAYER_POINT]),
    { status: 200, text: '"revision":1' },
  ],
  // A retry whose response was lost must succeed with the same revision, not report a conflict.
  [
    "retrying the same save returns the same revision",
    () => saveCapturedMatchLog(0, [PLAYER_POINT]),
    { status: 200, text: '"revision":1' },
  ],
  // The same lost response, with a point added since: the extension is saved, not reported as a conflict.
  [
    "a log extending the stored one is saved",
    () => saveCapturedMatchLog(0, [PLAYER_POINT, PLAYER_POINT]),
    { status: 200, text: '"revision":2' },
  ],
  [
    "a different log on a stale revision is a conflict",
    () => saveCapturedMatchLog(0, [OPPONENT_POINT]),
    { status: 409, text: '"conflict"' },
  ],
  [
    "unknown log action is rejected",
    () => saveCapturedMatchLog(1, [{ type: "bogus" }]),
    { status: 400, text: '"invalid_log"' },
  ],
  [
    "a point after the match ended is rejected",
    () => saveCapturedMatchLog(1, [...MATCH_WINNING_POINTS, PLAYER_POINT]),
    { status: 400, text: '"action_after_match_end"' },
  ],
  ["match page renders after saving the log", requestCapturedMatch, { status: 200 }],
  // The rejected saves above wrote nothing, so the stored log is still two points at revision 2.
  [
    "a manual game score is saved",
    () => saveCapturedMatchLog(2, [PLAYER_POINT, PLAYER_POINT, MANUAL_GAME_WON]),
    { status: 200, text: '"revision":3' },
  ],
  [
    "a game score impossible in the format is rejected",
    () => saveCapturedMatchLog(3, [PLAYER_POINT, PLAYER_POINT, MANUAL_GAME_IMPOSSIBLE]),
    { status: 400, text: '"invalid_game_score"' },
  ],
  [
    "new match form links the last match",
    () => request("/matches/new"),
    {
      status: 200,
      // Getter: the match id is captured by an earlier step, after this array is built.
      get text() {
        return `href="/matches/${matchAId}"`;
      },
    },
  ],
  [
    "unknown match format is rejected",
    () => startMatchForCapturedPlayer({ format: "custom" }),
    { status: 302, location: "/matches/new?error=format_invalid" },
  ],
  [
    "unknown advantage value is rejected",
    () => startMatchForCapturedPlayer({ with_advantage: "maybe" }),
    { status: 302, location: "/matches/new?error=advantage_invalid" },
  ],
  [
    "a short-set match without advantage starts",
    startAndCaptureShortMatch,
    {
      status: 302,
      get location() {
        return `/matches/${shortMatchId}`;
      },
    },
  ],
  [
    "a game won at 40:40 is accepted without advantage",
    () => saveShortMatchLog(0, [DECIDING_POINT_GAME]),
    { status: 200, text: '"revision":1' },
  ],
  [
    "advantage scores are rejected without advantage",
    () => saveShortMatchLog(1, [DECIDING_POINT_GAME, ADVANTAGE_GAME]),
    { status: 400, text: '"invalid_game_score"' },
  ],
  [
    "summary shows the result, goals and notes",
    () => requestSummary(matchAId),
    { status: 200, text: NOTE_TEXTS[1], absent: NOTE_TEXTS[0] },
  ],
  ["summary lists the observed goal", () => requestSummary(matchAId), { status: 200, text: EDITED_GOAL_TEXT }],
  [
    "summary of a match without a tournament offers the form",
    () => requestSummary(shortMatchId),
    { status: 200, text: 'name="tournament_name"' },
  ],
  [
    "an empty tournament name is rejected",
    () => fillTournamentName(shortMatchId, "   "),
    {
      status: 302,
      get location() {
        return `/matches/${shortMatchId}/summary?error=tournament_empty`;
      },
    },
  ],
  [
    "a missing tournament name is filled in",
    () => fillTournamentName(shortMatchId, FILLED_TOURNAMENT_NAME),
    {
      status: 302,
      get location() {
        return `/matches/${shortMatchId}/summary`;
      },
    },
  ],
  [
    "summary shows the filled-in name without the form",
    () => requestSummary(shortMatchId),
    { status: 200, text: FILLED_TOURNAMENT_NAME, absent: 'name="tournament_name"' },
  ],
  [
    "an existing tournament name is not replaced",
    () => fillTournamentName(shortMatchId, "Smoke Renamed"),
    {
      status: 302,
      get location() {
        return `/matches/${shortMatchId}/summary?error=tournament_already_set`;
      },
    },
  ],
  ["a match without a tournament starts", startAndCaptureUnnamedMatch, { status: 302, location: "/matches/" }],
  [
    "match history lists the match",
    () => request("/matches"),
    {
      status: 200,
      // Getter: the match id is captured by an earlier step, after this array is built.
      get text() {
        return `href="/matches/${matchAId}/summary"`;
      },
    },
  ],
  // Account A's Data API token and its read of match A, before account B touches anything.
  ["first account signs in to the Data API", () => signInDataApi("A", email), { status: 200 }],
  ["first account reads its match through the Data API", captureMatchABeforeDataApi, { status: 200 }],
  ["signout clears session", () => request("/api/auth/signout", { method: "POST" }), { status: 302, location: "/" }],
  ["history redirects after signout", () => request("/matches"), { status: 302, location: "/auth/signin" }],
  // Account B checks that RLS hides and protects account A's players.
  [
    "signup creates second account",
    () => {
      jar.clear();
      return request("/api/auth/signup", { method: "POST", form: { email: emailB, password } });
    },
    { status: 302, location: "/auth/confirm-email" },
  ],
  [
    "signin accepts second account",
    () => request("/api/auth/signin", { method: "POST", form: { email: emailB, password } }),
    { status: 302, location: "/" },
  ],
  ["players of first account are hidden from second", () => request("/players"), { status: 200, absent: PLAYER_NAME }],
  ["second account cannot rename first account's player", renameCapturedPlayer, { status: 404 }],
  [
    "second account cannot add a goal to another account's player",
    () => addGoalToCapturedPlayer("Smoke goal hijacked"),
    { status: 404 },
  ],
  ["second account cannot open another account's goals page", requestCapturedPlayerGoals, { status: 404 }],
  [
    "second account cannot end another account's goal",
    () => changeCapturedGoal(GOAL_TEXTS[0], { action: "end", text: "" }),
    {
      status: 302,
      get location() {
        return `/players/${playerAId}?error=goal_not_found`;
      },
    },
  ],
  ["second account cannot open first account's match", requestCapturedMatch, { status: 404 }],
  [
    "second account cannot save first account's match log",
    () => saveCapturedMatchLog(1, [PLAYER_POINT, PLAYER_POINT]),
    { status: 404, text: '"match_not_found"' },
  ],
  [
    "second account cannot start a match for first account's player",
    () => startMatchForCapturedPlayer({ tournament_name: TOURNAMENT_NAME }),
    { status: 302, location: "/matches/new?error=player_not_found" },
  ],
  ["second account has no last match", () => request("/matches/new"), { status: 200, absent: TOURNAMENT_NAME }],
  ["second account cannot open first account's summary", () => requestSummary(matchAId), { status: 404 }],
  ["match history of second account is empty", () => request("/matches"), { status: 200, text: "Brak meczów" }],
  [
    "second account cannot delete first account's match",
    () => deleteMatch(matchAId),
    { status: 302, location: "/matches?error=match_not_found" },
  ],
  [
    "second account cannot fill in first account's tournament name",
    () => fillTournamentName(unnamedMatchId, "Smoke Hijacked Cup"),
    {
      status: 302,
      get location() {
        return `/matches/${unnamedMatchId}/summary?error=tournament_already_set`;
      },
    },
  ],
  [
    "second account cannot add an observation to first account's match",
    () => putCapturedObservation(randomUUID()),
    { status: 404, text: '"match_not_found"' },
  ],
  [
    "second account cannot add a note to first account's match",
    () => putCapturedNote(randomUUID(), "Smoke note hijacked"),
    { status: 404, text: '"match_not_found"' },
  ],
  // RLS turns a foreign delete into zero rows, which reads like an already deleted entry.
  ["second account's delete of a foreign note is a no-op", () => deleteCapturedNote(NOTE_IDS[1]), { status: 204 }],
  [
    "second account's delete of a foreign observation is a no-op",
    () => deleteCapturedObservation(OBSERVATION_IDS[1]),
    { status: 204 },
  ],
  // Account B again, now straight through the Data API: the routes above stop at their own select, so the
  // update, insert and delete policies and the composite foreign keys only meet account B here.
  // Every expected `[]` is exact; account A rereads the same rows below, which also proves the filters match a row.
  ["second account signs in to the Data API", () => signInDataApi("B", emailB), { status: 200 }],
  [
    "second account cannot read first account's player through the Data API",
    () => restRequest(byId("players", capturedId(playerAId, "Player id")), { account: "B" }),
    { status: 200, body: "[]" },
  ],
  [
    "second account cannot rename first account's player through the Data API",
    () => restChange("PATCH", byId("players", capturedId(playerAId, "Player id")), "B", { name: "Smoke Hijacked API" }),
    { status: 200, body: "[]" },
  ],
  // Nobody has delete on players, so the refusal is the grant, not an empty row set.
  [
    "second account cannot delete first account's player through the Data API",
    () => restChange("DELETE", byId("players", capturedId(playerAId, "Player id")), "B"),
    { status: 403, text: PERMISSION_DENIED },
  ],
  [
    "second account cannot read first account's goal through the Data API",
    () => restRequest(byId("player_goals", firstGoalId()), { account: "B" }),
    { status: 200, body: "[]" },
  ],
  [
    "second account cannot change first account's goal through the Data API",
    () => restChange("PATCH", byId("player_goals", firstGoalId()), "B", { text: "Smoke goal hijacked", active: false }),
    { status: 200, body: "[]" },
  ],
  [
    "second account cannot delete first account's goal through the Data API",
    () => restChange("DELETE", byId("player_goals", firstGoalId()), "B"),
    { status: 403, text: PERMISSION_DENIED },
  ],
  // The composite foreign key (player_id, owner_id) cannot point at another account's player.
  [
    "second account cannot add a goal to first account's player through the Data API",
    () =>
      restRequest("player_goals", {
        method: "POST",
        account: "B",
        json: { player_id: capturedId(playerAId, "Player id"), text: "Smoke goal hijacked" },
      }),
    { status: 409, text: FOREIGN_KEY_VIOLATION },
  ],
  [
    "second account cannot read first account's match through the Data API",
    () => restRequest(byId("matches", capturedId(matchAId, "Match id")), { account: "B" }),
    { status: 200, body: "[]" },
  ],
  [
    "second account cannot overwrite first account's match log through the Data API",
    () => {
      if (!matchABeforeDataApi) throw new Error("Account A's read of match A was not captured");
      return restChange("PATCH", byId("matches", capturedId(matchAId, "Match id")), "B", {
        events: [],
        revision: matchABeforeDataApi.revision + 1,
      });
    },
    { status: 200, body: "[]" },
  ],
  [
    "second account cannot fill in first account's tournament name through the Data API",
    () =>
      restChange("PATCH", byId("matches", capturedId(unnamedMatchId, "Unnamed match id")), "B", {
        tournament_name: "Smoke Hijacked API",
      }),
    { status: 200, body: "[]" },
  ],
  // Match A has a note and an observation, so a delete that went through would also cascade to them.
  [
    "second account cannot delete first account's match through the Data API",
    () => restChange("DELETE", byId("matches", capturedId(matchAId, "Match id")), "B"),
    { status: 200, body: "[]" },
  ],
  [
    "second account cannot start a match for first account's player through the Data API",
    () =>
      restRequest("matches", {
        method: "POST",
        account: "B",
        json: { player_id: capturedId(playerAId, "Player id"), format: "best_of_3_sets", first_server: "player" },
      }),
    { status: 409, text: FOREIGN_KEY_VIOLATION },
  ],
  [
    "second account cannot read first account's note through the Data API",
    () => restRequest(byId("match_notes", NOTE_IDS[1]), { account: "B" }),
    { status: 200, body: "[]" },
  ],
  [
    "second account cannot change first account's note through the Data API",
    () => restChange("PATCH", byId("match_notes", NOTE_IDS[1]), "B", { text: "Smoke note hijacked" }),
    { status: 403, text: PERMISSION_DENIED },
  ],
  [
    "second account cannot delete first account's note through the Data API",
    () => restChange("DELETE", byId("match_notes", NOTE_IDS[1]), "B"),
    { status: 200, body: "[]" },
  ],
  [
    "second account cannot add a note to first account's match through the Data API",
    () =>
      restRequest("match_notes", {
        method: "POST",
        account: "B",
        json: { id: randomUUID(), match_id: capturedId(matchAId, "Match id"), text: "Smoke note hijacked" },
      }),
    { status: 409, text: FOREIGN_KEY_VIOLATION },
  ],
  [
    "second account cannot read first account's observation through the Data API",
    () => restRequest(byId("match_observations", OBSERVATION_IDS[1]), { account: "B" }),
    { status: 200, body: "[]" },
  ],
  [
    "second account cannot change first account's observation through the Data API",
    () => restChange("PATCH", byId("match_observations", OBSERVATION_IDS[1]), "B", { goal_id: firstGoalId() }),
    { status: 403, text: PERMISSION_DENIED },
  ],
  [
    "second account cannot delete first account's observation through the Data API",
    () => restChange("DELETE", byId("match_observations", OBSERVATION_IDS[1]), "B"),
    { status: 200, body: "[]" },
  ],
  [
    "second account cannot add an observation to first account's match through the Data API",
    () =>
      restRequest("match_observations", {
        method: "POST",
        account: "B",
        json: {
          id: randomUUID(),
          match_id: capturedId(matchAId, "Match id"),
          player_id: capturedId(playerAId, "Player id"),
          goal_id: firstGoalId(),
        },
      }),
    { status: 409, text: FOREIGN_KEY_VIOLATION },
  ],
  // anon has no grant at all, so a list (even an empty one) would mean the revoke is gone.
  ...DATA_API_TABLES.map((table) => [
    `anon cannot read ${table} through the Data API`,
    () => restRequest(`${table}?select=id&limit=1`),
    { status: 401, text: PERMISSION_DENIED },
  ]),
  // Back as account A: the 404 above must mean RLS blocked the update, not that the route broke.
  [
    "signin accepts first account again",
    () => {
      jar.clear();
      return request("/api/auth/signin", { method: "POST", form: { email, password } });
    },
    { status: 302, location: "/" },
  ],
  [
    "first account's player keeps its name",
    () => request("/players"),
    { status: 200, text: PLAYER_NAME, absent: "Smoke Hijacked" },
  ],
  ["first account's goal stays active", requestCapturedPlayerGoals, { status: 200, text: EDITED_GOAL_TEXT }],
  ["first account's note survives the foreign delete", requestCapturedMatch, { status: 200, text: NOTE_TEXTS[1] }],
  [
    "first account's observation survives the foreign delete",
    requestCapturedMatch,
    { status: 200, text: OBSERVATION_IDS[1] },
  ],
  [
    "first account's match keeps its empty tournament name",
    () => requestSummary(unnamedMatchId),
    { status: 200, text: 'name="tournament_name"', absent: "Smoke Hijacked Cup" },
  ],
  ["first account's match survives the foreign delete", () => requestSummary(matchAId), { status: 200 }],
  // The same Data API reads as account B's above, now as the owner: exactly one unchanged row each.
  // This is also the positive control of each filter, so a typo cannot pass as a refusal.
  [
    "first account's player is unchanged in the Data API",
    () => restRequest(byId("players", capturedId(playerAId, "Player id"), "name"), { account: "A" }),
    { status: 200, body: JSON.stringify([{ name: PLAYER_NAME }]) },
  ],
  [
    "first account's goal is unchanged in the Data API",
    () => restRequest(byId("player_goals", firstGoalId(), "text,active"), { account: "A" }),
    { status: 200, body: JSON.stringify([{ text: EDITED_GOAL_TEXT, active: true }]) },
  ],
  [
    "first account's match log is unchanged in the Data API",
    () => restRequest(byId("matches", capturedId(matchAId, "Match id"), "revision,events"), { account: "A" }),
    {
      status: 200,
      // Getter: account A's own read before account B's block, verbatim.
      get body() {
        if (!matchABeforeDataApi) throw new Error("Account A's read of match A was not captured");
        return matchABeforeDataApi.body;
      },
    },
  ],
  [
    "first account's unnamed match is unchanged in the Data API",
    () =>
      restRequest(byId("matches", capturedId(unnamedMatchId, "Unnamed match id"), "tournament_name"), {
        account: "A",
      }),
    { status: 200, body: JSON.stringify([{ tournament_name: null }]) },
  ],
  [
    "first account's note is unchanged in the Data API",
    () => restRequest(byId("match_notes", NOTE_IDS[1], "id,text"), { account: "A" }),
    { status: 200, body: JSON.stringify([{ id: NOTE_IDS[1], text: NOTE_TEXTS[1] }]) },
  ],
  [
    "first account's observation is unchanged in the Data API",
    () => restRequest(byId("match_observations", OBSERVATION_IDS[1], "id,goal_id"), { account: "A" }),
    {
      status: 200,
      // Getter: the goal id is captured by an earlier step, after this array is built.
      get body() {
        return JSON.stringify([{ id: OBSERVATION_IDS[1], goal_id: goalIds.get(GOAL_TEXTS[0]) }]);
      },
    },
  ],
  // Match A has observations and notes, so the delete only passes when they cascade with it.
  [
    "a match with observations and notes is deleted",
    () => deleteMatch(matchAId),
    { status: 302, location: "/matches?deleted=1" },
  ],
  ["summary of the deleted match is gone", () => requestSummary(matchAId), { status: 404 }],
  [
    "match history drops the deleted match",
    () => request("/matches"),
    {
      status: 200,
      // The other matches of account A stay.
      get text() {
        return `href="/matches/${shortMatchId}/summary"`;
      },
      get absent() {
        return `href="/matches/${matchAId}/summary"`;
      },
    },
  ],
];

// Read-only checks: a sign-in attempt for an account that does not exist proves the Worker reaches Supabase.
const productionSteps = [
  ["home renders", () => request("/"), { status: 200 }],
  ["history redirects anonymous user", () => request("/matches"), { status: 302, location: "/auth/signin" }],
  ["players redirects anonymous user", () => request("/players"), { status: 302, location: "/auth/signin" }],
  ["new match redirects anonymous user", () => request("/matches/new"), { status: 302, location: "/auth/signin" }],
  ["signin page renders", () => request("/auth/signin"), { status: 200 }],
  [
    "signin reaches Supabase",
    () =>
      request("/api/auth/signin", {
        method: "POST",
        form: { email: `smoke-probe-${Date.now()}@example.com`, password },
      }),
    { status: 302, location: "/auth/signin?error=invalid_credentials" },
  ],
  // The middleware redirects before the route runs, so nothing is written.
  [
    "match log save redirects anonymous user",
    () =>
      request(`/api/matches/${randomUUID()}/log`, {
        method: "PUT",
        json: { base_revision: 0, events: [PLAYER_POINT] },
      }),
    { status: 302, location: "/auth/signin" },
  ],
  ["match history redirects anonymous user", () => request("/matches"), { status: 302, location: "/auth/signin" }],
  [
    "match summary redirects anonymous user",
    () => request(`/matches/${randomUUID()}/summary`),
    { status: 302, location: "/auth/signin" },
  ],
  [
    "match note save redirects anonymous user",
    () => request(`/api/matches/${randomUUID()}/notes/${randomUUID()}`, { method: "PUT", json: { text: "probe" } }),
    { status: 302, location: "/auth/signin" },
  ],
];

const stepsByMode = { full: fullSteps, production: productionSteps };
const steps = Object.hasOwn(stepsByMode, MODE) ? stepsByMode[MODE] : null;
if (!steps) {
  console.log(`Unknown SMOKE_MODE "${MODE}", expected one of: ${Object.keys(stepsByMode).join(", ")}`);
  process.exit(1);
}
if (MODE === "full") {
  assertLocal("BASE_URL", BASE_URL);
  // Before the first write, so a remote SUPABASE_URL in .env stops the run up front.
  dataApiConfig();
}
console.log(`Smoke mode: ${MODE} against ${BASE_URL}`);

let failed = 0;
for (const [name, run, expected] of steps) {
  const actual = await run();
  const ok =
    actual.status === expected.status &&
    (expected.location === undefined || actual.location.startsWith(expected.location)) &&
    (expected.text === undefined || actual.body.includes(expected.text)) &&
    (expected.absent === undefined || !actual.body.includes(expected.absent)) &&
    (expected.body === undefined || actual.body === expected.body);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  -> ${actual.status} ${actual.location}`);
  if (!ok) {
    failed++;
    console.log(
      `      expected ${expected.status} ${expected.location ?? ""}${expected.text ? ` with "${expected.text}"` : ""}${
        expected.absent ? ` without "${expected.absent}"` : ""
      }${expected.body === undefined ? "" : ` with body exactly ${expected.body}`}`,
    );
  }
}

console.log(failed ? `\n${failed} step(s) failed` : "\nAll smoke steps passed");
process.exit(failed ? 1 : 0);
