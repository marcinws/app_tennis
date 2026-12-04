---
project: tennis-match-companion
created: 2026-11-10
platform: Cloudflare Workers (plan Free)
status: draft
sources:
  - context/foundation/infrastructure.md
  - context/foundation/tech-stack.md
  - context/foundation/prd.md
---

# Plan pierwszego wdrożenia

Legenda: **[Claude]** — Claude Code wykonuje sam (odczyt, build, testy, przygotowanie zmian). **[Ty]** — wymaga Twojego udziału: logowania w przeglądarce, panelu, sekretu albo zgody na operację produkcyjną (zgodnie z sekcją Approval w `infrastructure.md`).

## 0. Stan wyjściowy (2026-11-10)

| Element        | Stan                                                                                              | Wpływ na wdrożenie                                 |
| -------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Platforma      | Cloudflare Workers, Worker ze statycznymi zasobami (`wrangler.jsonc`, `@astrojs/cloudflare` 14.4) | Bez zmian w kodzie                                 |
| Nazwa Workera  | `tennis-match-companion` (od 2026-11-10)                                                          | Zrobione (krok 2.1)                                |
| Supabase       | Projekt w chmurze, `eu-west-1` (Irlandia); URL i klucz w GitHub secrets                           | Te same wartości trafią do sekretów Workera        |
| Migracje       | Brak `supabase/migrations/`; używane tylko `auth.users`                                           | Pierwsze wdrożenie bez migracji                    |
| CI             | `ci.yml`: job `ci` (lint, `astro check`, build) i `smoke` (lokalny Supabase); zielone             | Brak kroku wdrożenia (etap 6)                      |
| Node.js        | `.nvmrc` 26.13.0, CI `node-version: 26`, lokalnie v26.13.0                                        | Zgodne                                             |
| Cloudflare CLI | `wrangler` 4.156.0 w devDependencies, **niezalogowany**                                           | Logowanie w kroku 1.1                              |
| Sekrety        | `SUPABASE_URL`, `SUPABASE_KEY` jako `optional: true`                                              | Brak = cicho wyłączone logowanie; weryfikuje smoke |

## 1. Konto i platforma Cloudflare

- 1.1 **[Ty]** Zaloguj wrangler (otwiera przeglądarkę): `! npx wrangler login`. Jeśli nie masz konta Cloudflare — załóż je (plan Free, karta niepotrzebna).
- 1.2 **[Claude]** `npx wrangler whoami` — potwierdzenie konta i Account ID.
- 1.3 **[Ty]** Przy pierwszym wdrożeniu Cloudflare może poprosić o wybór subdomeny `*.workers.dev` — wybierz ją w panelu (Workers & Pages → Overview), jeśli wrangler o to zapyta.

## 2. Przygotowanie konfiguracji (osobny commit, przed wdrożeniem)

Wykonane 2026-11-10: nazwa Workera zmieniona, `session: false` w `astro.config.mjs` (adapter nie tworzy już KV `SESSION`; bindingi w `wrangler deploy --dry-run`: tylko `IMAGES` i `ASSETS`, gzip 463 KiB), `tech-stack.md` poprawiony; lint, `astro check` i build przechodzą. Zostaje push i zielone CI.

- 2.1 **[Claude]** `wrangler.jsonc`: `"name": "tennis-match-companion"` (późniejsza zmiana = nowy Worker i nowy adres).
- 2.2 **[Claude]** Sprawdzić w dokumentacji `@astrojs/cloudflare` 14, czy wdrożenie tworzy KV `SESSION`; jeśli tak, a sesje Astro nie są używane — wyłączyć je w `astro.config.mjs` (sesję trzyma Supabase w ciasteczkach). Jeśli opcji nie ma, zaakceptować pusty KV.
- 2.3 **[Claude]** Poprawić `tech-stack.md`: `deployment_target: cloudflare-workers` i zdanie o „Cloudflare Pages”.
- 2.4 **[Claude]** `npm run lint`, `npx astro check`, `npm run build` lokalnie; push i zielone CI przed krokiem 4.

Poza zakresem pierwszego wdrożenia (ryzyko z rejestru, osobna zmiana): zmiana `optional: true` na wymagane sekrety.

