# Bramki jakości — wdrożenie bez migracji zatrzymane, etapy 1–4 w hookach i CI — plan implementacji

## Overview

Etap 5 planu testów (`context/foundation/test-plan.md` §3) ma dwa cele.

- **Ryzyko #5**: wdrożenie kodu, którego migracja nie trafiła na produkcyjną bazę, ma zostać zatrzymane, zanim nowa wersja obsłuży ruch. Dziś pilnuje tego tylko ręczna checklista (`deploy-plan.md` 3.5, `lessons.md` „Migracja potwierdzona przed merge”), a produkcyjny smoke przechodzi mimo brakującej migracji.
- **Ryzyko przekrojowe**: testy z etapów 1–4 mają działać automatycznie w pętli agenta, a nie dopiero w CI. Do tego czerwone CI ma blokować merge.

## Current State Analysis

Źródło: `context/changes/testing-quality-gates/research.md`.

- **Produkcyjny smoke nie dotyka bazy.** Tryb `SMOKE_MODE=production` (`scripts/smoke.mjs:988-1025`) nie loguje się i nie wywołuje Data API. Middleware przekierowuje niezalogowanych, zanim trasa zapyta bazę (`src/middleware.ts:5`, `:32-37`). Trzy wdrożenia z brakującą migracją (S-07–S-09) wykryło dopiero ręczne `migration list --linked` (`deploy-plan.md:141-143`).
- **Żaden krok CI nie łączy się z produkcyjną bazą.**
  - Job `deploy` (`.github/workflows/ci.yml:103-202`) ma tylko sekrety Cloudflare.
  - Repo ma 4 sekrety: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `SUPABASE_KEY`, `SUPABASE_URL`. Czy dwa ostatnie wskazują produkcję, jest niezweryfikowane.
  - Środowisko `production` nie ma własnych sekretów ani reguł.
- **`main` nie jest chroniona** (`gh api …/branches/main/protection` → 404). Na pushu blokuje tylko `deploy` z `needs: [ci, smoke]` (`ci.yml:104`).
- **Hooki**:
  - w pętli agenta nie ma żadnego (brak `.claude/settings.json`, brak klucza `hooks` w `.claude/settings.local.json`);
  - pre-commit uruchamia tylko `lint-staged` (`.husky/pre-commit:1`, `package.json:64-71`);
  - pre-push nie istnieje;
  - `npm test` trwa ok. 12 s, `vitest related` dla jednego pliku ok. 7 s, ESLint dla jednego pliku 14,5 s.
- **Tabela §5 planu testów** (`test-plan.md:82-89`) opisuje bramkę migracji w CI, której nie ma. Sekcja §6.5 to „TBD”.

## Desired End State

- **Job `deploy`** przed `wrangler deploy` uruchamia `scripts/check-migrations.mjs` przeciw produkcji. Wdrożenie nie startuje, gdy na produkcji brakuje którejkolwiek wersji z `supabase/migrations/` albo gdy Data API nie widzi którejś tabeli z migracji. Skrypt odczytuje bazę przez rolę tylko do odczytu.
- **Job `smoke`** na każdym PR i pushu uruchamia ten sam skrypt na lokalnym Supabase dwa razy. Na prawdziwych migracjach skrypt musi przejść. Z dodaną sztuczną migracją i sztuczną tabelą musi się wywrócić i wskazać tę wersję oraz tabelę.
- **`main`** wymaga zielonych `ci` i `smoke` przed merge PR. Administrator może pushować bezpośrednio.
- **Agent dostaje wynik `vitest related` po edycji.** Na koniec tury dostaje wynik `npm test`, `astro check` i lintu. Hooki są sprawdzone na celowo zepsutym pliku.
- **Dokumentacja** opisuje bramki, które faktycznie działają: plan testów §5, §6.5 i §6.6, `deploy-plan.md` 3.5 i `CLAUDE.md`.

### Key Discoveries:

