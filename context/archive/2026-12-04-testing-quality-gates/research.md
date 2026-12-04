---
date: 2026-12-04T11:46:14+0100
researcher: Claude (Opus 5.5)
git_commit: 14164d5c73167a952e45487f48af3a0c300ff031
branch: main
repository: app_tennis
topic: "Etap 5 planu testów: bramka migracji przed wdrożeniem (#5) i utrwalenie etapów 1–4 w hookach i CI"
tags: [research, ci, deploy, supabase-migrations, smoke, hooks, quality-gates]
status: complete
last_updated: 2026-12-04
last_updated_by: Claude (Opus 5.5)
---

# Research: Bramki jakości — wdrożenie bez migracji i etapy 1–4 w hookach i CI

**Date**: 2026-12-04T11:46:14+0100
**Researcher**: Claude (Opus 5.5)
**Git Commit**: 14164d5c73167a952e45487f48af3a0c300ff031
**Branch**: main (folder zmiany i zmiany w `test-plan.md` §3 niezacommitowane)
**Repository**: app_tennis

## Research Question

Ugruntować etap 5 z `context/foundation/test-plan.md`:

- **#5**: udowodnić, że wdrożenie kodu, który wymaga niewypchniętej migracji, zostaje zatrzymane przed produkcją albo wycofane. Zakwestionować „zielony produkcyjny smoke znaczy, że produkcja działa”. Unikać ręcznej checklisty zamiast automatycznej bramki.
- **Cross-cutting**: udowodnić, że testy z etapów 1–4 uruchamiają się automatycznie tam, gdzie regresja inaczej by się prześlizgnęła (hook agenta po edycji, pre-commit, CI).

## Summary

1. **Produkcyjny smoke nie wykrywa brakującej migracji.** `SMOKE_MODE=production` (11 kroków, `scripts/smoke.mjs:988-1025`) nie loguje się i nie dotyka Data API. Każde żądanie do chronionej trasy kończy się przekierowaniem w middleware, zanim trasa zapyta bazę (`src/middleware.ts:5`, `:32-37`; `src/lib/services/auth.ts:37-43`). Trzy wdrożenia z historii, w których migracji brakowało (S-07, S-08, S-09), wykryło ręczne `migration list --linked` przed merge, nie smoke (`context/deployment/deploy-plan.md:141-143`, `context/foundation/lessons.md:19-24`). Założenie z §2 #5 jest więc potwierdzone: zielony smoke produkcyjny nic nie mówi o schemacie.
2. **Dziś żaden krok CI nie łączy się z produkcyjną bazą.** Job `deploy` (`.github/workflows/ci.yml:103-202`) używa wyłącznie sekretów Cloudflare. Repo ma 4 sekrety: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `SUPABASE_KEY`, `SUPABASE_URL`. Środowisko `production` nie ma własnych sekretów ani reguł ochrony (`gh secret list`, `gh api …/environments/production`: `protection_rules: []`). Bramka z pełną wykrywalnością (porównanie wersji migracji) wymaga nowego sekretu.
3. **Gałąź `main` nie jest chroniona** (`gh api …/branches/main/protection` → 404 „Branch not protected”). Na PR job `ci` i `smoke` uruchamiają się, ale nic nie blokuje merge przy czerwonym CI. Na pushu na `main` `deploy` ma `needs: [ci, smoke]` (`ci.yml:104`), więc czerwone CI nie wdroży.
4. **W pętli agenta nie ma żadnej bramki.** Brak `.claude/settings.json` i brak klucza `hooks` w `.claude/settings.local.json`. Pre-commit uruchamia tylko `lint-staged` (`eslint --fix` na `*.{ts,tsx,astro}`, `prettier --write` na `*.{json,css,md}`; `.husky/pre-commit:1`, `package.json:64-71`). Nie ma pre-push. Testy z etapów 1, 2 i 4 (`npm test`, 13 plików, 436 testów) oraz E2E i smoke uruchamiają się dopiero w CI.
5. **Pomiary dla bramek lokalnych** (Windows, ciepła pamięć podręczna, jeden przebieg):

   | Polecenie                                              | Zakres                | Czas zgłoszony | Czas zegarowy |
   | ------------------------------------------------------ | --------------------- | -------------- | ------------- |
   | `npx vitest run`                                       | 13 plików, 436 testów | 8,46 s         | ok. 12 s      |
   | `npx vitest related src/lib/services/scoring.ts --run` | 7 plików, 271 testów  | —              | 6,7 s         |
   | `npx eslint` na jednym pliku                           | 1 plik                | —              | 14,5 s        |

   `vitest related` dla `src/pages/api/matches/[id]/log.ts` znajduje testy trasy i kolejki przez graf importów. Czasu `astro check` nie mierzyłem.

