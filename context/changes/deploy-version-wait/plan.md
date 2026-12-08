# Job deploy czeka na wersję, która faktycznie obsługuje ruch — Implementation Plan

## Overview

Krok czekania w jobie `deploy` nie potrafi rozpoznać, która wersja Workera odpowiada, więc smoke po wdrożeniu i smoke po rollbacku mogą trafić w niewłaściwą wersję. Dowód: run 48024313359 (opis w `change.md`).

## Desired End State

- **Nagłówek wersji:** każda odpowiedź Workera niesie `X-Worker-Version` z id wersji (binding `version_metadata` w `wrangler.jsonc`, middleware).
- **Przed smoke po wdrożeniu:** krok czekania odpytuje `/`, dopóki nagłówek nie jest równy wdrożonemu id (do 180 s).
- **Przed smoke po rollbacku:** nowy krok czeka, aż nagłówek przestanie pokazywać wycofywane id. Poprzednia wersja może nie mieć nagłówka.

## What We're NOT Doing

- Wersja w liniach logów aplikacji (reszta X8).
- Zmiany kroku `Record the version currently serving production`.

## Phase 1: Nagłówek wersji i czekanie w CI

### Changes Required

- `src/lib/services/worker-version.ts` i test: `withVersionHeader` (także dla niemutowalnych nagłówków `Response.redirect`).
- `src/middleware.ts`: nagłówek na każdej odpowiedzi.
- `src/env.d.ts`: deklaracja `cloudflare:workers`.
- `wrangler.jsonc`: `version_metadata`.
- `.github/workflows/ci.yml`: czekanie na nagłówek przed smoke i po rollbacku.

### Success Criteria

#### Automated Verification

- Test `withVersionHeader` nie przechodzi przed poprawką (brak modułu), a po niej przechodzi.
- Break-check: bez kopii odpowiedzi przy niemutowalnych nagłówkach test przekierowania nie przechodzi.
- Lokalny preview zwraca `X-Worker-Version` na 200 i 302, a wyrażenie z CI wyciąga id.
- Lint, `astro check`, `npm test` i lokalny smoke przechodzą.

#### Manual Verification

- Po merge job `deploy` czeka na nową wersję, produkcyjny smoke przechodzi i poprawka logowania (PR #24) jest na produkcji.

## Progress

### Phase 1: Nagłówek wersji i czekanie w CI

#### Automated

- [x] 1.1 Test withVersionHeader czerwony przed poprawką, zielony po niej — 1a4c117
- [x] 1.2 Break-check niemutowalnych nagłówków — 1a4c117
- [x] 1.3 Preview zwraca X-Worker-Version, wyrażenie z CI wyciąga id — 1a4c117
- [x] 1.4 Lint, astro check, npm test i lokalny smoke przechodzą — 1a4c117

#### Manual

- [x] 1.5 Wdrożenie po merge czeka na nową wersję, smoke produkcyjny zielony — 1a4c117