- **`supabase migration list --db-url <url>` (CLI 2.122.0)** wypisuje na stdout JSON, gdy stdout nie jest terminalem. Format: `{"migrations":[{"local","remote","time"}]}`. Brakująca na serwerze wersja ma `remote: ""`. Sprawdzone lokalnie 2026-12-04 na sztucznym pliku w kopii `--workdir`. Flaga `-o json` nic nie zmienia.
- **`db push --dry-run` nie nadaje się na bramkę**: kończy się kodem 0 także przy oczekujących migracjach.
- **`migration list` działa z rolą tylko do odczytu.** Rola potrzebuje `usage` na schemacie `supabase_migrations` i `select` na `schema_migrations`. Próba zapisu tą rolą dostaje `permission denied`. Sprawdzone lokalnie, rola testowa usunięta.
- **Sonda anon `GET /rest/v1/<tabela>?select=*&limit=0`** daje `42501` dla istniejącej tabeli (każda ma `revoke all … from anon`). Brak tabeli daje `PGRST205` (404), brak schematu w Exposed schemas daje `PGRST002` (`lessons.md:6-10`).
- **Tabele do sondy** można wyciągnąć z migracji wzorcem `create table public.<nazwa>`. Dziś to 5 tabel: `players`, `matches`, `player_goals`, `match_observations`, `match_notes`.
- **Lokalnie nie ma `psql`**, a CLI `supabase` jest już w devDependencies (`package.json:58`). Bramka nie potrzebuje więc nowej zależności.
- **`/10x-configure-hook`** (`.claude/skills/10x-configure-hook/SKILL.md`):
  - czyta tabelę bramek z §5 planu testów;
  - rozpoznaje harness (tu Claude Code);
  - pisze konfigurację hooków i każdy skrypt sprawdza na zepsutym i na czystym pliku;
  - nie pisze konfiguracji git hooków.

## What We're NOT Doing

- **Bramka nie wdraża migracji.** `db push` zostaje ręczny i przed merge (`deploy-plan.md` 3.5).
- **Bramka porównuje wersje, nie treść schematu.** Nie wykryje migracji zastosowanej w innej postaci ani zmian w już zastosowanych plikach.
- **Brak sprawdzania uprawnień dla `authenticated`, polityk RLS i ustawień Auth z panelu.** Wersje migracji pokrywają je pośrednio, ale dryfu ustawień poza migracjami nikt nie wykryje.
- **Brak konta smoke na produkcji** i żadnych zapisów na produkcji. Bramka tylko czyta.
- **Brak bramki na PR przeciw produkcji.** Sekret bazy żyje tylko w środowisku `production`, a PR jest czerwony do czasu `db push`.
- **Brak pre-push i zmian w pre-commit.**
- **Brak zmiany luki z etapu 4**: właściciel może zapisać przez Data API dziennik z niemożliwymi zdarzeniami.
- **Agent nie zakłada roli w bazie produkcyjnej ani nie wpisuje sekretów.** Robisz to Ty, poza czatem.

## Implementation Approach

Najpierw skrypt bramki z dowodem w CI na lokalnym stosie, bo da się go w pełni sprawdzić bez produkcji. Potem wpięcie przed `wrangler deploy`, które wymaga Twoich kroków w panelach (rola i sekret) przed merge. Ochrona `main` i hooki agenta są od tego niezależne. Dokumentacja na końcu opisuje stan faktycznie wdrożony.

## Critical Implementation Details

- **Uruchamianie CLI bez powłoki.** Na Windows `npx` to `npx.cmd`, więc skrypt uruchamia binarkę z pakietu `supabase` (ścieżka z `node_modules/supabase`, rozwiązana przez Node) przez `spawnSync`, bez powłoki. Adres bazy zawiera hasło. Nie może trafić do argumentów logowanych przez CI ani do wypisywanego błędu: każdy przekazany dalej stderr CLI musi mieć zamazany adres.
- **Kolejność kroków w `deploy`.** Bramka musi zakończyć się przed krokiem `previous`. Przy czerwonej bramce krok `deploy` się nie wykona, a warunek rollbacku (`steps.deploy.outcome == 'success'`, `ci.yml:191`) go nie uruchomi.
- **Kolejność wdrożenia fazy 2.** Rola i sekret `SUPABASE_DB_URL` muszą istnieć przed merge fazy 2 na `main`. Bez sekretu bramka celowo zatrzyma wdrożenie (fail closed).