## Detailed Findings

### Potok CI i wdrożenia

- **Wyzwalacze**: push na `main`, pull_request na `main` i `workflow_dispatch` z wejściem `simulate_check_failure` (`ci.yml:3-13`).
- **Job `ci`** (`ci.yml:19-35`): astro sync, lint, astro check, `npm test` i build. Build dostaje `secrets.SUPABASE_URL` i `secrets.SUPABASE_KEY` (`:34-35`). Nie sprawdziłem, czy wartości tych sekretów to produkcyjne URL i klucz anon.
- **Job `smoke`** (`ci.yml:37-101`) działa na lokalnym stosie:
  - `supabase start` stosuje `supabase/migrations/` tylko do lokalnej bazy (`:52`);
  - potem build, preview, pełny smoke (`:59-70`), konto E2E i `npm run test:e2e` (`:72-89`).
- **Job `deploy`** (`ci.yml:103-202`):
  - `needs: [ci, smoke]` (`:104`); uruchamia się tylko dla push lub dispatch na `main` (`:106`);
  - kolejne kroki: zapis wersji obsługującej 100% ruchu (`:129-142`), `wrangler deploy` (`:152`), czekanie na 100% ruchu i odpowiedź 200, `SMOKE_MODE=production npm run smoke` (`:184`);
  - przy `failure()` po udanym deployu: `wrangler rollback` (`:190-198`) i ponowny smoke (`:200-202`).
- **Ograniczenie rollbacku**: `wrangler rollback` przywraca tylko Workera, nigdy schematu (`deploy-plan.md:106`). Bramka po wdrożeniu (np. tuż przed produkcyjnym smoke) wpięłaby się w istniejący rollback, ale zły kod obsłużyłby ruch przez czas wdrożenia i rollbacku.

### Jak dziś migracje trafiają na produkcję

- `deploy-plan.md:53-55` (3.5): migracja idzie przez gałąź i PR. Po zielonym CI na PR użytkownik uruchamia `npx supabase db push`, Claude sprawdza `npx supabase migration list`, dopiero potem merge.
- `lessons.md:19-24`: trzy razy z rzędu `db push` nie zapisał migracji. Reguła: przed merge sprawdzić kolumnę `remote` w `migration list --linked`.
- Powiązanie z produkcyjnym projektem istnieje tylko lokalnie: `supabase/.temp` jest w `.gitignore`, a `supabase/config.toml` ma `project_id = "10x-astro-starter"`, czyli nazwę lokalnego stosu. Identyfikatora projektu nie ma w repo.
- **Migracje w repo**: 10 plików w formacie `YYYYMMDDHHmmss_*`, najnowszy `20261125160000_allow_match_delete.sql`.
- **PR-y dodające migracje**: #1, #2, #3, #4, #5, #9, #11, #13, #14 i #15. PR #12 (`b2040b0`) zmienił tylko komentarze w dwóch zastosowanych migracjach, więc kontrola oparta na samej ścieżce `supabase/migrations/` dałaby tu fałszywy alarm.

### Co widać w runtime przy brakującej migracji

Sprawdzone lokalnie (`curl` z kluczem anon na lokalnym Supabase, 2026-12-04):