## 3. Supabase (istniejący projekt, Irlandia `eu-west-1`)

- 3.1 **[Ty]** Region sprawdzony 2026-11-12: `eu-west-1` (Irlandia), nie zalecany `eu-central-1`. Decyzja: zostajemy. Polska–Irlandia to ok. 20–40 ms więcej na stronę SSR niż Frankfurt (szacunek), a ryzyko z `infrastructure.md` dotyczyło regionu w USA. Wymaganie 200 ms od dotknięcia spełnia zapis na urządzeniu (FR-011). Weryfikacja w 5.5; jeśli strony będą wolne, nowy projekt we Frankfurcie, póki nie ma prawdziwych danych.
- 3.2 **[Ty]** Authentication → Sign In / Providers → Email: **Confirm email = off** (MVP, wymagane przez smoke).
- 3.3 **[Ty]** ✅ Authentication → URL Configuration: po kroku 4 ustaw **Site URL** na `https://tennis-match-companion.<subdomena>.workers.dev` i dodaj go do Redirect URLs.
- 3.4 **[Ty]** Przekaż mi wartości tylko przez terminal przy `wrangler secret put` (krok 4.2) — nie wklejaj klucza do czatu. `SUPABASE_KEY` to klucz `anon`/publishable, nie `service_role`.
- 3.4a **[Ty]** ✅ (2026-11-17) Project Settings → Data API: Data API włączone, w **Exposed schemas** jest `public`. Bez tego PostgREST nie udostępnia żadnego schematu (w logach PostgREST `3F000 schema "pg_pgrst_no_exposed_schemas" does not exist`), a każde zapytanie do tabel kończy się `PGRST002`. Lokalny Supabase w CI ma `public` domyślnie, więc smoke tego nie wykryje. Dostęp do wierszy nadal ogranicza RLS.
- 3.5 Migracje (`supabase/migrations/`) trafiają na produkcję ręcznie, przed kodem, który ich wymaga. CI ich nie wdraża: job `smoke` stosuje je tylko do lokalnego Supabase. Migracje są addytywne i wstecznie zgodne, żeby działająca wersja Workera nadal działała na nowym schemacie (patrz Rollback).
  - Jednorazowo **[Ty]**: `! npx supabase login` (otwiera przeglądarkę) i `! npx supabase link --project-ref <ref>` (`<ref>` z adresu projektu w panelu Supabase).
  - Przy każdej migracji: zmiana z migracją idzie przez gałąź i PR. Po zielonym CI na PR, a przed merge na `main`, **[Ty]** `! npx supabase db push`. Ręczne `migration list --linked` nie jest już potrzebne (opcjonalnie: `npm run check:migrations` z `SUPABASE_DB_URL` produkcji).
  - **[CI]** Od 2026-12-04 job `deploy` sam sprawdza produkcję krokiem `Check production migrations` (`npm run check:migrations`) po `npm ci`, a przed buildem i `wrangler deploy`: każda wersja z `supabase/migrations/` musi być w bazie, a Data API musi widzieć każdą tabelę z migracji (anon: `401 42501`). Czerwony krok oznacza, że nic nie wdrożono: **[Ty]** `! npx supabase db push`, potem ponów job (`gh run rerun <id> --failed`). Trzy razy `db push` nie zapisał migracji przy pierwszej próbie, a produkcyjny smoke i tak przechodził, bo nie dotyka tabel.
- 3.6 **[Claude, na Twoją prośbę]** ✅ (2026-12-04) Rola `migrations_reader` na produkcji: `login`, `usage` na schemacie `supabase_migrations` i `select` na `supabase_migrations.schema_migrations`, nic więcej (zapis kończy się `permission denied`). Sekrety środowiska `production` w GitHub: `SUPABASE_DB_URL` (Session pooler, użytkownik `migrations_reader.<project-ref>`, port 5432), `SUPABASE_URL` i `SUPABASE_KEY` (anon). Hasło roli istnieje tylko w sekrecie; nowe: `alter role migrations_reader with password '…'` w SQL Editor, potem `gh secret set SUPABASE_DB_URL --env production` we własnym terminalu.
- 3.7 **[Claude, za Twoją zgodą]** ✅ (2026-12-04) Ochrona `main` w GitHub: merge PR wymaga zielonych `ci` i `smoke`, bez force-push i usuwania gałęzi. `enforce_admins` wyłączone, więc administrator może pushować bezpośrednio (commity archiwizacji). Odczyt: `gh api repos/<owner>/app_tennis/branches/main/protection`.