## Phase 1: Skrypt bramki migracji z dowodem w CI

### Overview

Bezzależnościowy skrypt porównuje migracje z repo z bazą i sonduje Data API. Job `smoke` udowadnia, że skrypt przechodzi na zgodnym stanie i wywraca się na brakującej migracji i tabeli.

### Changes Required:

#### 1. Skrypt bramki

**File**: `scripts/check-migrations.mjs` (nowy)

**Intent**: Jednym poleceniem sprawdzić, że każda wersja z `supabase/migrations/` jest w bazie wskazanej przez `SUPABASE_DB_URL` i że Data API widzi każdą tabelę tworzoną w migracjach. Każdy nieoczekiwany stan kończy się błędem (fail closed).

**Contract**:

- **Wejście**: zmienne `SUPABASE_DB_URL`, `SUPABASE_URL` i `SUPABASE_KEY` (anon), wszystkie wymagane. Opcjonalnie `--workdir <dir>`, domyślnie katalog repo, przekazywany do CLI i używany do odczytu migracji.
- **Brakująca zmienna**: wyjście 1 z nazwą zmiennej. Wartości nigdy nie są wypisywane.
- **Sprawdzenie 1**:
  - uruchamia `supabase migration list --db-url … [--workdir …]` i parsuje JSON ze stdout;
  - nie-JSON, brak tablicy `migrations` albo niezerowy kod wyjścia CLI kończą się błędem;
  - wersja z `local` i pustym `remote` to brakująca migracja, wersja z `remote` i pustym `local` to wersja na serwerze nieznana repo; obie są błędem z listą wersji;
  - komunikat dla brakującej migracji wskazuje `npx supabase db push` i ponowienie joba.
- **Sprawdzenie 2**:
  - tabele z `create table [if not exists] public.<nazwa>` w plikach migracji;
  - dla każdej `GET {SUPABASE_URL}/rest/v1/<tabela>?select=*&limit=0` z nagłówkiem `apikey`;
  - oczekiwana odpowiedź to kod `42501`; każda inna kończy się błędem z nazwą tabeli, statusem i kodem PostgREST.
- **Wyjście**: wiersze `PASS`/`FAIL` w stylu `scripts/smoke.mjs` i podsumowanie. Kod 0 tylko wtedy, gdy oba sprawdzenia przejdą.
- Skrypt niczego nie zapisuje.

#### 2. Polecenie npm

**File**: `package.json`

**Intent**: Uruchamiać bramkę lokalnie i w CI tym samym poleceniem.

**Contract**: skrypt `check:migrations` uruchamia `node scripts/check-migrations.mjs`.

#### 3. Dowód w jobie `smoke`

**File**: `.github/workflows/ci.yml` (job `smoke`, po smoke i przed E2E albo po E2E)

**Intent**: Na każdym PR i pushu udowodnić na lokalnym Supabase, że bramka przechodzi na zgodnym stanie i wywraca się, gdy migracji i tabeli brakuje. Ta para jest testem regresji bramki.

**Contract**:

- **Przebieg pozytywny**: `SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres` i lokalne `SUPABASE_URL`/`SUPABASE_KEY` (te same, które job zapisuje do `.env`). Oczekiwane wyjście 0.
- **Przebieg negatywny**:
  - kopia `supabase/` w katalogu tymczasowym z dodanym plikiem `29991231000000_gate_probe.sql` zawierającym `create table public.gate_probe (id int);`;
  - bramka uruchomiona z `--workdir` na tej kopii; plik nie jest stosowany do bazy;
  - krok przechodzi tylko wtedy, gdy bramka zakończy się niezerowym kodem, a wyjście zawiera `29991231000000` i `gate_probe`.

