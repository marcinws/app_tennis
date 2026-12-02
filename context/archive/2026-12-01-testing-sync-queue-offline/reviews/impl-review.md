<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Testy kolejki synchronizacji bez sieci (etap 2)

- **Plan**: context/changes/testing-sync-queue-offline/plan.md
- **Scope**: Full plan
- **Reviewed phases**: 1, 2, 3, 4, 5
- **Date**: 2026-12-02
- **Verdict**: REJECTED
- **Findings**: 1 critical, 1 warning, 5 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | FAIL    |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

Zgodność z planem: wszystkie 11 scenariuszy punktów i 7 scenariuszy notatek jest obecnych. Każdy sprawdza stan serwera, liczbę zapisów i `localStorage`. Wydzielenie silników nie zmienia logiki (diff względem `e890444`). Granice „What We're NOT Doing” są zachowane.

Kryteria automatyczne zostały uruchomione ponownie 2026-12-02 i przechodzą:

- `npm test`: 391 testów;
- lint;
- `astro check`: 0 błędów;
- build;
- Prettier na plikach zmiany.

## Findings

### F1 — Plik testu w `src/pages` jest budowany jako trasa produkcyjna

- **Severity**: ❌ CRITICAL
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/pages/api/matches/[id]/log.test.ts
- **Detail**: Astro traktuje każdy plik `.ts` w `src/pages` jako endpoint.
  - Świeży build rejestruje trasę `/api/matches/[id]/log.test` (`dist/server/entry.mjs`), a do Workera trafiają vitest (chunk `log_*.mjs` ok. 590 KB) i `fake-supabase`.
  - Zalogowany użytkownik może wywołać tę trasę, co uruchamia `describe`/`vi.mock` poza runnerem.
  - Lokalizację wybrał plan (Phase 3, punkt 1), więc to błąd planu.
  - Zmiana nie jest wypchnięta, ale następny push na `main` wdroży ją na produkcję.
- **Fix**: Przenieść test poza `src/pages`, np. do `src/test-support/routes/log.test.ts` z importem `@/pages/api/matches/[id]/log`. Dodać w CLAUDE.md zasadę „żadnych `*.test.ts` w `src/pages`”. Przebudować i sprawdzić, że `grep -r "log.test\|createFakeSupabase" dist/server` nic nie zwraca.
- **Decision**: FIXED — test przeniesiony do `src/test-support/routes/log.test.ts`, zasada w CLAUDE.md; świeży build bez `log.test` i `createFakeSupabase` w `dist/`

### F2 — Trwały obcy 4xx jest ponawiany bez końca i widać go tylko na telefonie

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/services/match-sync.ts:137-146, src/components/hooks/match-log-store.ts:190-210
- **Detail**: 4xx bez kodu trasy jest ponawiany co najwyżej co 30 s, bez limitu. Dotyczy to stałej reguły WAF, HTML 404 lub 405 po zmianie trasy i 413 z platformy.
  - Dane nie giną, bo kopia zostaje.
  - Ślad jest wyłącznie po stronie telefonu: status „Błąd zapisu (http_4xx), ponawiam” i jedno `console.error`. Gdy blokuje brzeg sieci, serwer nie widzi żądania.
  - To decyzja planu, zgodna z kolejką notatek (archiwum `2026-11-26`).
- **Fix**: Zapisać w `test-plan.md` §6.6, że ta klasa błędów jest widoczna tylko na telefonie, do podjęcia przy wyborze trackera błędów.
- **Decision**: FIXED — notatka w `test-plan.md` §6.6

### F3 — `stallLogged` nie jest zerowany po wyborze w konflikcie ani przy ponownym `start()`

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/hooks/match-log-store.ts:53, :249-251, :312-342
- **Detail**: Flaga jest zerowana tylko po `saved` i w `changeActions`. Seria ponowień po `keepMine`/`keepServer` albo po `stop()`/`start()` na tym samym store nie zaloguje zablokowanej wysyłki. Wyścigów z `generation`/`inFlight` brak.
- **Fix**: Zerować `stallLogged` także w `keepMine`, `keepServer` i `start()`.
- **Decision**: FIXED — zerowanie w `start()`, `keepServer`, `keepMine`; test „logs a stalled queue again after the store is stopped and started” czerwony przed poprawką, zielony po

### F4 — Wyciszony `console.error` w testach kolejek może ukryć nieoczekiwany błąd

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/components/hooks/match-log-store.test.ts:28-30, src/components/hooks/match-notes-store.test.ts:33-35
- **Detail**: `console.error` i `console.warn` są wyciszone w każdym teście. Nieoczekiwany log, np. „Failed to save match log on the device”, przejdzie niezauważony. Asercje statusu i `localStorage` łapią większość regresji.
- **Fix**: W testach szczęśliwej ścieżki sprawdzać, że `console.error` nie został wywołany.
- **Decision**: FIXED — testy dymne obu kolejek sprawdzają brak `console.error` (notatki także `console.warn`); break-check: log przy zapisie daje czerwony test

### F5 — Test listy kodów nie łapie dryfu po stronie trasy

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/services/match-sync.test.ts:131-144
- **Detail**: Lista w teście to ręczna kopia `LOG_REJECTION_CODES`. Ważniejszy kierunek, czyli nowy kod w trasie, łapie typowanie `rejected()`, a `log.test.ts` sprawdza wszystkie 6 kodów na prawdziwej trasie.
- **Fix**: W `log.test.ts` sprawdzić, że lista przypadków pokrywa cały `LOG_REJECTION_CODES`.
- **Decision**: FIXED — `REJECTION_CASES` w `log.test.ts` plus test pokrycia `LOG_REJECTION_CODES`; break-check: nowy kod na liście daje czerwony test

### F6 — Komentarz w `vitest.config.ts` jest nieaktualny

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Pattern Consistency
- **Location**: vitest.config.ts
- **Detail**: Komentarz mówi „unit tests cover pure domain code only”, a są już testy integracyjne w jsdom.
- **Fix**: Zaktualizować komentarz: testy integracyjne kolejek włączają jsdom docblockiem.
- **Decision**: FIXED — komentarz opisuje środowisko node i docblock jsdom dla testów kolejek

### F7 — Status etapu 2 w `test-plan.md` §3 to nadal `planned`

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Success Criteria
- **Location**: context/foundation/test-plan.md §3
- **Detail**: Implementacja jest skończona, a wiersz etapu 2 nadal pokazuje `planned`. Plan zostawia aktualizację orkiestratorowi (`/10x-test-plan`).
- **Fix**: Uruchomić `/10x-test-plan`, który uzgodni status, albo ustawić `implementing`/`complete` ręcznie.
- **Decision**: FIXED — status etapu 2 w §3 ustawiony na `complete`