| Zapytanie (anon, `select=…&limit=0`)                              | Odpowiedź                                                             |
| ----------------------------------------------------------------- | --------------------------------------------------------------------- |
| istniejąca tabela i kolumny (`players`, `matches`, `match_notes`) | `42501` (brak uprawnień dla `anon`)                                   |
| istniejąca tabela, nieistniejąca kolumna                          | HTTP 400, `42703` „column … does not exist”                           |
| nieistniejąca tabela                                              | HTTP 404, `PGRST205` „Could not find the table … in the schema cache” |
| `GET /rest/v1/` (OpenAPI)                                         | HTTP 200 (treści nie analizowałem)                                    |

Każda tabela domenowa ma `revoke all … from anon`, więc dla `anon` `42501` oznacza: tabela i kolumny istnieją. Taka sonda **wykrywa** brak tabeli, brak kolumny i brak schematu `public` w Exposed schemas (PGRST002, `lessons.md:6-10`). **Nie wykrywa** braku uprawnień dla `authenticated`, polityk RLS, wyzwalaczy ani ograniczeń. Brakujące uprawnienie dla zalogowanych daje `42501` tylko przy zapisie. Brakująca polityka RLS daje cicho pusty odczyt.

Mapowanie migracji na trasy (z raportu, `grep '.from("'`):

- `player_goals` (`20261122120000`): `players/[id].astro:40`, `api/players/[id]/goals/*`, `matches/[id].astro:88`, `summary.astro:98`.
- `match_notes` i `match_observations` (`20261125120000`): trasy notatek i obserwacji oraz strony meczu i podsumowania.
- Uprawnienia `update (tournament_name)` (`20261125140000`) i `delete` (`20261125160000`): tylko trasy zapisu, więc tylko zalogowany zapis by je wykrył.

### Mechanizmy dostępne dla bramki migracji

Opcje według CLI 2.122.0 (`--help`; nic nie zostało uruchomione przeciw produkcji):

1. **`supabase migration list`**, tylko do odczytu.
   - Wariant A: `--db-url <url>`, bez tokenu.
   - Wariant B: `SUPABASE_ACCESS_TOKEN` + `--project-ref` + `--password`. Bez hasła pomoc mówi, że CLI „may require `database_write`”, bo tworzy tymczasową rolę.
   - Wynik to tabela Local/Remote. Niesprawdzone: czy honoruje `--output-format json` i czy przy rozbieżności kończy się niezerowym kodem.
2. **`supabase db push --dry-run`**, te same poświadczenia.
   - Wypisuje „Would push these migrations” albo „up to date”.
   - Niesprawdzone: czy przy oczekujących migracjach kończy się niezerowym kodem.
3. **Bezpośredni SQL** `select version from supabase_migrations.schema_migrations` przez `psql` i URL poolera, czyli jeden sekret.
   - Wynik łatwo porównać z prefiksami nazw plików.
   - Pooler jest potrzebny, bo bezpośredni host jest tylko IPv6, a runnery GitHub nie łączą się przez IPv6.
4. **Sonda anon przez Data API**, bez nowych sekretów, jeśli `SUPABASE_URL` i `SUPABASE_KEY` w CI są produkcyjne.
   - Wykrywa tylko tabele, kolumny i Exposed schemas; szczegóły w poprzedniej sekcji.
   - Wymaga listy tabel i kolumn do sprawdzenia: ręcznej albo wyprowadzonej z migracji.
5. **Konto smoke na produkcji**: zalogowany odczyt. Wykrywa także polityki SELECT, ale tylko na danych tego konta.
   - Koszty: prawdziwe konto i hasło w sekretach CI, dane na produkcji, limity Auth.
   - Plan testów i CLAUDE.md zakazują zapisów na produkcji; samo założenie konta to zapis w Auth.

Możliwe miejsca bramki w potoku:

