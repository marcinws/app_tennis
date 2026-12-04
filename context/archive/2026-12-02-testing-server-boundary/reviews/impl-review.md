<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Etap 4 planu testów — granica serwera (walidacja i izolacja kont)

- **Plan**: context/changes/testing-server-boundary/plan.md
- **Scope**: Full plan
- **Reviewed phases**: 1, 2, 3, 4
- **Date**: 2026-12-04
- **Verdict**: NEEDS ATTENTION
- **Findings**: 0 critical, 3 warnings, 5 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | WARNING |
| Scope Discipline    | PASS    |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

Success criteria re-run on HEAD 4f3383f (2026-12-04):

- `npx vitest run src/test-support/routes` gives 51 passed.
- `npm test` gives 433 passed.
- `npm run lint`, `npx astro check` (0 errors) and `prettier --check` all pass.
- Smoke on the local stack passes in full and production mode.

The break checks (1.2, 2.2, 3.3) were run during implementation and recorded there. All manual rows are `[x]` and were confirmed by the user in the session.

## Findings

### F1 — Smoke w trybie pełnym nie blokuje zdalnego BASE_URL

- **Severity**: ⚠️ WARNING
- **Impact**: 🔎 MEDIUM — real tradeoff; pause to reason through it
- **Dimension**: Safety & Quality
- **Location**: scripts/smoke.mjs:12, :250
- **Detail**:
  - Running `BASE_URL=<produkcja> npm run smoke` without `SMOKE_MODE` creates two accounts, players, matches and notes in production through the app routes.
  - Only after those writes does the Data API block fail, because `.env` holds local keys.
  - The risk existed before this branch: the script relied on convention and CLAUDE.md. The branch adds no guard.
  - The new Data API block also tightens the dependency on a local `.env`.
- **Fix**: In full mode, refuse to start unless `BASE_URL` points to localhost or 127.0.0.1. Do the same for `SUPABASE_URL` after `.env` is loaded, unless `SMOKE_ALLOW_REMOTE=1` is set.
  - Strength: Turns a convention into a check. CI and local runs use `http://localhost:4321` and `127.0.0.1:54321`, so they are unaffected.
  - Tradeoff: Full smoke against a staging server will need the flag.
  - Confidence: HIGH — every full-mode run in CI and in CLAUDE.md is local.
  - Blind spot: Nothing found in the repo runs full mode remotely; external scripts were not checked.
- **Decision**: FIXED — pełny tryb smoke odmawia startu, gdy BASE_URL lub SUPABASE_URL nie wskazuje localhost/127.0.0.1 (chyba że SMOKE_ALLOW_REMOTE=1); sprawdzone na example.com i *.supabase.co

### F2 — Granica 200/201 znaków notatki tylko w ASCII

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/test-support/routes/notes-observations.test.ts:115, :189
- **Detail**:
  - `parseNoteText` counts code points (`Array.from(text).length`, `src/lib/services/match-notes.ts:27`), just like Postgres `char_length`.
  - The test pair uses ASCII only, so a regression to `text.length` (UTF-16 units) would stay green.
  - Such a regression would reject a 200-character note with emoji, which the database would accept.
- **Fix**: Add an accepted case of 200 astral characters (for example `"🎾".repeat(200)`) → 200, `writes.match_notes === 1`.
- **Decision**: FIXED — przypadek „accepts 200 characters outside the BMP” (200 × 🎾); zepsucie liczenia na text.length daje czerwony test

### F3 — test-plan.md §2 #7 nieaktualny po fazie 3

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: context/foundation/test-plan.md:45
- **Detail**:
  - The "najtańsza warstwa" cell of row #7 still says "przez Data API brak — do dodania", although phase 3 added that coverage.
  - The refusal shapes in the Data API are in §6.4, not §6.6 as the plan said. The content exists, so that part is fine.
  - The `researched` status of stage 4 in §3 is updated by `/10x-test-plan` on reconciliation, so it is not part of this finding.
- **Fix**: Change the §2 #7 cell to "smoke: przez trasy i bezpośrednio przez Data API (od etapu 4)".
- **Decision**: FIXED — komórka §2 #7: „smoke: przez trasy i bezpośrednio przez Data API (od etapu 4)”

### F4 — DELETE obserwacji z id spoza uuid bez testu trasy

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/test-support/routes/notes-observations.test.ts:201
- **Detail**:
  - DELETE is tested only for notes.
  - DELETE in `observations/[observationId].ts` also rejects malformed ids through `rejected(...)` with a warn, and no test covers that path.
  - The code-coverage test still passes because the PUT cases cover `not_found`.
- **Fix**: Add the same two malformed-id cases for the observations DELETE.
- **Decision**: FIXED — dwa przypadki DELETE obserwacji z id spoza uuid (404 not_found, warn, writes 0)

### F5 — Diagnostyka smoke: brak nazwy kroku przy wyjątku i powodu odmowy GoTrue

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: scripts/smoke.mjs:1018, :261-273
- **Detail**:
  - `await run()` has no try/catch, so a network error or a "not captured" throw ends the run with a stack trace that does not name the step.
  - When GoTrue sign-in fails, the step shows only the status. Its error payload holds no token, but it is dropped anyway.
  - The exit code stays correct, so CI still goes red.
- **Fix**:
  - Wrap `run()`, print `ERROR <step>: <message>` with `cause?.code`, and exit 1.
  - When sign-in fails, return `error_code`/`msg` as the body.
- **Decision**: SKIPPED

### F6 — Przypadki przyjęte w log.test.ts nie sprawdzają braku ostrzeżenia

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: src/test-support/routes/log.test.ts:238, :246
- **Detail**: "accepts the nearest legal score" and "accepts 5:3" do not assert `warn` was not called, unlike `ACCEPTED_BOUNDARY_CASES` in the same file and the accepted cases in `notes-observations.test.ts`.
- **Fix**: Add `expect(warn).not.toHaveBeenCalled()` to both tests.
- **Decision**: SKIPPED

### F7 — „Cel innego gracza” w teście trasy dowodzi tylko mapowania 23503

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/test-support/routes/notes-observations.test.ts:152
- **Detail**:
  - The route has no check of its own. The refusal comes from the composite foreign key simulated in the fake (`fake-supabase.ts:187-190`).
  - The real constraint is proven by smoke ("cannot add an observation…", 409 23503).
  - The split is correct, but the test does not say so.
- **Fix**: Add a one-line comment that the real foreign key is checked by smoke.
- **Decision**: SKIPPED

### F8 — Kosmetyczne odchylenia od planu

- **Severity**: 💡 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Plan Adherence
- **Location**: scripts/smoke.mjs:282; CLAUDE.md:25
- **Detail**:
  - `restRequest` takes the account ("A"/"B") instead of a token. Tokens stay in a `Map` and never pass through step code, which is safer than planned.
  - The CLAUDE.md line got a slightly reworded tail, with the same meaning.
- **Fix**: None needed; recorded for the record.
- **Decision**: SKIPPED — kosmetyczne, bez poprawki
