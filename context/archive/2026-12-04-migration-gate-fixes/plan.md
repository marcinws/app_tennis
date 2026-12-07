# Bramka migracji — wersje tylko w bazie jako ostrzeżenie, tabele bez schematu jako błąd — Implementation Plan

## Overview

Dwie poprawki z przeglądu PR #22 (etap 5, `context/archive/2026-12-04-testing-quality-gates/`) w `scripts/check-migrations.mjs`.

- **F1:** wersja migracji obecna w bazie, a nieznana repo, przestaje blokować wdrożenie i daje ostrzeżenie.
- **F2:** `create table` bez schematu przestaje być pomijany po cichu i kończy się błędem.

Job `smoke` dowodzi obu zachowań na lokalnym Supabase.

## Current State Analysis

- `scripts/check-migrations.mjs:105-106` liczy wersje `local` bez `remote` (brak w bazie) i `remote` bez `local` (`unknownToRepo`). Oba przypadki ustawiają `ok = false` (`:118-121`), więc bramka w `deploy` blokuje wdrożenie, gdy baza wyprzedza repo. Lokalnie potwierdzone 2026-12-04: kopia repo bez `20261125160000_allow_match_delete.sql` dała `FAIL the database has migrations unknown to the repo: 20261125160000` i exit 1.
- Zablokowane zostałyby:
  - commit cofający PR z migracją, bo migracja zostaje w bazie;
  - każdy push na `main` między `db push` z gałęzi PR a jej merge, zgodnie z procedurą w `context/deployment/deploy-plan.md` punkt 3.5.
- Punkt 3.5 w `deploy-plan.md` wymaga migracji addytywnych i wstecznie zgodnych, więc baza przed kodem jest stanem bezpiecznym. Groźny jest odwrotny przypadek, czyli kod bez swojej migracji, i ten zostaje błędem.
- `scripts/check-migrations.mjs:20`: `CREATE_TABLE` dopasowuje tylko `public.<nazwa>` bez cudzysłowów. `create table matches_x (...)` nie trafia do sondy, a wyjście nadal mówi „5 tables” (potwierdzone lokalnie). Wszystkie 5 obecnych migracji używa `public.<nazwa>` (`supabase/migrations/*.sql`), więc poprawka nie zmienia wyniku na dzisiejszym repo.
- `fail()` (`:22-25`) kończy proces od razu. Błąd formy nazwy tabeli nie może go używać, bo przebieg negatywny musi pokazać w jednym wyjściu brakującą wersję, `gate_probe` i błąd F2.
- `.github/workflows/ci.yml`, job `smoke`, ma dziś dwa kroki bramki: pozytywny na repo i negatywny na kopii `supabase/` w `$RUNNER_TEMP/gate-probe` z `29991231000000_gate_probe.sql`. Krok negatywny wymaga niezerowego wyjścia, `29991231000000` i `gate_probe`.

## Desired End State

- `npm run check:migrations` daje exit 0 i wiersz `WARN`, gdy baza ma wersje nieznane repo. Wiersz wymienia te wersje i mówi, że baza wyprzedza kod.
- `create table` bez schematu kończy się wierszem `FAIL` z nazwą pliku i tabeli oraz wskazówką „dopisz `public.`”. Pozostałe sprawdzenia mimo to się wykonują.
- `"public"."x"` i `public."x"` są sondowane jak `public.x`.
- Tabela w innym schemacie (`private.x`) jest pomijana z wierszem informacyjnym.
- Job `smoke` ma trzy przebiegi bramki: pozytywny, negatywny (F2 dopisane) i nowy „baza wyprzedza repo” (F1). Wszystkie są zielone, a celowe zepsucie poprawki F1 albo F2 robi któryś z nich czerwonym.

### Key Discoveries:

- `scripts/check-migrations.mjs:105-122`: klasyfikacja wersji i jej wiersze PASS/FAIL.
- `scripts/check-migrations.mjs:171-179`: zbieranie tabel z plików i warunek „żadnej tabeli”.
- `.github/workflows/ci.yml`, kroki „Migration gate passes…” i „Migration gate fails…”: wzorzec kopii z `--workdir` i asercji przez `grep`.
- `context/foundation/test-plan.md` §6.5 punkt 2: przepis na dowód bramki parą przebiegów.

## What We're NOT Doing

- F3: tabele usunięte przez `drop table` lub zakomentowane `create table` nadal trafiają do sondy.
- F4: hook końca tury przy zmianach samej dokumentacji.
- Zmiany procedury `db push` i roli `migrations_reader`.
- Testy jednostkowe skryptu na sztucznym wyjściu CLI. Dowodem pozostają przebiegi na prawdziwym CLI i bazie w jobie `smoke`.
- Usuwanie komentarzy SQL przed parsowaniem.

## Implementation Approach