- **Przed `wrangler deploy`** w jobie `deploy` albo w nowym jobie wymaganym przez `deploy`. Bramka czerwona oznacza brak wdrożenia, więc żaden ruch nie trafia do złego kodu. To najmocniejsza gwarancja dla #5.
- **Na PR, filtrowana zmianą w `supabase/migrations/`.** Sygnalizuje problem przed merge. Według 3.5 PR jest czerwony, dopóki użytkownik nie zrobi `db push`, więc potrzebne jest ponowne uruchomienie. Gałąź nie jest chroniona, więc nie zatrzymuje merge.
- **Po wdrożeniu, przed produkcyjnym smoke.** Korzysta z istniejącego rollbacku, ale zły kod przez chwilę obsługuje ruch.

### Bramki lokalne i w pętli agenta

| Moment                              | Bramka                                                                                      | Dowód                                                                                                                        |
| ----------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Hook agenta po edycji / koniec tury | brak                                                                                        | brak `.claude/settings.json`; `.claude/settings.local.json` ma tylko `skillOverrides` i `permissions`; brak `.claude/hooks/` |
| pre-commit                          | `eslint --fix` (`*.{ts,tsx,astro}`), `prettier --write` (`*.{json,css,md}`)                 | `.husky/pre-commit:1`, `package.json:64-71`                                                                                  |
| pre-push                            | brak                                                                                        | tylko `.husky/pre-commit`                                                                                                    |
| CI `ci`                             | lint, astro check, `npm test` (13 plików: 9 w `services`, 2 `*-store`, 2 w `routes`), build | `ci.yml:28-32`, `package.json:14`, `vitest.config.ts:13`                                                                     |
| CI `smoke`                          | pełny smoke (2 konta + Data API) i E2E na lokalnym Supabase                                 | `ci.yml:59-89`                                                                                                               |
| CI `deploy`                         | smoke produkcyjny + rollback                                                                | `ci.yml:180-202`                                                                                                             |

Luki:

- Regresja wprowadzona przez agenta w `scoring.ts`, `log.ts` albo `*-store.ts` wychodzi dopiero w CI.
- Pre-commit nie lintuje `*.mjs`, więc `scripts/smoke.mjs` lintuje tylko CI (`eslint.config.js:73-78`).
- Bramka po edycji musi przyjmować ścieżki z Windows (z backslashami) od hooka; tego nie testowałem.

`/10x-configure-hook` (`.claude/skills/10x-configure-hook/SKILL.md`) zamienia bramki z tabeli §5 planu testów na hooki Claude Code:

- rozpoznaje harness i toolchain, mierzy pełny zestaw, mapuje bramki na momenty;
- każdy skrypt sprawdza na celowo zepsutym i na czystym pliku;
- nie pisze konfiguracji git pre-commit ani pre-push, tylko ją rekomenduje.

### Rozbieżności w `test-plan.md` §5

- **Wiersz „migracje na produkcji przed wdrożeniem”** (`test-plan.md:88`) brzmi, jakby bramka istniała w CI, a jej nie ma. To cel tego etapu, więc rozbieżność jest oczekiwana.
- **Bramka lint w pre-commit** (`:82`): pre-commit uruchamia `eslint --fix` na plikach w stagingu, nie `npm run lint`.
- **Testy tras** (`src/test-support/routes/`) nie mają w §5 własnego wiersza, choć działają w `npm test`.
- **§6.5 „Adding a quality gate”** to nadal „TBD” (`:151`).

## Code References

- `.github/workflows/ci.yml:3-13`: wyzwalacze workflow
- `.github/workflows/ci.yml:19-35`: job `ci`
- `.github/workflows/ci.yml:37-101`: job `smoke`, lokalny Supabase, smoke, E2E
- `.github/workflows/ci.yml:103-202`: job `deploy`, wrangler deploy, produkcyjny smoke, rollback
- `scripts/smoke.mjs:988-1025`: kroki trybu produkcyjnego
- `src/middleware.ts:5`, `:32-37`: `PROTECTED_ROUTES`, przekierowanie przed trasą
- `src/lib/services/auth.ts:37-43`: `authDecision`
- `.husky/pre-commit:1`, `package.json:14`, `package.json:64-71`: pre-commit, `npm test`, lint-staged
- `eslint.config.js:73-78`: lint `*.mjs`
- `context/deployment/deploy-plan.md:53-55`, `:106`, `:141-143`: procedura 3.5, ograniczenie rollbacku, dziennik S-07–S-09
- `context/foundation/lessons.md:6-10`, `:19-24`: PGRST002, migracja potwierdzona przed merge
- `context/foundation/test-plan.md:82-89`, `:151`: tabela §5, §6.5 TBD

