# Testy kolejki synchronizacji bez sieci (etap 2) — Plan Brief

> Full plan: `context/changes/testing-sync-queue-offline/plan.md`
> Research: `context/changes/testing-sync-queue-offline/research.md`

## What & Why

Ryzyko #2 z planu testów: punkty, notatki i obserwacje zapisane bez sieci mogą przepaść albo zdublować się po powrocie sieci, po przeładowaniu albo przy odpowiedzi 4xx/5xx/503. Dziś czyste funkcje obu kolejek mają testy jednostkowe, ale silniki kolejek (kolejność zapisu, ponawianie, wznawianie, wysyłka w toku) nie mają żadnych. Etap ma udowodnić „dokładnie raz” liczbą zapisów po stronie serwera, a nie końcowym statusem 200.

## Starting Point

- **Punkty.** To migawka całego dziennika w `localStorage`, wysyłana `PUT`-em z CAS na `revision`. Serwer rozpoznaje powtórkę po treści (`log.ts:96-167`).
- **Notatki i obserwacje.** To kolejka FIFO operacji z id od klienta, a 23505 jest traktowane jako sukces.
- **Wspólne.** Oba silniki są prywatnymi domknięciami w hookach, a Vitest działa w `node` bez `localStorage`.
- **Znane problemy:**
  - otwarte F5: 408, 429 i obce 403 zatrzymują kolejkę punktów, a `log.ts` nie loguje 4xx;
  - undo po utraconej odpowiedzi kończy się fałszywym 409.

## Desired End State

`npm test` uruchamia w jsdom testy integracyjne prawdziwych silników obu kolejek. Podstawiony `fetch` wywołuje prawdziwe trasy na fake'u Supabase, który liczy zapisy. Każdy scenariusz sprawdza trzy rzeczy: stan serwera, liczbę zapisów i `localStorage`.

Kolejka punktów ponawia 408, 429 i obce 4xx. Zatrzymuje się tylko na znanym kodzie trasy i nigdy nie gubi kopii. `log.ts` loguje każde odrzucenie. `test-plan.md` §6.2 zawiera przepis na kolejny test kolejki.

## Key Decisions Made

| Decision                                       | Choice                                                                                                            | Why (1 sentence)                                                                              | Source   |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | -------- |
| Miara „dokładnie raz” dla punktów              | Liczba udanych UPDATE `matches` + równość dziennika                                                               | Punkty to migawka z CAS, więc dublowanie widać tylko jako dodatkowy zapis                     | Research |
| Reguła 4xx punktów (F5)                        | Czerwony test, potem fix: 408, 429 i nieznane 4xx → retry; lista `LOG_REJECTION_CODES`; `console.warn` w `log.ts` | Błąd przejściowy nie może zatrzymać kolejki, a odrzucenie ma zostawić ślad; wzorzec z notatek | Plan     |
| Kopia punktów przy znanym kodzie odrzucenia    | Zostaje (zatrzymanie, nie usunięcie)                                                                              | Usunięcie skasowałoby cały dziennik meczu                                                     | Plan     |
| Fałszywy 409 przy undo po utraconej odpowiedzi | Test utrwalający, poprawka w osobnej zmianie                                                                      | Dane nie giną, a naprawa wymaga zmiany protokołu                                              | Plan     |
| Symulacja serwera                              | Prawdziwe handlery tras + fake Supabase w pamięci (`vi.mock("@/lib/supabase")`)                                   | Testuje prawdziwą deduplikację zamiast jej kopii                                              | Plan     |
| Środowisko i dostęp                            | jsdom (docblock per plik) + eksport `createMatchLogStore`/`createMatchNotesStore`                                 | Jedna nowa zależność, prawdziwe API przeglądarki, bez Reacta w teście                         | Plan     |
| Zakres                                         | Kolejka punktów oraz notatek i obserwacji                                                                         | Ten sam harness pokrywa obie kolejki z ryzyka #2                                              | Plan     |
| Undo w trakcie wysyłki (z etapu 1)             | Scenariusz integracyjny: końcowo `[a]`, 2 zapisy, kopia usunięta                                                  | Odłożony z etapu 1, bo wymagał `localStorage` i `fetch`                                       | Research |