## 4. Pierwsze wdrożenie (ręczne)

Zmienne środowiskowe:

| Zmienna                                         | Gdzie                                         | Ustawia                          |
| ----------------------------------------------- | --------------------------------------------- | -------------------------------- |
| `SUPABASE_URL`, `SUPABASE_KEY`                  | Sekrety Workera (runtime, `astro:env/server`) | [Ty] przez `wrangler secret put` |
| `SUPABASE_URL`, `SUPABASE_KEY`                  | GitHub secrets (build w CI)                   | Już ustawione                    |
| `SUPABASE_URL`, `SUPABASE_KEY`                  | `.env` + `.dev.vars` lokalnie (git-ignored)   | Bez zmian                        |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | GitHub secrets                                | [Ty], dopiero w etapie 6         |

- 4.1 **[Claude]** `npm ci && npm run build` na czystym `main`; `npx wrangler deploy --dry-run` — kontrola bundla i bindingów bez wdrożenia.
- 4.2 **[Ty]** ✅ Sekrety (wrangler zaproponuje utworzenie Workera, jeśli jeszcze nie istnieje — potwierdź):
  - `! npx wrangler secret put SUPABASE_URL`
  - `! npx wrangler secret put SUPABASE_KEY`
- 4.3 **[Claude]** ✅ `npx wrangler secret list` — obie nazwy widoczne.
- 4.4 **[Ty — zgoda]** ✅ Wdrożenie produkcyjne: `npx wrangler deploy` (mogę je uruchomić po Twoim wyraźnym „wdrażaj”). Zapisz adres `https://tennis-match-companion.<subdomena>.workers.dev`.
- 4.5 **[Claude]** ✅ `npx wrangler deployments list` — zapisanie ID wersji w tym pliku (sekcja Dziennik).

## 5. Testy po wdrożeniu

- 5.1 **[Claude]** ✅ `curl -sI <URL>/` → 200; `curl -sI <URL>/dashboard` → 302 na `/auth/signin`.
- 5.2 **[Claude]** ✅ `BASE_URL=<URL> npm run smoke` — rejestracja, logowanie, strona chroniona, wylogowanie. Niepowodzenie przy logowaniu = sprawdzić sekrety (4.3) i Confirm email (3.2).
- 5.3 **[Claude]** ✅ W trakcie smoke: `npx wrangler tail --format pretty --status error` — brak błędów.
- 5.4 **[Ty]** ✅ Usuń konta testowe: Supabase → Authentication → Users, filtr `smoke-` → usuń (albo SQL Editor: `delete from auth.users where email like 'smoke-%@example.com';`).
- 5.5 **[Ty]** ✅ Telefon z Androidem, sieć komórkowa: otwórz adres, załóż konto, zaloguj się, otwórz `/dashboard`. Odczucie czasu odpowiedzi.
- 5.6 **[Ty/Claude]** Panel Cloudflare → Workers → tennis-match-companion → Observability: CPU time żądań SSR wyraźnie poniżej 10 ms (ryzyko limitu planu Free).

Kryterium sukcesu: 5.1–5.3 zielone, 5.5 bez problemów, brak błędów 1102 w logach.

Wynik 2026-11-12 (wersja `5301db83`): 5.1–5.3 zielone, 0 wyjątków i błędów w logach, wszystkie żądania `ok`. Czas CPU: ciepłe żądania 1–8 ms; pierwsze żądania po starcie izolatu 13 ms (`/`) i 56 ms (`/auth/signin`) — powyżej 10 ms planu Free, mimo to obsłużone. Obserwować w Workers Logs; przy błędach 1102 przejść na Workers Paid. Wrangler włączył domyślnie `workers_dev` i publiczne Preview URLs (ryzyko z rejestru w `infrastructure.md`) — do rozstrzygnięcia w etapie 6 (`preview_urls`).

## 6. Automatyczne wdrożenie z GitHub Actions (osobna zmiana)