## Architecture Insights

- Kolejność wdrożenia „migracja, potem kod” wymusza dziś tylko człowiek. Migracje są addytywne i wstecznie zgodne (`deploy-plan.md:53`), więc działająca wersja Workera działa na nowszym schemacie. Bramka może więc bezpiecznie wymagać: każda wersja z `supabase/migrations/` jest już po stronie Remote.
- Porównanie wersji migracji (opcje 1–3) wykrywa każdy rodzaj braku, ale nie dryf ustawień z panelu (Exposed schemas). Sonda anon (opcja 4) wykrywa Exposed schemas, tabele i kolumny, ale nie uprawnienia dla zalogowanych ani polityki. Te dwa mechanizmy się uzupełniają, ale nie zastępują.
- Jeden przebieg `npm test` trwa ok. 12 s i obejmuje etapy 1, 2 i 4. Mieści się więc w bramce na koniec tury agenta, a `vitest related` w bramce po edycji. Type-aware ESLint po każdej edycji jest drogi (14,5 s na plik).

## Historical Context (from prior changes)

- `context/archive/2026-12-02-testing-server-boundary/`: etap 4 dodał do smoke blok Data API (tylko tryb pełny) i ustawił smoke tak, by pełny tryb odmawiał adresu innego niż lokalny. Tryb produkcyjny celowo nie czyta `.env` i nie zapisuje.
- `lessons.md` „Migracja potwierdzona przed merge”: incydenty S-07, S-08 i S-09 (2026-11-25). Ta reguła jest ręczną checklistą, którą etap 5 ma zastąpić automatem.
- `lessons.md` „Ustawienia projektu Supabase poza repo”: incydent PGRST002, którego CI nie wykryło, bo lokalny stos ma `public` domyślnie.

## Related Research

- `context/archive/2026-12-02-testing-server-boundary/research.md`: macierz RLS i formy odmowy w Data API.

## Open Questions

Decyzje dla `/10x-plan`:

1. **Mechanizm bramki migracji i jej sekret.** Do wyboru jeden z trzech wariantów:
   - `SUPABASE_DB_URL` (pooler) i SQL na `schema_migrations`;
   - token, identyfikator projektu i hasło dla CLI;
   - sonda anon bez nowych sekretów, ze słabszą wykrywalnością.

   Dodanie sekretu i ewentualnie roli tylko do odczytu robi użytkownik w panelu Supabase i GitHub. Agent nie dodaje sekretów.

2. **Miejsce bramki.** Przed `wrangler deploy` (zalecane dla #5), na PR, czy w obu.
3. **Ochrona gałęzi `main`.** Bez niej czerwone CI na PR nie blokuje merge; blokuje dopiero `deploy` po pushu. Czy włączyć wymagane statusy `ci` i `smoke`?
4. **Zakres hooków agenta.** Bramki na edycję (`vitest related`) i na koniec tury (`npm test`, `astro check`, lint) przez `/10x-configure-hook` czy ręcznie. Czy dodać pre-push (`npm test`)?

Niesprawdzone, bo wymagałoby połączenia z produkcją:

- kody wyjścia i format JSON w `migration list` i `db push --dry-run`;
- wartości sekretów `SUPABASE_URL` i `SUPABASE_KEY` w CI, czyli czy wskazują produkcję;
- czy Supabase udostępnia rolę tylko do odczytu z dostępem do `supabase_migrations`.