Klasyfikacja wersji zostaje, zmienia się tylko konsekwencja dla `unknownToRepo`: wiersz `WARN` bez wpływu na wynik. Zbieranie tabel rozpoznaje schemat i cudzysłowy. Błędy formy nazwy są liczone razem z nieudanymi sprawdzeniami zamiast przerywać skrypt. CI dostaje trzeci krok na wzór istniejących, a krok negatywny drugi plik sondy.

## Phase 1: Bramka i dowód w CI

### Overview

Poprawki F1 i F2 w skrypcie oraz ich dowód w jobie `smoke`.

### Changes Required:

#### 1. Wersje tylko w bazie jako ostrzeżenie (F1)

**File**: `scripts/check-migrations.mjs`

**Intent**: Baza wyprzedzająca repo jest bezpieczna (migracje addytywne, `deploy-plan.md` 3.5), więc nie może blokować wdrożenia, a commit cofający ma przejść. Stan ma być jednak widoczny w logu.

**Contract**:

- `unknownToRepo` nie zmienia już `ok`.
- Gdy lista nie jest pusta, skrypt wypisuje wiersz zaczynający się od `WARN  ` z wersjami, na przykład `WARN  the database has migrations unknown to the repo (database ahead of code): 20261125160000`, i drugi wiersz z wcięciem: „expected after reverting a migration or before its PR is merged; migrations must stay additive”.
- `PASS  all N migrations are in the database` wypisuje się nadal, gdy nie brakuje żadnej wersji z repo, także obok `WARN`.
- `notApplied` (brak w bazie) i `unseen` (zły `--workdir`) pozostają błędami.

#### 2. Forma nazwy tabeli (F2)

**File**: `scripts/check-migrations.mjs`

**Intent**: Tabela tworzona bez schematu nie może po cichu wypaść z sondy Data API. To jedyna kontrola, która wykrywa brak `public` w Exposed schemas.

**Contract**:

- Każde `create table [if not exists] <nazwa>` jest klasyfikowane według schematu:
  - `public.x`, `"public".x`, `public."x"` i `"public"."x"` (bez względu na wielkość liter słów kluczowych) dają tabelę `x` do sondy;
  - nazwa bez schematu to błąd formy: wiersz `FAIL  create table without a schema in <plik>: <nazwa>`, potem wiersz z wcięciem „write public.<nazwa>”;
  - inny schemat daje wiersz `INFO  skipped table <schemat>.<nazwa> (not in the public schema)` bez wpływu na wynik.
- Błędy formy zwiększają licznik nieudanych sprawdzeń i nie przerywają skryptu. Porównanie wersji i sonda tabel wykonują się dalej.
- Warunek „żadnej tabeli” (`:179`) dotyczy tabel `public` do sondy, jak dziś.
- Nagłówek `Migration gate: N migrations, M tables` liczy tabele do sondy.

#### 3. Dowód w jobie `smoke`

**File**: `.github/workflows/ci.yml` (job `smoke`)

**Intent**: Na każdym PR prawdziwe CLI i lokalna baza mają udowodnić oba nowe zachowania, na wzór istniejącej pary przebiegów.

**Contract**:

- **Krok negatywny (istniejący):** do kopii dochodzi drugi plik `29991231000001_gate_probe_unqualified.sql` z `create table gate_probe_unqualified (id int);`. Asercje: niezerowe wyjście oraz w wyjściu `29991231000000`, `gate_probe` i `without a schema`.
- **Nowy krok** „Migration gate warns when the database is ahead of the repo”, po kroku negatywnym:
  - kopia `supabase/` w `$RUNNER_TEMP/gate-ahead` bez najnowszego pliku migracji (wyznaczonego przez sortowanie nazw);
  - bramka z `--workdir`, wyjście w `$RUNNER_TEMP/gate-ahead.log`;
  - krok przechodzi tylko przy exit 0 i wierszu zaczynającym się od `WARN` z wersją usuniętego pliku. W przeciwnym razie `::error::` z przyczyną.
- `shell: bash`, lokalny `SUPABASE_DB_URL` i klucze z `supabase.env` jak w istniejących krokach. Niczego nie zapisuje w checkoutcie.

### Success Criteria:

#### Automated Verification:

- Lokalnie na repo bramka daje exit 0 bez wierszy `WARN`, `FAIL` i `INFO`: `SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run check:migrations` z lokalnymi kluczami z `.env`.
- Lokalnie na kopii bez najnowszej migracji: exit 0 i `WARN` z jej wersją.
- Lokalnie na kopii z oboma plikami sondy: exit niezerowy, a w wyjściu `29991231000000`, `gate_probe` i `without a schema … gate_probe_unqualified`. Kopia z dodatkowym plikiem `create table private.x (id int);` daje `INFO  skipped table private.x` i żadnego FAIL formy. FAIL braku wersji tego pliku jest oczekiwany, bo plik nie trafia do bazy.
- Break-check F1: przywrócenie `ok = false` dla `unknownToRepo` sprawia, że przebieg „baza wyprzedza repo” kończy się exit 1. Potem przywrócenie poprawki.
- Break-check F2: przywrócenie starego wzorca `CREATE_TABLE` sprawia, że przebieg negatywny nie zawiera `without a schema`. Potem przywrócenie poprawki.
- `npm run lint`, `npx astro check` i `npm test` przechodzą.