#### 4. Lint skryptu

**File**: `eslint.config.js`

**Intent**: Objąć nowy skrypt tą samą konfiguracją co `scripts/smoke.mjs` (`eslint.config.js:73-78`), jeśli wzorzec tego jeszcze nie robi.

**Contract**: brak zmian, jeśli glob już obejmuje `scripts/*.mjs`.

### Success Criteria:

#### Automated Verification:

- Bramka przechodzi na lokalnym stosie: `SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run check:migrations`, z lokalnymi `SUPABASE_URL`/`SUPABASE_KEY` z `.env`.
- Bramka wywraca się na kopii z `29991231000000_gate_probe.sql` (niezerowy kod, w wyjściu wersja i `gate_probe`).
- Kontrola celowego zepsucia: gdy porównanie wersji ignoruje puste `remote`, przebieg negatywny przestaje wskazywać wersję. Zepsucie zostaje cofnięte.
- `npm run lint`, `npx astro check` i `npm test` przechodzą.

#### Manual Verification:

- Job `smoke` na PR pokazuje oba przebiegi bramki. Negatywny wypisuje brakującą wersję i tabelę, a cały krok jest zielony.

**Implementation Note**: Po fazie zatrzymaj się na potwierdzenie ręcznej weryfikacji. Pole wyboru jest w `## Progress`.

---

## Phase 2: Bramka przed `wrangler deploy`

### Overview

Job `deploy` uruchamia bramkę przeciw produkcji przed wdrożeniem. Wcześniej zakładasz w panelach rolę tylko do odczytu i sekret.

### Changes Required:

#### 1. Krok bramki w `deploy`

**File**: `.github/workflows/ci.yml` (job `deploy`)

**Intent**: Wywrócić wdrożenie, zanim nowa wersja Workera obsłuży ruch, gdy produkcja nie ma którejś migracji z repo albo Data API nie widzi tabeli.

**Contract**:

- Nowy krok po `npm ci`, przed krokiem `previous` i przed `wrangler deploy`: `npm run check:migrations`.
- `env` tylko tego kroku:
  - `SUPABASE_DB_URL: ${{ secrets.SUPABASE_DB_URL }}`;
  - `SUPABASE_URL` i `SUPABASE_KEY` z sekretów (produkcyjny URL i klucz anon).
- Pozostałe kroki dalej nie dostają `SUPABASE_*`.
- Komentarz przy kroku tłumaczy, dlaczego bramka jest przed wdrożeniem i co zrobić, gdy jest czerwona.

#### 2. Twoje kroki przed merge

**File**: brak (panel Supabase i GitHub)

**Intent**: Dać bramce dostęp tylko do odczytu historii migracji.

**Contract**:

1. W SQL Editor produkcyjnego projektu: rola `migrations_reader` z logowaniem i Twoim silnym hasłem, `grant usage on schema supabase_migrations` oraz `grant select on supabase_migrations.schema_migrations`. Polecenie SQL podam w czasie implementacji. Hasła nie wklejasz do czatu.
2. Adres przez pooler w trybie Session (port 5432) z użytkownikiem `migrations_reader.<project-ref>` jako sekret środowiska `production`: `! gh secret set SUPABASE_DB_URL --env production`. Wartość wpisujesz sam.
3. Potwierdzenie, że `SUPABASE_URL` i `SUPABASE_KEY` w repo to produkcyjny URL i klucz anon. Jeśli nie, ustawiasz sekrety środowiska `production` o tych nazwach; mają pierwszeństwo przed sekretami repo.

### Success Criteria:

#### Automated Verification:

- `npm run lint` przechodzi.
- `ci.yml` jest poprawnym YAML: `node -e` z parserem albo `npx --yes yaml-lint`. Jeśli żadne nie jest dostępne bez nowej zależności, wystarcza zielony przebieg workflow na PR.
- Na PR job `deploy` się nie uruchamia, a `ci` i `smoke` są zielone.

#### Manual Verification:

