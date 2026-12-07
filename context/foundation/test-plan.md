# Test Plan

> Phased test rollout for this project. Strategy is frozen at the top
> (§1–§5); cookbook patterns at the bottom (§6) fill in as phases ship.
> Read before writing any new test.
>
> Refresh: re-run `/10x-test-plan --refresh` when stale (see §8).
>
> Last updated: 2026-12-01

## 1. Strategy

Testy w tym projekcie przestrzegają trzech zasad, od których nie ma wyjątków:

1. **Koszt × sygnał.** Wygrywa najtańszy test, który daje rzeczywisty sygnał dla danego ryzyka. Nie przenoś testu do e2e tylko dlatego, że e2e „wydaje się bezpieczniejsze”. Nie nakładaj modelu wizji na deterministyczny diff, który już wykrywa regresję.
2. **Obawy użytkownika są pełnoprawnym dowodem.** Ryzyka zakotwiczone w „autor boi się X, a awaria ujawniłaby się gdzieś w <obszar>” mają taką samą wagę jak linie PRD i dane hot-spotów.
3. **Ryzyka to scenariusze, nie miejsca w kodzie.** Ten plan opisuje, _co może zawieść_ i _dlaczego uważamy to za prawdopodobne_, na podstawie dokumentów, wywiadu i _sygnału_ z kodu (częstotliwość zmian, struktura, baza testów). NIE twierdzi, że wie, która linia odpowiada za awarię. Tę wiedzę wytwarza `/10x-research` w każdym etapie wdrożenia. Gdy plan i research nie zgadzają się co do miejsca awarii, rozstrzyga research.