## Scope

**In scope:**

- jsdom, wydzielenie silników do `src/components/hooks/*-store.ts`, harness w `src/test-support/`
- 11 scenariuszy punktów (offline/online, utracona odpowiedź, 5xx/503, 200 bez rewizji, przeładowanie, podwójny start, konflikt, undo w trakcie wysyłki, undo po utraconej odpowiedzi, przekierowanie/401)
- Reguła 4xx punktów i ślad odrzucenia w `log.ts`
- 7 scenariuszy notatek (FIFO, idempotencja PK, przejściowe, obce 4xx, `:rejected`, para put/delete, przeładowanie)
- §6.2, §6.6 i §4 w `test-plan.md`, linia w CLAUDE.md

**Out of scope:**

- Naprawa fałszywego 409 przy undo
- Testy warstwy React i middleware
- Prawdziwe przeładowanie offline (etap 3, E2E)
- Limit prób dla ponawianych 4xx
- Zmiany zachowania kolejki notatek

## Architecture / Approach

Test w jsdom tworzy prawdziwy store i podstawia globalny `fetch` routerem z harnessu. Router domyślnie wywołuje prawdziwy handler trasy z minimalnym `APIContext`. Trasa rozmawia z fake'iem Supabase w pamięci (CAS, 23505, 23503, liczniki zapisów). Skrypt per żądanie wstrzykuje awarie:

- `offline`;
- `lostResponse` (zapis wykonany, odpowiedź rzucona);
- `respond(status, body)`, czyli 503 `auth_unavailable` i obce 403;
- `redirect`.

Fake timery i pomocnik `settle()` deterministycznie przewijają backoff.

## Phases at a Glance

| Phase                             | What it delivers                                                                      | Key risk                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1. Harness i wydzielenie silników | jsdom, eksport store'ów, fake Supabase, router fetch, 2 testy dymne                   | `astro/zod` lub łańcuch zapytań nie dadzą się uruchomić w Vitest         |
| 2. Punkty: dokładnie raz          | 11 scenariuszy + celowe zepsucie                                                      | Asercje w stanie pośrednim przy źle opróżnionych timerach                |
| 3. Reguła 4xx (F5)                | Czerwone testy → `LOG_REJECTION_CODES`, retry 408/429/obcych, `console.warn` w trasie | Pominięty kod z `replayMatch` → prawdziwe odrzucenie ponawiane bez końca |
| 4. Notatki i obserwacje           | 7 scenariuszy + celowe zepsucie                                                       | Fake DB nie odwzoruje kodów 23505/23503 tak, jak robi to PostgREST       |
| 5. Dokumentacja                   | Przepis §6.2, lekcja §6.6, §4, CLAUDE.md                                              | —                                                                        |

**Prerequisites:** zielony `main` (etap 1 zamknięty), dostęp do npm do instalacji jsdom.
**Estimated effort:** ok. 3–4 sesje. Najwięcej zajmie harness (Phase 1) i scenariusze punktów (Phase 2).

## Open Risks & Assumptions

- Zakładamy, że `astro/zod` i `astro` (typy) importują się w Vitest bez środowiska Astro. Phase 1 to weryfikuje i zatrzymuje się, jeśli nie.
- Fake Supabase jest kruchy wobec zmian zapytań w trasach. Nieobsługiwane wywołanie musi rzucać błąd, żeby nie dawać fałszywej zieleni.
- Ponawianie obcych 4xx bez limitu (decyzja z archiwum `2026-11-26`) obejmuje teraz także punkty. Trwała blokada WAF to ponawianie co 30 s.

## Success Criteria (Summary)

- Każdy scenariusz ryzyka #2 ma zielony test integracyjny, który sprawdza liczbę zapisów na serwerze i stan kopii na telefonie. Celowe zepsucie deduplikacji daje czerwony test.
- 429 lub obce 403 w trakcie meczu nie zatrzymują zapisu punktów. Odrzucenie przez trasę zostawia log na serwerze i kopię na telefonie.
- Kolejny test kolejki da się dopisać według §6.2 bez znajomości tej zmiany.