Zrealizowane 2026-11-12 w zmianie `context/changes/ci-auto-deploy/` (plan, decyzje i weryfikacja w `plan.md`).

- 6.1 **[Ty]** ✅ `CLOUDFLARE_API_TOKEN` (szablon „Edit Cloudflare Workers”) w GitHub secrets; `CLOUDFLARE_ACCOUNT_ID` ustawił Claude.
- 6.2 **[Claude]** ✅ Job `deploy` w `ci.yml`: po zielonych `ci` i `smoke`, tylko `push` i ręczne uruchomienie na `main`, środowisko `production` bez wymaganego zatwierdzania, `concurrency: production`. Kolejność: bramka migracji (od 2026-12-04, punkt 3.5) → build → zapis wersji obsługującej 100% ruchu → `wrangler deploy --message "CI deploy of <sha>"` → czekanie na 200 → `SMOKE_MODE=production npm run smoke` (bez zakładania kont). Akcje na Node 24, `preview_urls: false`.
- 6.3 **[Claude]** ✅ Przy nieudanym sprawdzeniu job sam robi `wrangler rollback` do zapisanej wersji, ponownie uruchamia smoke i kończy się na czerwono (e-mail z GitHuba). Próba generalna: `gh workflow run ci.yml --ref main -f simulate_check_failure=true`. Przy błędzie: `gh run view <id> --log-failed`.

## 7. Rollback

| Sytuacja                                                            | Działanie                                                                                                                                                                                                                                                                                                                       | Kto                               |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Sprawdzenie po wdrożeniu z CI nie przechodzi                        | Automatycznie: job `deploy` robi `wrangler rollback` do wersji sprzed wdrożenia i ponownie uruchamia smoke; przebieg czerwony                                                                                                                                                                                                   | CI; [Ty] dostajesz e-mail         |
| Nowa wersja psuje aplikację, a smoke tego nie wykrył                | `npx wrangler versions list` → `npx wrangler rollback <VERSION_ID> --message "<powód>"`, potem smoke; następny push na `main` znów wdroży kod z `main`, więc najpierw poprawka lub revert                                                                                                                                       | [Claude] przygotowuje, [Ty] zgoda |
| Pierwsze wdrożenie nie działa (brak poprzedniej wersji)             | Poprawka i ponowny `wrangler deploy`; w ostateczności wyłączyć trasę `workers.dev` w panelu lub `npx wrangler delete`                                                                                                                                                                                                           | [Ty]                              |
| Błędne sekrety                                                      | `wrangler secret put` z poprawną wartością (działa od razu, bez redeployu)                                                                                                                                                                                                                                                      | [Ty]                              |
| Rotacja klucza Supabase                                             | Nowy klucz w Supabase → `wrangler secret put SUPABASE_KEY` → aktualizacja GitHub secret → smoke                                                                                                                                                                                                                                 | [Ty] + [Claude]                   |
| Migracja bazy                                                       | `wrangler rollback` cofa tylko Workera, nie migrację; migracje są addytywne, więc poprzednia wersja działa na nowym schemacie. Cofnięcie schematu = nowa migracja przez gałąź i PR; kopia bazy przed migracją                                                                                                                   | [Ty] zgoda                        |
| Nowy format meczu (`two_sets_super_tiebreak`, `short_sets` od S-05) | Starsza wersja odrzuca nieznany format: strona i zapis takiego meczu dają 500, telefon ponawia zapis do czasu poprawki. Rollback poniżej `99253419` jest niebezpieczny, gdy na produkcji jest mecz w nowym formacie — tylko poprawka do przodu. Zawężenie `matches_format_check` wymaga najpierw decyzji o istniejących meczach | [Claude] przygotowuje, [Ty] zgoda |
| Nowy typ akcji w przebiegu meczu (np. `game_score` od S-04)         | Starsza wersja odrzuca nieznaną akcję: mecz z nią daje 500, a telefon odkłada lokalną kopię jako uszkodzoną. Rollback poniżej `f1549bc3` jest niebezpieczny, gdy na produkcji jest mecz z `game_score` — tylko poprawka do przodu                                                                                               | [Claude] przygotowuje, [Ty] zgoda |