Zakres hot-spotów użyty do oceny prawdopodobieństwa: `src/`, `supabase/migrations/`, `scripts/` (bez dokumentacji, `context/`, `.claude/`, buildu i lockfile'ów; 46 commitów w ciągu 30 dni do 2026-12-01).

## 2. Risk Map

Najważniejsze scenariusze awarii, przed którymi projekt musi się chronić, w kolejności wpływ × prawdopodobieństwo. Kolumna Source podaje _dowód, który wyniósł ryzyko na listę_, nigdy plik jako „miejsce awarii” (patrz §1, zasada 3).

| #   | Risk (failure scenario)                                                                                                                                                                 | Impact | Likelihood | Source (evidence — not anchor)                                                                                                                                                                                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Cofnięcie ostatniej akcji (punkt, ręczny wynik gema, poprawka serwującego) nie przywraca dokładnie wcześniejszego stanu, zwłaszcza serwującego                                          | High   | High       | interview Q2 (cofanie nie przywracało serwującego); PRD FR-008, FR-010                                                                                                                                         |
| 2   | Punkty zapisane bez sieci przepadają albo dublują się po powrocie sieci, po zamknięciu karty bez sieci i ponownym otwarciu z siecią albo przy odpowiedzi 4xx/5xx/503 `auth_unavailable` | High   | High       | interview Q3, Q4; PRD FR-011 i Guardrails; archive `2026-11-26-notes-queue-drops-on-any-4xx`, `2026-11-27-auth-outage-looks-signed-out`; hot-spot dir `src/components/match/` (15 zmian/30d)                   |
| 3   | Po serii punktów, ręcznych wyników gemów i przejść (tie-break, super tie-break, krótkie sety, gemy bez przewag) ekran pokazuje zły wynik albo złego serwującego                         | High   | Medium     | interview Q1; PRD FR-004, FR-007, FR-010 i Business Logic; hot-spot dir `src/lib/services/` (46 zmian/30d)                                                                                                     |
| 4   | Po przeładowaniu lub ponownym otwarciu trwającego meczu ekran nie pokazuje kopii z telefonu albo po synchronizacji świeże urządzenie widzi inny wynik, serwującego lub liczbę punktów   | High   | Medium     | interview Q3; roadmap S-03 Unknowns (dwa telefony jednego konta); hot-spot dir `src/pages/matches/` (13 zmian/30d)                                                                                             |
| 5   | Wdrożenie przechodzi produkcyjny smoke, choć migracja nie trafiła na produkcję, więc nowa funkcja zwraca 500                                                                            | High   | Medium     | `lessons.md` „Migracja potwierdzona przed merge” (trzy razy z rzędu); `lessons.md` „Ustawienia projektu Supabase poza repo”; produkcyjny smoke tylko czyta (CLAUDE.md)                                         |
| 6   | (niezaufane dane) Serwer przyjmuje dziennik zdarzeń albo wynik gema, który klient by odrzucił, i zapisuje mecz w niemożliwym stanie                                                     | Medium | Medium     | PRD FR-007 (odrzucanie wyników niezgodnych z formatem); CLAUDE.md (walidacja wejścia przez `astro/zod`); hot-spot dir `src/pages/api/` (25 zmian/30d)                                                          |
| 7   | (nadużycie) Inne konto odczytuje lub zmienia mecze, notatki albo obserwacje właściciela                                                                                                 | High   | Low        | PRD NFR (mecze i notatki widzi wyłącznie właściciel); 10 migracji z uprawnieniami i RLS; `lessons.md` „Uprawnienia tylko na kolumny z formularza”; smoke w CI już sprawdza około 20 przypadków z drugim kontem |

### Risk Response Guidance

| Risk | What would prove protection                                                                                                                                                                                                        | Must challenge                                                   | Context `/10x-research` must ground                                                                                                                                                             | Likely cheapest layer                                                                                                      | Anti-pattern to avoid                                                                                |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| #1   | Dla każdego rodzaju akcji stan po „wykonaj, potem cofnij” jest równy stanowi sprzed akcji: wynik, serwujący, lista gemów                                                                                                           | „Cofnięcie przywraca wynik, więc przywraca też serwującego”      | Jak powstaje stan po cofnięciu (odtworzenie dziennika czy odwrócenie zmiany) i jak traktowana jest poprawka serwującego                                                                         | unit (niezmiennik na sekwencjach akcji)                                                                                    | Asercja tylko na wyniku, bez serwującego; oczekiwany stan wyliczony tą samą funkcją, którą testujemy |
| #2   | Każdy punkt zapisany bez sieci trafia na serwer dokładnie raz; błąd przejściowy nie usuwa wpisu z kolejki, a odrzucenie trwałe zostawia ślad                                                                                       | „Końcowy status 200 znaczy, że nic nie zginęło”                  | Gdzie kolejka trzyma wpisy, reguły ponawiania i usuwania dla każdej klasy odpowiedzi, jak serwer rozpoznaje duplikaty                                                                           | integracja (kolejka z podstawionym `fetch` i pamięcią przeglądarki)                                                        | Mockowanie samej kolejki; tylko szczęśliwa ścieżka; niesprawdzanie liczby zapisów po stronie serwera |
| #3   | Wynik i serwujący po każdej sekwencji zgadzają się z regułami tenisa z PRD we wszystkich 6 wariantach formatu                                                                                                                      | „Istniejące testy liczenia przechodzą, więc wynik jest dobry”    | Które przejścia i kombinacje (format × przewagi × ręczny gem × poprawka serwującego) nie są pokryte                                                                                             | unit (tabele scenariuszy z wartościami z reguł)                                                                            | Problem wyroczni: oczekiwane wartości przepisane z implementacji zamiast z reguł tenisa              |
| #4   | Przeładowanie z siecią i ponowne otwarcie po zamknięciu karty bez sieci pokazują kopię z telefonu; po synchronizacji świeże urządzenie ma ten sam wynik, serwującego i liczbę punktów                                              | „Dane są na serwerze, więc ekran po przeładowaniu będzie zgodny” | Skąd ekran bierze stan po przeładowaniu i co wygrywa przy niezgodności telefonu z serwerem                                                                                                      | e2e (prawdziwa przeglądarka z wyłączaniem sieci)                                                                           | E2E dla przypadków, które wykryje test integracyjny kolejki                                          |
| #5   | Wdrożenie kodu, który wymaga niewypchniętej migracji, zostaje zatrzymane przed produkcją albo wycofane                                                                                                                             | „Zielony produkcyjny smoke znaczy, że produkcja działa”          | Czy CI może sprawdzić stan migracji na produkcji i czy produkcyjny smoke może bezpiecznie dotknąć tabel domenowych bez zapisu                                                                   | bramka CI                                                                                                                  | Ręczna checklista zamiast automatycznej bramki                                                       |
| #6   | Trasa odrzuca niemożliwe zdarzenia i wyniki gemów niezgodne z formatem (trasy JSON: 4xx; trasy formularzy: 302 z `?error=`) i niczego nie zapisuje                                                                                 | „Klient waliduje, więc serwer nie musi”                          | Czy każda trasa meczu waliduje wejście i sprawdza zgodność z formatem, a nie tylko kształt danych; baza nie sprawdza treści zdarzeń, a właściciel ma prawo zapisu dziennika z pominięciem trasy | test trasy na fake'u Supabase z asercją braku zapisu; istniejące przypadki w smoke; funkcje walidujące mają już testy unit | Testowanie walidacji formularza w przeglądarce zamiast trasy                                         |
| #7   | Cudze konto dostaje 403/404 albo nic nie zmienia na każdej tabeli z danymi meczu, także przez bezpośrednie wywołania Data API (tam: pusta tablica, 0 wierszy, 42501 lub 23503); właściciel ponownym odczytem potwierdza brak zmian | „Endpoint sprawdza zalogowanie, więc sprawdza też właściciela”   | Czy każda tabela i operacja z migracji ma przypadek drugiego konta, który faktycznie dociera do polityki RLS, a nie zatrzymuje się na wstępnym odczycie trasy                                   | smoke: przez trasy i bezpośrednio przez Data API (od etapu 4)                                                              | Powielanie istniejącego smoke w Vitest; test na fake'u Supabase udający test RLS                     |

## 3. Phased Rollout

Każdy wiersz to osobny etap wdrożenia z własnym folderem zmiany otwieranym przez `/10x-new`. Status przechodzi przez wartości ze słownika poniżej; orkiestrator aktualizuje go, gdy artefakty pojawiają się na dysku.

| #   | Phase name                                   | Goal (one line)                                                                                | Risks covered     | Test types             | Status   | Change folder                                            |
| --- | -------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------- | ---------------------- | -------- | -------------------------------------------------------- |
| 1   | Poprawność wyniku i cofania                  | Udowodnić, że wynik i serwujący zgadzają się z regułami, a każda akcja jest w pełni odwracalna | #1, #3            | unit                   | complete | `context/archive/2026-12-01-testing-score-and-undo/`     |
| 2   | Kolejka synchronizacji bez sieci             | Udowodnić, że punkty nie giną ani się nie dublują przy błędach sieci i serwera                 | #2                | integration            | complete | `context/archive/2026-12-01-testing-sync-queue-offline/` |
| 3   | E2E: offline i przeładowanie w trakcie meczu | Udowodnić w prawdziwej przeglądarce, że brak sieci i przeładowanie zachowują stan meczu        | #2, #4            | e2e                    | complete | `context/archive/2026-12-02-testing-e2e-offline-reload/` |
| 4   | Granica serwera: walidacja i izolacja kont   | Udowodnić, że serwer odrzuca niemożliwe dane, a smoke pokrywa każdą tabelę z danymi meczu      | #6, #7            | unit + smoke           | complete | `context/archive/2026-12-02-testing-server-boundary/`    |
| 5   | Bramki jakości                               | Zatrzymać wdrożenie bez migracji i utrwalić etapy 1–4 w hookach agenta i CI                    | #5, cross-cutting | gates + post-edit hook | complete | `context/archive/2026-12-04-testing-quality-gates/`      |

**Status vocabulary:** `not started` → `change opened` → `researched` → `planned` → `implementing` → `complete`.

## 4. Stack

| Layer                                | Tool                                     | Version                 | Notes                                                                                                                                                    |
| ------------------------------------ | ---------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| unit + integration                   | Vitest                                   | ^5.1.0                  | `vitest.config.ts`, środowisko `node`, pliki `src/**/*.test.ts`; 8 plików w `src/lib/services/` (profil bazy: `sparse`)                                  |
| integration w przeglądarce (kolejka) | Vitest + jsdom                           | jsdom ^30.1.3           | Docblock `// @vitest-environment jsdom` w `src/components/hooks/*-store.test.ts`; harness w `src/test-support/` (patrz §6.2)                             |
| smoke (runtime)                      | `scripts/smoke.mjs` na lokalnym Supabase | Supabase CLI ^2.122.0   | Przepływ logowania, trasy domenowe i izolacja drugiego konta; w CI oraz na produkcji w trybie `SMOKE_MODE=production` (tylko odczyt)                     |
| e2e                                  | Playwright Test (Chromium)               | @playwright/test 1.65.2 | `npm run test:e2e`, specyfikacje w `tests/e2e/`, lokalny Supabase; konfiguracja i uruchomienie od zera w `context/foundation/test-stack.md` (patrz §6.3) |
| accessibility / visual               | none — patrz §7                          | —                       | Świadomie poza zakresem                                                                                                                                  |

**Stack grounding tools (current session):**

- Docs: none — w sesji nie ma Context7 ani MCP z dokumentacją frameworków (tylko dokumentacja API Claude, nieistotna tutaj); wersje wzięte z `package.json` i `vitest.config.ts`; checked: 2026-12-01
- Search: WebSearch dostępny, Exa.ai not available in current session — nie użyto, bo zalecenia opierają się na lokalnej konfiguracji; checked: 2026-12-01
- Runtime/browser: Claude in Chrome i wbudowana przeglądarka dostępne; Playwright MCP not available in current session — możliwe użycie do eksploracji w etapie 3, nie jako zamiennik testów Playwright; checked: 2026-12-01
- Provider/platform: GitHub przez `gh` (stan CI i wdrożeń); Supabase i Cloudflare MCP not available in current session — bramka migracji w etapie 5 musi korzystać z Supabase CLI; checked: 2026-12-01

## 5. Quality Gates

| Gate                                                                       | Where                                                                                                | Required?                                              | Catches                                                         |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------- |
| lint + typecheck (`npm run lint`, `npx astro check`)                       | pre-commit (lint-staged: `eslint --fix` i `prettier --write` na plikach w stagingu), hook `Stop`, CI | required                                               | dryf składni i typów                                            |
| unit (`npm test`)                                                          | hook `Stop`, CI                                                                                      | required                                               | regresje reguł wyniku, cofania i walidacji                      |
| testy tras (`src/test-support/routes/`, w `npm test`)                      | hook `Stop`, CI                                                                                      | required                                               | trasy przyjmujące niemożliwe dane, wyciek między kontami        |
| integration kolejki                                                        | hook `Stop`, CI (w `npm test`)                                                                       | required after §3 Phase 2                              | utrata i dublowanie punktów przy błędach sieci                  |
| e2e offline i przeładowanie (`npm run test:e2e`)                           | CI, job `smoke` (lokalny Supabase); `deploy` czeka na `smoke`                                        | required (aktywna od §3 Phase 3)                       | rozjazd stanu meczu w prawdziwej przeglądarce                   |
| smoke z drugim kontem                                                      | CI (lokalny Supabase)                                                                                | required                                               | wyciek danych między kontami, zepsute trasy                     |
| production smoke + auto-rollback                                           | po wdrożeniu na `main`                                                                               | required                                               | błędy środowiska produkcyjnego                                  |
| migracje na produkcji (`npm run check:migrations`)                         | CI, job `deploy`, przed `wrangler deploy`; dowód w jobie `smoke` (przebieg pozytywny i negatywny)    | required                                               | kod wdrożony bez swojej migracji, tabela niewidoczna w Data API |
| post-edit hook (`npx vitest related <plik> --run` dla `src/**/*.{ts,tsx}`) | local (agent loop), Claude Code `PostToolUse`                                                        | required (local, agent loop)                           | regresje w chwili edycji                                        |
| end-of-turn hook (`npm test`, `npx astro check`, `npm run lint`)           | local (agent loop), Claude Code `Stop`                                                               | required (local, agent loop)                           | regresje i dryf typów przed oddaniem tury                       |
| ochrona `main`                                                             | GitHub, reguła gałęzi                                                                                | required (`ci` i `smoke`; administrator może pushować) | merge PR z czerwonym CI                                         |

## 6. Cookbook Patterns

### 6.1 Adding a unit test

- **Location**: obok kodu, `src/lib/services/<obszar>.test.ts`; importuj `describe`/`it`/`expect` z `vitest`.
- **Reference test**: `src/lib/services/scoring.test.ts`.
- **Run locally**: `npx vitest run src/lib/services/<obszar>.test.ts`.
- **Wyrocznia z reguł, nie z kodu**: oczekiwany wynik i serwującego wpisuj jako literał wyliczony z reguł tenisa, z krótkim komentarzem o rachunku (np. „11 gemów rozegranych, 12. serwuje przeciwnik”). Sekwencje buduj pomocnikami `points`, `games`, `evenGames`, `setAll` z `scoring.test.ts`.
- **Cofanie**: dla nowej akcji lub granicy stanu dopisz wiersz do tabeli w `describe("replayMatch: undo")` (stan przed, stan po, stan po odcięciu akcji, każdy jako literał). Nigdy nie porównuj `replay(x)` z `replay(x)` dla tego samego wejścia, bo taki test przejdzie przy każdej implementacji.
- **Logika komponentu**: czyste funkcje z komponentów (np. panel ręcznego wyniku) wydzielaj do `src/lib/services/` i sprawdzaj, że każdy wynik, który mogą zaproponować, przechodzi walidację domeny (`isReachableGameScore`).

### 6.2 Adding an integration test for the sync queue

- **Location**: obok silnika kolejki, `src/components/hooks/<kolejka>-store.test.ts`. Pierwsza linia pliku to `// @vitest-environment jsdom` (prawdziwe `localStorage`, `window`, `document`); reszta testów zostaje w środowisku `node`.
- **Reference tests**: `src/components/hooks/match-log-store.test.ts` (punkty), `src/components/hooks/match-notes-store.test.ts` (notatki i obserwacje).
- **Run locally**: `npx vitest run src/components/hooks/match-log-store.test.ts`.
- **Kolejka prawdziwa, podstawiony tylko `fetch`**: test tworzy prawdziwy silnik (`createMatchLogStore`, `createMatchNotesStore`) i harness `createSyncHarness(seed)` z `src/test-support/sync-harness.ts`. Harness kieruje żądania do prawdziwych handlerów tras na fake'u Supabase w pamięci (`src/test-support/fake-supabase.ts`). W pliku testu zawsze `vi.mock("@/lib/supabase", () => import("@/test-support/fake-supabase"))`, bo prawdziwy moduł importuje `astro:env/server`. W `beforeEach` `vi.useFakeTimers()` i `localStorage.clear()`, w `afterEach` `dispose()`.
- **Awarie skryptem, nie mockiem**: `harness.script(...)` dla kolejnych żądań albo `harness.setDefault(...)` dla wszystkich, z `fetchScript.offline`, `fetchScript.lostResponse` (trasa zapisuje, odpowiedź ginie), `fetchScript.respond(status, body)` (np. 503 `auth_unavailable`, obce 403 jako HTML), `fetchScript.redirect`. Po każdej akcji `await harness.settle(ms?)`; przy ponawianiu bez końca podaj skończone `ms`.
- **Asercje zawsze na trzech warstwach**: stan serwera (`harness.fake`: dziennik meczu, wiersze notatek), liczba zapisów (`writes.matches`, `writes.match_notes`, `writes.match_observations`) i `localStorage` (kopia `pending`, `:rejected`, `:discarded` albo brak klucza). Sam status ekranu albo końcowe 200 niczego nie dowodzi. Wartości oczekiwane wpisuj jako literały.
- **Nowe zapytanie w trasie**: fake rzuca błąd przy każdym nieobsłużonym łańcuchu zapytań. Najpierw dopisz ten łańcuch do `fake-supabase.ts` z tą samą semantyką (CAS, 23505, 23503), dopiero potem test.
- **Dowód, że test coś chroni**: po napisaniu scenariusza zepsuj jednorazowo w worktree chronioną regułę (np. gałąź „ten sam dziennik” w `log.ts`, obsługę 23505 w trasie notatek), sprawdź, że test jest czerwony, i przywróć plik przez `git checkout --`.

### 6.3 Adding an e2e test

Wzorzec: `tests/e2e/seed.spec.ts`, przykłady ryzyk: `tests/e2e/offline-sync.spec.ts`, `tests/e2e/offline-reopen.spec.ts`. Uruchomienie lokalne (Podman, Supabase, `.env`, `.dev.vars`, konto testowe): `context/foundation/test-stack.md`.

- **Kiedy E2E.** Tylko gdy ryzyko istnieje dopiero w prawdziwej przeglądarce (`localStorage` w cyklu życia strony, hydracja po SSR, zdarzenie `online`). Logikę kolejki i odpowiedzi serwera sprawdza integracja (§6.2).
- **Konto.** Test startuje zalogowany: projekt `setup` loguje się raz kontem z `E2E_USERNAME` / `E2E_PASSWORD` i zapisuje `storageState`. Test nie zakłada kont (limit 30 rejestracji i logowań na 5 minut).
- **Dane.** Gracz i mecz przez UI pomocnikiem `startMatch` z `tests/e2e/support/match.ts`, z unikalną nazwą; na końcu `deleteMatch` z asercją. Gracze zostają na koncie testowym, bo aplikacja nie ma ich usuwania.
- **Hydracja przed asercją.** Po każdym `goto` i `reload` najpierw `waitForHydration` (status w regionie „Zapis meczu” przestaje być „Wczytywanie…”). Przed hydracją tabela pokazuje stan serwera z SSR, a kliknięcia przepadają.
- **Widok serwera.** Świeży kontekst: `browser.newContext({ baseURL, storageState })` z `testInfo.project.use`. Nie ma kopii z telefonu, więc pokazuje to, co ma serwer.
- **Sieć.** `context.setOffline` dotyczy całego kontekstu i blokuje też nawigację; strony nie da się otworzyć offline. Przed zamknięciem karty offline przejdź na `about:blank`, żeby zatrzymać timery aplikacji: `page.close()` wraca, zanim karta zniknie. Stan serwera sprawdzaj w świeżym kontekście przed zamknięciem karty i po nim (patrz §6.6, etap 3).
- **Zegar.** Ponowienia z backoffem (1–30 s) maskują brak reakcji na `online`. Gdy test sprawdza samo zdarzenie, `page.clock.install()` przed `goto` i `page.clock.pauseAt()` po wyłączeniu sieci.
- **Wyrocznia.** Wynik i serwujący z reguł tenisa (4 punkty dają gema i zmianę serwującego), nigdy z `replayMatch`.
- **Kontrola celowego zepsucia.** Przed commitem odwróć chronione zachowanie w kodzie aplikacji, uruchom specyfikację na zimnym serwerze (nic na porcie 4321), potwierdź czerwony wynik na asercji ryzyka i cofnij zmianę. Po czerwonym przebiegu usuń pozostawione mecze.

### 6.4 Adding a test for a new API endpoint or table

Dwie warstwy: walidację wejścia sprawdza test trasy na fake'u Supabase, izolację kont sprawdza smoke na lokalnym Supabase. RLS nie testuj na fake'u: obsługuje jednego właściciela.

**Nowa trasa JSON** (4xx z `{ error }`): test w `src/test-support/routes/`. Wzory to `log.test.ts` i `notes-observations.test.ts`.

1. `vi.mock("@/lib/supabase", () => import("@/test-support/fake-supabase"))`, handler importowany przez `@/pages/...`, kontekst `APIContext` złożony ręcznie.
2. Tabela odrzuceń. Każdy wiersz sprawdza status, `{ error }`, jedno `console.warn` bez danych użytkownika i `fake.writes.<tabela> === 0`.
3. Do każdego odrzucenia granicznego dopisz parę z najbliższą poprawną wartością, którą trasa przyjmuje. Bez niej nadmierne odrzucanie przejdzie niezauważone.
4. Dodaj test, że kody z tabeli równają się liście kodów trasy (np. `LOG_REJECTION_CODES`, `NOTES_REJECTION_CODES`).
5. Oczekiwania bierz z reguł domeny, nie z funkcji, które trasa wywołuje.
6. Jeśli trasa używa zapytania, którego fake nie zna, rozszerz `fake-supabase.ts`. Fake zgłasza „unsupported”, zamiast zwracać `undefined`.

**Nowa trasa formularza** (302 z `?error=<kod>`): krok w `fullSteps` w `scripts/smoke.mjs` z oczekiwanym `location`.

**Nowa tabela albo nowe uprawnienie:**

1. Dopisz do bloku Data API w `scripts/smoke.mjs` kroki konta B na identyfikatorach konta A: GET, PATCH, DELETE i POST z rodzicem konta A, plus GET jako `anon`.
2. Odmowę sprawdzaj dokładną treścią (pole `body`), bo `[]` występuje też wewnątrz wiersza. Zablokowane przez RLS: 200 z `[]` (PATCH i DELETE z `Prefer: return=representation`). Bez uprawnienia: 403 z `"code":"42501"`. Obcy rodzic: 409 z `"code":"23503"`. `anon`: 401 z `"code":"42501"`.
3. Dopisz krok konta A, który tym samym zapytaniem dostaje swój wiersz bez zmian. To jest dowód braku zmian i kontrola, że filtr jest poprawny.
4. Sprawdź celowym poluzowaniem polityki w lokalnej bazie (`podman exec supabase_db_<projekt> psql -U postgres -d postgres -c "alter policy … using (true);"`), że smoke robi się czerwony. Potem przywróć politykę.

### 6.5 Adding a quality gate

1. **Wybierz moment.** Najpierw najtańszy, który daje sygnał:
   - hook agenta (`.claude/settings.json`, skrypty w `scripts/hooks/`, konfiguracja przez `/10x-configure-hook`) dla tego, co agent ma naprawić w tej samej turze;
   - job `ci` lub `smoke` dla tego, co wymaga builda, lokalnego Supabase albo przeglądarki;
   - krok w jobie `deploy` przed `wrangler deploy` dla stanu produkcji (wzór: `Check production migrations`).
2. **Udowodnij, że bramka łapie błąd.** Bramka bez czerwonego przebiegu niczego nie dowodzi. Dodaj parę przebiegów jak w jobie `smoke`: pozytywny na zgodnym stanie i negatywny na celowo zepsutej kopii, z asercją na treść błędu. Dla hooków dowodem jest `src/test-support/agent-hooks.test.ts`. Gdy stan ma przechodzić z ostrzeżeniem, dodaj trzeci przebieg, który wymaga exit 0 i wiersza `WARN` (wzór: krok „Migration gate warns when the database is ahead of the repo”). Raz zepsuj samą bramkę i zobacz czerwony krok.
3. **Fail closed.** Brak zmiennej, nieoczekiwany format wyjścia narzędzia albo awaria narzędzia kończy się błędem, nigdy przejściem.
4. **Sekrety i ustawienia poza repo ustawia człowiek** (`gh secret set … --env production`, role w bazie, reguły gałęzi). Agent podaje polecenia i sprawdza obecność nazw, nigdy wartości.
5. **Dopisz bramkę do §5** z miejscem uruchamiania i tym, co łapie.

### 6.6 Per-rollout-phase notes

(Po każdym etapie dopisz 2–3 linie o tym, czego etap nauczył.)

- **Etap 1 (`testing-score-and-undo`)**: cofanie to odcięcie ostatniej akcji i ponowne odtworzenie dziennika, więc jego poprawność zależy wyłącznie od `replayMatch`. Wcześniejsze testy cofania były tautologiczne i nie łapały żadnej regresji. Wszystkie wartości wyliczone z reguł zgodziły się z kodem, a celowe psucie reguł (serwujący po tie-breaku, `switch_server` w tie-breaku, przewaga w tie-breaku, format krótkich setów) za każdym razem dawało czerwony test. Zgłoszenie „cofanie nie przywracało serwującego” nie ma przyczyny w logice wyniku; jeśli wróci, szukaj w synchronizacji (etap 2) albo przeładowaniu (etap 3).
- **Etap 2 (`testing-sync-queue-offline`)**:
  - **Miara „dokładnie raz”.** Punkty to migawka całego dziennika z CAS na `revision`, więc „dokładnie raz” mierzy liczba zapisów po stronie serwera, a nie liczba wierszy ani końcowy status. Utracona odpowiedź daje 1 zapis dzięki gałęzi „ten sam dziennik” w `log.ts`.
  - **F5 zamknięte.** Testy znalazły i zamknęły F5: 408, 429 i obce 4xx zatrzymywały kolejkę punktów. Teraz są ponawiane, a odrzucenie z listy `LOG_REJECTION_CODES` zostawia log na serwerze.
  - **Undo po utraconej odpowiedzi.** Kończy się fałszywym konfliktem 409. Dane nie giną, ale użytkownik musi wybrać wersję; zachowanie jest utrwalone testem i czeka na osobną zmianę. To prawdopodobne źródło zgłoszenia o cofaniu z etapu 1.
  - **Obce 4xx widać tylko na telefonie.** 4xx bez kodu trasy (stała reguła WAF, HTML 404 po zmianie trasy, 413 z platformy) jest ponawiany co najwyżej co 30 s bez limitu w obu kolejkach. Dane zostają, ale ślad jest wyłącznie na telefonie (status i jedno `console.error`); gdy blokuje brzeg sieci, serwer nie widzi żądania. Do podjęcia przy wyborze trackera błędów.
  - **Luka w `sentIds`.** Żaden test nie izoluje odczytu `sentIds` z kopii przy starcie kolejki notatek, bo start i tak od razu wysyła głowę kolejki.
- **Etap 3 (`testing-e2e-offline-reload`)**:
  - **Przeładowanie offline jest poza produktem.** Bez service workera (decyzja z PRD) przeglądarka pokazuje stronę błędu, więc ryzyka #2 i #4 sprawdza zamknięcie karty offline i otwarcie z siecią. Ekran po otwarciu pokazuje kopię z telefonu; serwer widać w świeżym kontekście.
  - **Granice `setOffline`.** Nie odtwarza zawieszonej sieci; to zostaje w integracji z timeoutem.
  - **Niestabilność E2, przyczyna nieustalona.** Świeże urządzenie widziało na serwerze punkty, które według testu były tylko na telefonie offline: lokalnie 2 razy na 9 przy 4 workerach, w CI raz na 4 przebiegi (przeszło przy ponowieniu). Lokalny trace pokazał, że wszystkie zapisy z karty offline padły z `ERR_INTERNET_DISCONNECTED`, a serwer i tak miał dziennik; zapisu, który przeszedł, trace nie zarejestrował. Kod kolejki nie wysyła niczego przy zamykaniu strony. Przejście na `about:blank` przed `page.close()` usunęło błąd lokalnie (37 przebiegów bez błędu), ale nie w CI. Po dodaniu dowodów (B sprawdza serwer przed zamknięciem karty i po nim, trace z pierwszej nieudanej próby, raport w artefaktach także przy zielonym jobie) 3 kolejne przebiegi CI były czyste. Przy następnym wystąpieniu linia błędu i trace z artefaktu `playwright-report` wskażą, czy zapis wychodzi przed zamknięciem karty, czy w jego trakcie. Do tego czasu kontrola celowego zepsucia `chooseInitialLog` w E2 jest wiarygodna tylko w przebiegu bez tego wycieku, co potwierdzają oba sprawdzenia B.
  - **E3 odłożone.** Dwa telefony jednego konta (konflikt 409 i alert) pokrywa logika z etapu 2; UI alertu zostaje przy teście ręcznym. Cicha utrata cofnięcia z drugiego telefonu nadal czeka na osobną decyzję.
- **Etap 4 (`testing-server-boundary`)**:
  - **Walidacja na serwerze była już szczelna.** Trasa logu odtwarza dziennik według formatu zapisanego przy meczu, a klient używa tych samych funkcji. Testy tras (pary odrzucony/przyjęty dla gema bez przewag, tie-breaków i super tie-breaka, granice parsowania, notatki, obserwacje, cel innego gracza) nie znalazły rozjazdu z regułami. Celowe zepsucie przewag w `log.ts` i mapowania 23503 w trasie obserwacji dało czerwone testy.
  - **Luka zapisu `events` zostaje otwarta.** `authenticated` ma `update (events, revision)` na `matches`, a baza nie sprawdza treści zdarzeń. Właściciel może więc przez Data API zapisać niemożliwy dziennik własnego meczu z pominięciem `replayMatch`; strony wykrywają to przy odczycie. Zaakceptowane na razie. Poprawka (zapis przez funkcję albo walidacja w bazie) wymaga osobnej zmiany z migracją. Testu utrwalającego dzisiejsze zachowanie celowo nie ma.
  - **Data API sprawdza teraz każdą politykę.** Wcześniej smoke szedł tylko przez trasy, a trasy najpierw odczytują mecz, więc 5 polityk nie było nigdy wykonywanych: `select` na `match_notes`, `match_observations` i `player_goals`, `update` na `matches`, `insert` na `match_observations`. Smoke pobiera tokeny z GoTrue i potrzebuje `SUPABASE_URL` i `SUPABASE_KEY` z `.env` w trybie pełnym. Tryb produkcyjny ich nie wymaga. Poluzowanie polityki `select` na `match_notes` dało czerwony smoke.
  - **Obserwacja poza zakresem.** Trasy formularzy wywołują `request.formData()` bez `try`, więc treść, która nie jest formularzem, prawdopodobnie daje 500 zamiast 4xx. Stanu meczu to nie zmienia.
- **Etap 5 (`testing-quality-gates`)**:
  - **Bramka migracji.** `scripts/check-migrations.mjs` porównuje wersje z `supabase/migrations/` z bazą (`supabase migration list --db-url … --output-format json`) i sonduje Data API kluczem anon (`401 42501` dla każdej tabeli z migracji). W `deploy` łączy się rolą `migrations_reader` przez Session pooler, z samym `select` na `supabase_migrations.schema_migrations`.
  - **JSON z CLI tylko z flagą.** Bez `--output-format json` CLI Supabase wypisuje tabelę, a JSON tylko wtedy, gdy wykryje agenta AI w środowisku (`AI_AGENT`, `CLAUDECODE`). W sesji agenta bramka przechodziła, w CI padła na parsowaniu. Zachowania narzędzi sprawdzonego w sesji agenta nie traktuj jako dowodu dla CI: odtwórz je bez tych zmiennych (`env -u CLAUDECODE -u AI_AGENT …`).
  - **Czego sonda nie widzi.** Sonda anon wykrywa brak tabeli i brak `public` w Exposed schemas (`PGRST205`, `PGRST002`), ale nie uprawnienia `authenticated`, polityki RLS ani zgodność kolumn. Te sprawdza smoke na lokalnym stosie.
  - **Hooki.** Po edycji pliku w `src/` agent dostaje `vitest related`, na koniec tury `vitest run`, `astro check` i ESLint całego projektu (około 36 s, tura bez zmian od zielonego przebiegu jest pomijana). ESLint pod Node 26 na Windows czasem kończy się segfaultem, więc hook ponawia awarię raz i zgłasza drugą jako `crashed`.
  - **Poprawki po przeglądzie (`migration-gate-fixes`).** Wersja w bazie nieznana repo daje `WARN` i nie blokuje wdrożenia, bo baza przed kodem to commit cofający migrację albo okno między `db push` a merge. `create table` bez schematu kończy się `FAIL` z nazwą pliku, bo inaczej tabela po cichu wypadała z sondy; tabela w innym schemacie niż `public` jest pomijana z `INFO`.

## 7. What We Deliberately Don't Test

- **Wygląd ekranów: testy wizualne i snapshoty** — zmieniają się przy każdej poprawce układu i nie wykrywają błędów wyniku ani synchronizacji. Re-evaluate if zepsuty układ ekranu meczu uniemożliwi zapis punktów. (Source: Phase 2 interview Q5.)
- **Czas reakcji poniżej 200 ms** — zapis lokalny w telefonie spełnia wymaganie, a test wydajności nie dałby taniego sygnału; sprawdzane ręcznie na telefonie. Re-evaluate if pojawią się zgłoszenia opóźnień. (Source: challenger pass, PRD NFR.)

## 8. Freshness Ledger

- Strategy (§1–§5) last reviewed: 2026-12-04 (bramki etapu 5)
- Stack versions last verified: 2026-12-02
- AI-native tool references last verified: 2026-12-01

Refresh (`/10x-test-plan --refresh`) when:

- a new top-3 risk surfaces from the roadmap or archive,
- a recommended tool's `checked:` date is older than three months,
- the project's tech stack changes (new framework, new test runner),
- §7 negative-space no longer matches what the team believes.