- Rola `migrations_reader` istnieje na produkcji i nie może pisać.
- Sekret `SUPABASE_DB_URL` jest w środowisku `production` (`gh secret list --env production` pokazuje nazwę).
- Po merge na `main` log joba `deploy` pokazuje bramkę z PASS dla 10 migracji i 5 tabel, potem `wrangler deploy` i zielony produkcyjny smoke.

**Implementation Note**: Merge dopiero po Twoich krokach z punktu 2. Po fazie zatrzymaj się na potwierdzenie.

---

## Phase 3: Ochrona gałęzi `main`

### Overview

Wymagane statusy `ci` i `smoke` przed merge PR na `main`. Administrator zachowuje bezpośredni push.

### Changes Required:

#### 1. Reguła ochrony

**File**: brak (ustawienia GitHub przez `gh api`, wykonane dopiero po Twojej zgodzie w trakcie implementacji)

**Intent**: Sprawić, żeby czerwone CI na PR blokowało merge.

**Contract**: `PUT repos/<owner>/app_tennis/branches/main/protection` z:

- `required_status_checks: { strict: false, contexts: ["ci", "smoke"] }`;
- `enforce_admins: false`;
- `required_pull_request_reviews: null`;
- `restrictions: null`.

### Success Criteria:

#### Automated Verification:

- `gh api repos/<owner>/app_tennis/branches/main/protection --jq '.required_status_checks.contexts'` zwraca `["ci","smoke"]`.
- Ten sam odczyt `.enforce_admins.enabled` zwraca `false`.

#### Manual Verification:

- Na PR tej zmiany GitHub pokazuje `ci` i `smoke` jako wymagane.

**Implementation Note**: Zmiana ustawień GitHub to działanie zewnętrzne, więc przed wywołaniem `gh api` pytam o zgodę. Po fazie zatrzymaj się na potwierdzenie.

---

## Phase 4: Hooki agenta przez `/10x-configure-hook`

### Overview

Skill zamienia bramki z §5 planu testów na hooki Claude Code. Każdy skrypt sprawdza na celowo zepsutym pliku.

### Changes Required:

#### 1. Tabela bramek jako wejście skilla

**File**: `context/foundation/test-plan.md` (§5)

**Intent**: Wiersz „post-edit hook” i wiersz końca tury muszą nazywać polecenia, które skill ma podpiąć.

**Contract**:

- po edycji: `vitest related <plik> --run` dla plików `src/**/*.{ts,tsx}`;
- koniec tury: `npm test`, `npx astro check` i `npm run lint`;
- dla wierszy hooków status „required (local, agent loop)”.

#### 2. Hooki

**File**: `.claude/settings.json` (nowy, współdzielony) i skrypty hooków w katalogu wybranym przez skill (np. `.claude/hooks/`)

**Intent**: Regresja wprowadzona przez agenta w `src/lib/services/`, `src/components/hooks/` albo w trasach ma wrócić do agenta w tej samej turze.

**Contract**:

- konfiguracja i skrypty według skilla;
- `.claude/settings.local.json` bez zmian;
- ścieżki z Windows z backslashami obsłużone, bo skill sprawdza skrypt na tej maszynie.

### Success Criteria:

#### Automated Verification:

- Każdy skrypt hooka:
  - na celowo zepsutym pliku (np. odwrócona reguła w `src/lib/services/scoring.ts`) zwraca sygnał blokujący z nazwą nieprzechodzącego testu;
  - na czystym drzewie przechodzi;
  - zepsucie zostaje cofnięte.
- `npm test`, `npm run lint` i `npx astro check` przechodzą.

#### Manual Verification:

- W świeżej sesji agent po edycji z błędem w `scoring.ts` dostaje wynik `vitest related` i poprawia błąd w tej samej turze.

**Implementation Note**: Faza uruchamia `/10x-configure-hook` w tym kontekście. Po fazie zatrzymaj się na potwierdzenie.

---

## Phase 5: Dokumentacja bramek

### Overview