Rollback dotyczy jednej ze 100 ostatnich wersji. Logi z 3 dni w Workers Logs — błędy analizować od razu.

## 8. Podział odpowiedzialności — podsumowanie

**Claude Code bez nadzoru:** odczyt konfiguracji, build, `--dry-run`, `whoami`, `secret list`, `versions list`, `deployments list`, `tail`, smoke, curl, przygotowanie zmian w konfiguracji i CI (commit/push na Twoją prośbę).

**Ty:** `wrangler login`, ustawienia projektu Supabase, wartości sekretów, zgoda na `wrangler deploy` i `rollback`, usuwanie kont testowych, test na telefonie, token API Cloudflare w GitHub.

**Od etapu 6:** push na `main` (który Claude robi tylko na Twoją prośbę) jest zgodą na wdrożenie produkcyjne; CI wdraża i w razie potrzeby wycofuje bez dalszego udziału.

## Dziennik wdrożeń

| Data       | Wersja (ID)                                                     | Commit    | Wynik smoke                              | Uwagi                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------- | --------------------------------------------------------------- | --------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-11-12 | `5301db83-921e-42ef-ab07-e305a6f19fa8`                          | `c4a7d42` | 8/8 PASS                                 | Pierwsze wdrożenie, ręczne `wrangler deploy`; https://tennis-match-companion.marcin-wojcik-swidnik.workers.dev                                                                                                                                                                                                                                                                                                     |
| 2026-11-12 | `e120b908-5d47-464d-b05c-5fbfc62f1979`                          | `4e8c06d` | 9/9 PASS                                 | Poprawka komunikatu po rejestracji; najpierw podgląd `versions upload --preview-alias fix-confirm`, potem `versions deploy`                                                                                                                                                                                                                                                                                        |
| 2026-11-12 | `8794ba25-e9cc-4663-a34a-f187ecc3effa`                          | `c0f1c81` | production 4/4 PASS                      | Pierwsze automatyczne wdrożenie z CI (przebieg 43232400493)                                                                                                                                                                                                                                                                                                                                                        |
| 2026-11-12 | `f31135e7-237d-46e2-bead-47b08e76b338` → rollback do `8794ba25` | `c0f1c81` | production 4/4 PASS przed i po rollbacku | Próba generalna rollbacku, `simulate_check_failure=true` (przebieg 43234181132, celowo czerwony)                                                                                                                                                                                                                                                                                                                   |
| 2026-11-13 | `1a5510fb`                                                      | `0de3616` | production 4/4 PASS                      | Wdrożenie z CI po zamknięciu planu (przebieg 43236290306)                                                                                                                                                                                                                                                                                                                                                          |
| 2026-11-13 | `7db825d3`                                                      | `b2302ce` | production 4/4 PASS                      | Poprawki z przeglądu: czekanie na nową wersję przed smoke (przebieg 43424094276); próba rollbacku przebieg 43424686749 przywróciła `7db825d3`                                                                                                                                                                                                                                                                      |
| 2026-11-17 | `98619873`                                                      | `b0ffd4e` | production 5/5 PASS                      | S-01 player-roster (PR #1, przebieg 44061571748); przed merge `supabase db push` migracji `20261116120000_create_players`                                                                                                                                                                                                                                                                                          |
| 2026-11-17 | `61b807b8`                                                      | `0beff7c` | production 5/5 PASS                      | Poprawki z przeglądu S-01 (PR #2, przebieg 44073464743); przed merge `supabase db push` migracji `20261117120000_restrict_players_grants`                                                                                                                                                                                                                                                                          |
| 2026-11-17 | `fd7250b1`                                                      | `190c9d8` | production 6/6 PASS                      | S-02 match-start (PR #3, przebieg 44082972499); przed merge `supabase db push` migracji `20261117140000_create_matches`, RLS i uprawnienia `matches` sprawdzone zapytaniem                                                                                                                                                                                                                                         |
| 2026-11-17 | `a4c75388`                                                      | `d7c1ea0` | production 6/6 PASS                      | Poprawki z przeglądu S-02 (PR #4, przebieg 44088920112); przed merge `supabase db push` migracji `20261117160000_restrict_columns_and_rls_initplan`, uprawnienia na kolumny i polityki sprawdzone zapytaniem                                                                                                                                                                                                       |
| 2026-11-18 | `81d41bd2`                                                      | `2b73cd2` | production 7/7 PASS                      | S-03 point-scoring-first-format (PR #5, przebieg 44295622431); przed merge `supabase db push` migracji `20261118120000_add_match_events`, kolumny, `update` na `events, revision` i polityka `matches_update_own` sprawdzone zapytaniem                                                                                                                                                                            |
| 2026-11-18 | `e46635c0`                                                      | `6781180` | production 7/7 PASS                      | Poprawki z przeglądu S-03 (PR #6, przebieg 44303044867); bez migracji                                                                                                                                                                                                                                                                                                                                              |
| 2026-11-21 | `f1549bc3`                                                      | `e9849d8` | production 7/7 PASS                      | S-04 manual-game-score-and-game-list (PR #7, przebieg 44919442154); bez migracji; nowe kroki smoke ręcznego gema zielone w CI na PR                                                                                                                                                                                                                                                                                |
| 2026-11-21 | `b0f3d94d`                                                      | `836e880` | production PASS                          | Poprawki z przeglądu S-04 (PR #8, przebieg 44942169381); bez migracji. Pierwszy przebieg: job `smoke` czerwony przez zajęty port 54322 przy starcie lokalnego Supabase na runnerze (bez związku z kodem), `deploy` pominięty; po ponownym uruchomieniu zielone                                                                                                                                                     |
| 2026-11-21 | `99253419`                                                      | `ad78830` | production PASS                          | S-05 remaining-match-formats (PR #9, przebieg 44954373327); migracja `20261121120000_add_match_formats.sql` przez `db push` przed merge; nowe kroki smoke formatów i przewag zielone w CI na PR                                                                                                                                                                                                                    |
| 2026-11-22 | `ff1dfe9a`                                                      | `e531cb2` | production PASS                          | Epilog i poprawki z przeglądu S-05 (PR #10, przebieg 44960576207); bez migracji                                                                                                                                                                                                                                                                                                                                    |
| 2026-11-22 | `de3b6a9a`                                                      | `75d10e2` | production PASS                          | S-06 player-goals-on-match-screen (PR #11, przebieg 45055472128); migracja `20261122120000_create_player_goals.sql` przez `db push` przed merge; nowe kroki smoke celów zielone w CI na PR. Rollback kodu bezpieczny: poprzednia wersja nie czyta `player_goals`                                                                                                                                                   |
| 2026-11-25 | `42c839b2`                                                      | `3ee8db2` | production 8/8 PASS                      | S-07 in-match-observations-and-notes (PR #13, przebieg 45597810124); migracja `20261125120000_create_match_observations_and_notes.sql` przez `db push` przed merge (pierwsza próba nie zapisała migracji, wykryte przez `migration list --linked`); nowe kroki smoke obserwacji i notatek zielone w CI na PR. Rollback kodu bezpieczny: poprzednia wersja nie czyta nowych tabel                                   |
| 2026-11-25 | `0e33a635`                                                      | `c0edb1e` | production 9/9 PASS                      | S-08 post-match-summary (PR #14, przebieg 45603145644); migracja `20261125140000_allow_tournament_name_update.sql` przez `db push` przed merge, potwierdzona `migration list --linked` (pierwsza próba znów nie zapisała migracji). Na PR job `smoke` raz czerwony przez zajęty port 54322 na runnerze, po ponownym uruchomieniu zielony. Rollback kodu bezpieczny: poprzednia wersja nie używa nowego uprawnienia |
| 2026-11-25 | `ce8787f5`                                                      | `71eabe6` | production 10/10 PASS                    | S-09 match-history (PR #15, przebieg 45608511211); migracja `20261125160000_allow_match_delete.sql` przez `db push` przed merge, potwierdzona `migration list --linked` (pierwsza próba znów nie zapisała migracji). Rollback kodu bezpieczny: poprzednia wersja nie usuwa meczów                                                                                                                                  |
| 2026-11-25 | `2a845cff`                                                      | `b62de76` | production 10/10 PASS                    | Poprawki z przeglądu kodu S-07 (PR #16, przebieg 45618623162); bez migracji                                                                                                                                                                                                                                                                                                                                        |