#### Manual Verification:

- Na PR job `smoke` pokazuje trzy kroki bramki, wszystkie zielone, z wierszami `WARN` i `FAIL … without a schema` w logach.

**Implementation Note**: Po przejściu kryteriów automatycznych zatrzymaj się na potwierdzenie 1.x (manual) przed fazą 2.

---

## Phase 2: Dokumentacja

### Overview

Plan testów i plan wdrożeń opisują nowe zachowanie bramki.

### Changes Required:

#### 1. Plan testów

**File**: `context/foundation/test-plan.md`

**Intent**: §6.5 i §6.6 mówią, co bramka uznaje za błąd, a co za ostrzeżenie, oraz jak to udowodnić.

**Contract**:

- **§6.5:** w punkcie 2 przy dowodzie bramki trzeci przebieg jako wzór dla zachowań, które mają przechodzić z ostrzeżeniem.
- **§6.6:** w notatkach etapu 5 jedno zdanie, że baza wyprzedzająca repo daje `WARN` (commit cofający, okno między `db push` a merge), a `create table` bez schematu kończy się błędem.

#### 2. Plan wdrożeń

**File**: `context/deployment/deploy-plan.md`

**Intent**: Procedura 3.5 nie może sugerować, że commit cofający migrację zatrzyma się na bramce.

**Contract**: w punkcie 3.5 przy kroku `[CI]` zdanie: wersja w bazie nieznana repo daje `WARN` i nie blokuje wdrożenia, dlatego migracje muszą pozostać addytywne i wstecznie zgodne.

### Success Criteria:

#### Automated Verification:

- `npx prettier --check context/foundation/test-plan.md context/deployment/deploy-plan.md` przechodzi.

#### Manual Verification:

- §6.5, §6.6 i 3.5 zgadzają się z wyjściem bramki.

**Implementation Note**: Po fazie zatrzymaj się na potwierdzenie.

---

## Testing Strategy

### Integration Tests:

Trzy przebiegi bramki w jobie `smoke` na prawdziwym CLI Supabase 2.122.0 i lokalnej bazie:

- **pozytywny** na repo: exit 0;
- **negatywny** na kopii z brakującą wersją, tabelą `gate_probe` i tabelą bez schematu: exit niezerowy, nazwane wszystkie trzy;
- **baza wyprzedza repo** na kopii bez najnowszej migracji: exit 0 i `WARN` z wersją.

### Manual Testing Steps:

1. Otworzyć log joba `smoke` na PR i znaleźć trzy kroki bramki.
2. Sprawdzić wiersz `WARN` z wersją usuniętej migracji i wiersz `FAIL … without a schema … gate_probe_unqualified`.

## Migration Notes

Bez migracji i bez zmian na produkcji. Pierwsze wdrożenie po merge uruchomi bramkę na produkcji. Oczekiwany wynik to PASS bez `WARN`, bo repo i baza mają te same 10 wersji.

## References

- Przegląd PR #22 (etap 5): ustalenia F1 i F2, ta rozmowa i `change.md`.
- Plan etapu 5: `context/archive/2026-12-04-testing-quality-gates/plan.md`.
- Skrypt: `scripts/check-migrations.mjs:20`, `:105-122`, `:171-179`.
- Procedura: `context/deployment/deploy-plan.md` punkt 3.5.

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Bramka i dowód w CI

#### Automated

- [x] 1.1 Bramka na repo przechodzi bez WARN, FAIL i INFO — bb76369
- [x] 1.2 Kopia bez najnowszej migracji daje exit 0 i WARN z wersją — bb76369
- [x] 1.3 Kopia z plikami sondy wywraca się i nazywa wersję, gate_probe i tabelę bez schematu; inny schemat daje INFO — bb76369
- [x] 1.4 Break-check F1: ok = false dla unknownToRepo robi przebieg ahead czerwonym — bb76369
- [x] 1.5 Break-check F2: stary wzorzec usuwa without a schema z przebiegu negatywnego — bb76369
- [x] 1.6 Lint, astro check i npm test przechodzą — bb76369

#### Manual

- [x] 1.7 Job smoke na PR pokazuje trzy zielone kroki bramki z WARN i FAIL without a schema — bb76369

### Phase 2: Dokumentacja

#### Automated

- [x] 2.1 Prettier przechodzi na zmienionych dokumentach — dee10d9

#### Manual

- [x] 2.2 §6.5, §6.6 i 3.5 zgadzają się z wyjściem bramki — dee10d9