Plan testów, plan wdrożeń i `CLAUDE.md` opisują bramki, które faktycznie działają.

### Changes Required:

#### 1. Plan testów

**File**: `context/foundation/test-plan.md`

**Intent**: §5 opisuje stan faktyczny, §6.5 zastępuje „TBD” przepisem, §6.6 dostaje notatki etapu 5.

**Contract**:

- **§5**:
  - wiersz migracji: „CI, job `deploy`, przed `wrangler deploy` (`npm run check:migrations`)”, wymagany;
  - wiersz z testami tras (`src/test-support/routes/`) w `npm test`;
  - wiersz ochrony `main` (wymagane `ci` i `smoke`);
  - wiersz pre-commit doprecyzowany: lint-staged na plikach w stagingu.
- **§6.5 „Adding a quality gate”**:
  - gdzie dopisać bramkę: hook (`/10x-configure-hook`), job CI albo krok przed wdrożeniem;
  - jak udowodnić, że łapie błąd: para pozytywny/negatywny przebieg jak w jobie `smoke`;
  - że sekrety ustawia człowiek.
- **§6.6**: notatki etapu 5, w tym:
  - sonda anon nie wykrywa uprawnień ani RLS;
  - JSON CLI wymaga stdout poza terminalem.
- **§8**: data przeglądu strategii.

#### 2. Plan wdrożeń

**File**: `context/deployment/deploy-plan.md`

**Intent**: Procedura 3.5 opisuje ręczne `db push` i automatyczną bramkę. Plan mówi też, gdzie są rola, sekret i ochrona gałęzi.

**Contract**:

- **3.5**: `db push` przed merge zostaje. Ręczne `migration list` zastępuje bramka w `deploy`, a czerwona bramka oznacza: `db push`, potem ponowienie joba.
- **Rola i sekret**: nowy punkt o roli `migrations_reader` i sekrecie `SUPABASE_DB_URL` w środowisku `production`.
- **Ochrona `main`**: opisana.
- **Dziennik wdrożeń**: wpis dla pierwszego wdrożenia z bramką.

#### 3. CLAUDE.md

**File**: `CLAUDE.md`

**Intent**: Agent wie, że wdrożenie sprawdza migracje, jak uruchomić bramkę lokalnie i że hooki uruchamiają testy.

**Contract**:

- linia `npm run check:migrations` w „Polecenia”;
- w „Środowisko” zdanie o bramce przed `wrangler deploy`, sekrecie w środowisku `production` i ochronie `main`;
- zdanie o hookach w `.claude/settings.json`.

### Success Criteria:

#### Automated Verification:

- `npx prettier --check context/foundation/test-plan.md context/deployment/deploy-plan.md CLAUDE.md` przechodzi.
- `grep -n "TBD" context/foundation/test-plan.md` nie zwraca już wiersza §6.5.

#### Manual Verification:

- Treść §5 zgadza się z `ci.yml` i `.claude/settings.json`, a 3.5 w `deploy-plan.md` z faktyczną procedurą.

**Implementation Note**: Po fazie zatrzymaj się na potwierdzenie.

---

## Testing Strategy

### Unit Tests:

- Brak nowych testów Vitest. Logika bramki to porównanie dwóch zbiorów i odczyt kodów odpowiedzi. Najtańszy prawdziwy sygnał daje uruchomienie na lokalnej bazie i lokalnym PostgREST, a nie mock JSON-a CLI, który powieliłby implementację.

### Integration Tests:

- **Job `smoke`, przebieg pozytywny**: wszystkie migracje na lokalnej bazie, 5 tabel widocznych, wyjście 0.
- **Job `smoke`, przebieg negatywny**:
  - plik `29991231000000_gate_probe.sql` jest tylko w kopii `--workdir`, więc w bazie brakuje wersji i tabeli `gate_probe`;
  - bramka musi się wywrócić i nazwać obie.
  - Wyrocznia pochodzi z danych testu (nazwa sztucznego pliku i tabeli), nie z kodu bramki.
