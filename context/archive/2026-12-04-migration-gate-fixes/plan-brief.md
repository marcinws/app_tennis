# Bramka migracji — wersje tylko w bazie jako ostrzeżenie, tabele bez schematu jako błąd — Plan Brief

> Full plan: `context/changes/migration-gate-fixes/plan.md`

## What & Why

Przegląd PR #22 (etap 5) znalazł dwie wady w bramce migracji (`scripts/check-migrations.mjs`).

- **F1:** gdy baza ma wersję, której repo nie zna, bramka blokuje wdrożenie. Zatrzymałaby commit cofający PR z migracją oraz każdy push na `main` między `db push` a merge.
- **F2:** `create table` bez schematu po cichu wypada z sondy Data API.

## Starting Point

Bramka działa w jobie `deploy` przed `wrangler deploy` i w jobie `smoke` jako para przebiegów: pozytywny i negatywny. Oba zachowania potwierdzono lokalnie 2026-12-04. Kopia repo bez najnowszej migracji dała exit 1, a `create table matches_x` nie zmienił liczby sondowanych tabel.

## Desired End State

- Baza wyprzedzająca repo daje `WARN` i exit 0.
- Brak wersji z repo w bazie i `create table` bez schematu kończą się `FAIL`.
- `"public"."x"` jest sondowane jak `public.x`, a inny schemat pomijany z `INFO`.
- Job `smoke` dowodzi tego trzema przebiegami na prawdziwym CLI i lokalnej bazie.

## Key Decisions Made

| Decision                     | Choice                                                                         | Why (1 sentence)                                                                                       | Source          |
| ---------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | --------------- |
| Wersja tylko w bazie         | `WARN`, bez wpływu na wynik                                                    | Migracje są addytywne i wstecznie zgodne (`deploy-plan.md` 3.5), więc baza przed kodem jest bezpieczna | Przegląd PR #22 |
| Tabela bez schematu          | `FAIL` z plikiem i nazwą oraz wskazówką `public.`                              | Fail closed tam, gdzie sonda dziś milczy; wszystkie obecne migracje już używają `public.`              | Plan            |
| `"public"."x"`, inny schemat | Sondowane jak `public.x`; inny schemat pomijany z `INFO`                       | Schematy spoza Data API nie fałszują wyniku, a cudzysłowy nie omijają sondy                            | Plan            |
| Błąd formy nazwy             | Liczony jak nieudane sprawdzenie, skrypt działa dalej                          | Przebieg negatywny musi w jednym wyjściu pokazać wersję, `gate_probe` i tabelę bez schematu            | Plan            |
| Dowód F1                     | Trzeci krok w `smoke`: kopia bez najnowszej migracji, wymagany exit 0 i `WARN` | Ten sam wzorzec co dzisiejsza para przebiegów, bez mocków wyjścia CLI                                  | Plan            |
| Dowód F2                     | Drugi plik sondy w kroku negatywnym (`gate_probe_unqualified`)                 | Jeden krok sprawdza wszystkie błędy naraz, bez nowego startu bazy                                      | Plan            |

## Scope

**In scope:**

- `scripts/check-migrations.mjs`: F1 i F2;
- `.github/workflows/ci.yml`: rozszerzony krok negatywny i nowy krok „baza wyprzedza repo”;
- `test-plan.md` §6.5 i §6.6, `deploy-plan.md` 3.5.

**Out of scope:**

- F3 (`drop table` i zakomentowane `create table`);
- F4 (hook końca tury przy zmianach dokumentacji);
- testy jednostkowe na sztucznym wyjściu CLI;
- zmiany procedury `db push` i roli `migrations_reader`.

## Architecture / Approach

Klasyfikacja wersji zostaje, zmienia się tylko skutek `unknownToRepo`. Zbieranie tabel rozpoznaje schemat i cudzysłowy, a błąd formy dokłada się do licznika nieudanych sprawdzeń. CI dostaje trzeci krok na kopii `supabase/` z `--workdir`, na wzór istniejących.

## Phases at a Glance

| Phase                  | What it delivers                                           | Key risk                                                        |
| ---------------------- | ---------------------------------------------------------- | --------------------------------------------------------------- |
| 1. Bramka i dowód w CI | F1 i F2 w skrypcie, trzy przebiegi w `smoke`, break-checki | Regex nazw z cudzysłowami przepuści formę, której nie testujemy |
| 2. Dokumentacja        | §6.5, §6.6 i 3.5 zgodne z wyjściem bramki                  | —                                                               |

**Prerequisites:** lokalny Supabase (Podman) do kryteriów fazy 1; gałąź `migration-gate-fixes` i PR, bo push na `main` wdraża.
**Estimated effort:** ~1 sesja.

## Open Risks & Assumptions

- `WARN` nie blokuje, więc migracja, która nie jest wstecznie zgodna, przejdzie z ostrzeżeniem. Pilnuje tego reguła z 3.5, nie bramka.
- Zakładamy, że `migration list` dalej raportuje wersje tylko z bazy z pustym `local` (CLI 2.122.0, sprawdzone lokalnie).

## Success Criteria (Summary)

- Commit cofający migrację wdraża się z `WARN` zamiast zatrzymywać się na bramce.
- Tabela bez schematu zatrzymuje wdrożenie z czytelnym `FAIL`.
- Każdy PR dowodzi obu zachowań w jobie `smoke`.