- **Hooki**: dowód skilla na zepsutym i na czystym pliku.

### Manual Testing Steps:

1. Po Twoich krokach w panelach i merge sprawdź w logu `deploy`, że bramka wypisała 10 migracji i 5 tabel z PASS, a dopiero potem ruszył `wrangler deploy`.
2. Na PR tej zmiany sprawdź, że `ci` i `smoke` są oznaczone jako wymagane.
3. W świeżej sesji wprowadź błąd w `scoring.ts` i sprawdź, że hook zgłosił nieprzechodzący test.

## Performance Considerations

- **Bramka w `deploy`**: kilka sekund (jedno połączenie przez pooler i 5 żądań HTTP).
- **Hook po edycji**: ok. 7 s dla `vitest related`.
- **Koniec tury**: ok. 12 s `npm test` plus `astro check` i lint. Czasu `astro check` nie mierzono; skill zmierzy go w fazie 4.

## Migration Notes

Brak migracji w repo. Rolę `migrations_reader` zakładasz ręcznie w SQL Editor, bo hasło nie może trafić do repo. Dlatego rola nie istnieje w lokalnym Supabase. Lokalnie i w jobie `smoke` bramka łączy się jako `postgres`.

## References

- Research: `context/changes/testing-quality-gates/research.md`
- Plan testów: `context/foundation/test-plan.md` §2 #5, §3 etap 5, §5
- Procedura migracji: `context/deployment/deploy-plan.md:53-55`
- Reguła: `context/foundation/lessons.md` „Migracja potwierdzona przed merge”
- Wzorzec skryptu bez zależności: `scripts/smoke.mjs`
- Job `deploy` i rollback: `.github/workflows/ci.yml:103-202`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Skrypt bramki migracji z dowodem w CI

#### Automated

- [x] 1.1 Bramka przechodzi na lokalnym stosie — da64129
- [x] 1.2 Bramka wywraca się na kopii z 29991231000000_gate_probe.sql — da64129
- [x] 1.3 Kontrola celowego zepsucia porównania wersji — da64129
- [x] 1.4 Lint, astro check i npm test przechodzą — da64129

#### Manual

- [x] 1.5 Job smoke na PR pokazuje oba przebiegi bramki — bb9f904

### Phase 2: Bramka przed wrangler deploy

#### Automated

- [x] 2.1 npm run lint przechodzi — 8a0d803
- [x] 2.2 ci.yml jest poprawnym YAML — 8a0d803
- [x] 2.3 Na PR job deploy się nie uruchamia, ci i smoke są zielone — 8a0d803

#### Manual

- [x] 2.4 Rola migrations_reader istnieje na produkcji i nie może pisać — 7cf6d41
- [x] 2.5 Sekret SUPABASE_DB_URL jest w środowisku production — 7cf6d41
- [x] 2.6 Po merge log deploy pokazuje bramkę z PASS, potem wdrożenie i zielony smoke — a8eb659

### Phase 3: Ochrona gałęzi main

#### Automated

- [x] 3.1 Reguła ochrony wymaga ci i smoke — 7cf6d41
- [x] 3.2 enforce_admins wyłączone — 7cf6d41

#### Manual

- [x] 3.3 PR pokazuje ci i smoke jako wymagane — 7cf6d41

### Phase 4: Hooki agenta przez /10x-configure-hook

#### Automated

- [x] 4.1 Skrypty hooków blokują na zepsutym pliku i przechodzą na czystym — 2254beb
- [x] 4.2 npm test, lint i astro check przechodzą — 2254beb

#### Manual

- [x] 4.3 Agent w świeżej sesji dostaje wynik hooka po błędzie w scoring.ts — 4206edc

### Phase 5: Dokumentacja bramek

#### Automated

- [x] 5.1 Prettier przechodzi na zmienionych dokumentach — 042ec5c
- [x] 5.2 §6.5 nie zawiera już TBD — 042ec5c

#### Manual

- [x] 5.3 §5 i 3.5 zgadzają się ze stanem faktycznym — 042ec5c
