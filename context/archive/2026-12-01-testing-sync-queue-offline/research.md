---
date: 2026-12-01T12:18:27+01:00
researcher: Claude (Opus 5.5)
git_commit: e890444241282eac429270dae80233fe6da5b191
branch: main
repository: app_tennis
topic: "Etap 2 planu testów: kolejka synchronizacji bez sieci (ryzyko #2) oraz odłożony test undo() w trakcie wysyłki"
tags: [research, testing, sync-queue, offline, useMatchLog, useMatchNotes, match-sync, log-endpoint, vitest-environment]
status: complete
last_updated: 2026-12-01
last_updated_by: Claude (Opus 5.5)
---

# Research: kolejka synchronizacji bez sieci (etap 2 planu testów)

**Date**: 2026-12-01T12:18:27+01:00
**Researcher**: Claude (Opus 5.5)
**Git Commit**: e890444241282eac429270dae80233fe6da5b191
**Branch**: main
**Repository**: app_tennis

## Research Question

Ugruntować etap 2 z `context/foundation/test-plan.md` („Kolejka synchronizacji bez sieci”, ryzyko #2, testy integracyjne):

- Gdzie kolejka trzyma wpisy.
- Jakie są reguły ponawiania i usuwania dla każdej klasy odpowiedzi.
- Jak serwer rozpoznaje duplikaty.
- Jakiego środowiska potrzebuje Vitest.

Zweryfikować, a nie przyjąć wprost, wskazówkę z §2: „każdy punkt zapisany bez sieci trafia na serwer dokładnie raz; błąd przejściowy nie usuwa wpisu; odrzucenie trwałe zostawia ślad”.

Dodatkowo z etapu 1 przechodzi test: `useMatchLog.undo()` usuwa dokładnie ostatnią akcję, także gdy trwa wysyłka.

## Summary

1. **Punkty nie siedzą w kolejce wpisów, tylko w migawce całego dziennika.**
   - Telefon trzyma jeden klucz `match-log:<matchId>` z `{version, actions, baseRevision, pending}` (`src/lib/services/match-sync.ts:4-9`, `:29-31`).
   - Każda synchronizacja wysyła `PUT` z **całym** dziennikiem i `base_revision` (`src/components/hooks/useMatchLog.ts:112-120`).
   - Serwer podmienia `matches.events` warunkowo na rewizji (`src/pages/api/matches/[id]/log.ts:96-103`).
   - W efekcie „dublowanie punktu” w sensie podwójnego dopisania jest dla punktów strukturalnie niemożliwe. Jest możliwe dla notatek i obserwacji, które idą kolejką wpisów (patrz niżej).
   - Ryzyko #2 dla punktów sprowadza się do trzech pytań:
     - (a) czy dziennik na serwerze kończy się równy dziennikowi na telefonie;
     - (b) ile zapisów (podbić `revision`) wykonał serwer;
     - (c) czy kopia na telefonie znika tylko po potwierdzonym zapisie dokładnie tej treści.
2. **Duplikaty i utracone odpowiedzi rozpoznaje serwer** (`log.ts:111-167`).
   - Gdy CAS na `revision` nie trafi, serwer czyta ponownie i rozpatruje trzy przypadki:
     - `sameActions` → 200 z bieżącą rewizją, **bez nowego zapisu** (`:128-130`);
     - `extendsActions` → jeden zapis rozszerzenia (`:133-147`);
     - w pozostałych przypadkach → 409 z dziennikiem serwera (`:167`).
   - Dlatego w teście liczba zapisów po stronie serwera to obserwowalna miara „dokładnie raz”, a nie końcowy status.
3. **Klasy odpowiedzi kolejki punktów** (`interpretSyncResponse`, `match-sync.ts:89-121`, oraz switch w `useMatchLog.ts:154-198`):
   - błąd sieci lub timeout, 5xx (w tym 503 `auth_unavailable`) i 200 bez poprawnej rewizji → ponowienie z backoffem;
   - 3xx i 401 → zatrzymanie jako `unauthorized`;
   - 409 z treścią → konflikt;
   - **każde inne 4xx, w tym 403 bez kodu, 408 i 429** → `rejected` i zatrzymanie.
   - W żadnej z tych gałęzi kopia na telefonie nie jest usuwana. Robi to wyłącznie gałąź `saved` przy niezmienionym dzienniku (`useMatchLog.ts:158-160`).
   - Wskazówka „błąd przejściowy nie usuwa wpisu” jest dla punktów spełniona. Natomiast 408, 429 i obce 403 są traktowane jak trwałe i zatrzymują synchronizację do następnej akcji albo przeładowania. To otwarte F5 z archiwum (szczegóły niżej).
4. **„Ślad odrzucenia” dla punktów to zatrzymana kopia `pending: true` na telefonie i status „Serwer odrzucił zapis (…)”** (`MatchRecorder.tsx:45`).
   - `log.ts` nie loguje odpowiedzi 4xx. Loguje wyłącznie ścieżki 500 przez `saveFailed` (`log.ts:29-33`).
   - Kolejka notatek ma inną, jawną regułę. Usuwa wpis tylko przy znanych kodach `NOTES_REJECTION_CODES` i zapisuje go w `match-notes:<id>:rejected`. Serwer loguje `console.warn` (archiwum `2026-11-26-notes-queue-drops-on-any-4xx`).
5. **Teza „końcowe 200 znaczy, że nic nie zginęło” jest w kodzie częściowo obroniona i są w niej znane szczeliny do przetestowania:**
   - 200 bez rewizji → ponowienie (`match-sync.ts:98-102`);
   - 200 dla starszej wersji dziennika, gdy w trakcie wysyłki doszła akcja lub cofnięcie → kopia zostaje `pending` i idzie ponowna wysyłka (`useMatchLog.ts:157-169`);
   - utracona odpowiedź po zapisie, a potem undo → serwer odpowiada **409 konflikt**, a nie 200, bo krótszy dziennik nie rozszerza zapisanego (`log.ts:133`, `:167`). Wniosek z analizy kodu: punkty nie giną po cichu, ale użytkownik dostaje fałszywy konflikt.
6. **Środowisko testu:**
   - Vitest 5.1.0 działa w `environment: "node"` (`vitest.config.ts:13`), a w Node 26 nie ma używalnego `localStorage`.
   - Nie ma zainstalowanego jsdom, happy-dom, `@testing-library/react` ani msw.
   - Silnik kolejki (`createMatchLogStore`, `useMatchLog.ts:38-330`; analogicznie `createMatchNotesStore` w `useMatchNotes.ts`) to zwykłe domknięcie niezależne od Reacta, ale **nieeksportowane**. Potrzebuje `window`, `document` i `localStorage`.
   - Najtańsza droga to doinstalowanie środowiska DOM i ustawienie go docblockiem `// @vitest-environment <env>` w pliku `*.test.ts`. Do tego albo eksport fabryki store'u, albo `renderHook`.

## Detailed Findings

### Gdzie kolejka punktów trzyma dane i kiedy je usuwa

- Klucz: `match-log:<matchId>` (`match-sync.ts:29-31`). Wartość: `StoredMatchLog` (`match-sync.ts:4-9`).
- `persist()` pisze do `localStorage` przed aktualizacją ekranu. Błąd zapisu daje lokalny status błędu, a nie utratę stanu w pamięci (`useMatchLog.ts:77-88`).
- `dropLocalCopy()` to jedyne `removeItem` (`useMatchLog.ts:90-100`). Wywołuje je wyłącznie gałąź `saved`, gdy `sameActions(log.actions, sent.actions)` (`:155-160`).
- Przy starcie lokalna kopia `pending` wygrywa nawet z nowszą rewizją serwera (`chooseInitialLog`, `match-sync.ts:77-82`). Ewentualna rozbieżność ujawnia się wtedy jako 409 przy pierwszej synchronizacji.
- Ślady poboczne:
  - `match-log:<id>:corrupt`, gdy kopii nie dało się sparsować (`useMatchLog.ts:250-259`);
  - `match-log:<id>:discarded`, gdy użytkownik wybrał wersję serwera w konflikcie (`useMatchLog.ts:302-308`).

### Reguły ponawiania i zatrzymania (kolejka punktów)

| Odpowiedź                                                                    | Wynik `interpretSyncResponse`                      | Co robi store                                                                                                                                    | Kopia na telefonie                |
| ---------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------- |
| wyjątek `fetch` lub timeout 10 s (`useMatchLog.ts:118`, `:121-125`)          | `retry network_error` (`match-sync.ts:90-92`)      | status `waiting`, timer `retryDelayMs(attempt)` 1 s → 30 s (`useMatchLog.ts:188-197`, `match-sync.ts:124-127`)                                   | zostaje `pending`                 |
| `opaqueredirect` lub 3xx (`useMatchLog.ts:126`)                              | `unauthorized` (`match-sync.ts:94-96`)             | `stopped = true` (`useMatchLog.ts:178-182`)                                                                                                      | zostaje                           |
| 200 z `revision`                                                             | `saved`                                            | przy niezmienionym dzienniku `dropLocalCopy`; inaczej `persist(pending)` i natychmiastowa ponowna wysyłka (`useMatchLog.ts:155-170`)             | usunięta tylko przy niezmienionym |
| 200 bez `revision`                                                           | `retry invalid_response` (`match-sync.ts:98-102`)  | backoff                                                                                                                                          | zostaje                           |
| 409 z `error: "conflict"` i poprawnymi `events`                              | `conflict`                                         | `stopped`, czeka na wybór; `keepServer` zapisuje `:discarded`, `keepMine` przebudowuje na rewizji serwera (`useMatchLog.ts:172-177`, `:298-328`) | zostaje                           |
| 409 bez treści                                                               | `retry invalid_response` (`match-sync.ts:110-111`) | backoff                                                                                                                                          | zostaje                           |
| 401                                                                          | `unauthorized` (`match-sync.ts:113-115`)           | `stopped`                                                                                                                                        | zostaje                           |
| pozostałe 4xx, np. 400, 403, 404, 408, 413, 429                              | `rejected` (`match-sync.ts:116-119`)               | `stopped`, status „Serwer odrzucił zapis”                                                                                                        | zostaje                           |
| ≥ 500, w tym 503 `auth_unavailable` z middleware (`src/middleware.ts:13-17`) | `retry <body.error>` (`match-sync.ts:120`)         | backoff, status „Błąd zapisu (…), ponawiam”                                                                                                      | zostaje                           |

**Wznawianie.** Każda nowa akcja (`record`/`undo`) zeruje `stopped` i `attempt` (`useMatchLog.ts:211-223`). Zdarzenie `online` i powrót widoczności wywołują `sync()` (`:201-209`, `:266-267`). `sync()` nic nie robi przy `stopped` (`:140`), więc `online` nie wznawia kolejki po `rejected` ani po `unauthorized`. Wznawia ją dopiero akcja albo przeładowanie (start z kopią `pending`).

**Test jednostkowy utrwala obecne zachowanie 4xx.** `match-sync.test.ts:122-135` asercjami ustala, że 400, 404 i 413 oraz 403 i 415 bez kodu dają `rejected`.

- Testy nie obejmują 408 ani 429. Zachowanie `rejected` dla nich wynika wyłącznie z zakresu `status >= 400 && status < 500` w `match-sync.ts:117`.
- Zmiana reguły 4xx zmienia wymaganie, więc nie można jej wprowadzić jako „poprawki testu” bez decyzji. Patrz Open Questions.

### Rozpoznawanie duplikatów po stronie serwera (punkty)

Cała ścieżka `PUT /api/matches/[id]/log`:

1. Walidacja `matchId`, rozmiaru i treści przez `astro/zod`. Odrzucenia dostają 404 lub 413 (`log.ts:37-46`) albo 400 (`:48-64`).
2. Odczyt meczu pod RLS: brak meczu → 404 `match_not_found` (`:72-83`).
3. `replayMatch`: dziennik niemożliwy w formacie meczu → 400 z kodem błędu (`:88-94`).
4. CAS `update … eq("revision", baseRevision)` (`:96-109`). Trafienie → 200 z `baseRevision + 1`.
5. Chybienie → ponowny odczyt (`:111-127`):
   - ten sam dziennik → 200 z rewizją bieżącą, **bez zapisu** (`:128-130`);
   - dziennik rozszerza zapisany → drugi CAS na rewizji bieżącej (`:133-147`); przegrany wyścig → 409 z najnowszym dziennikiem (`:148-165`);
   - w pozostałych przypadkach → 409 (`:167`).

Wnioski dla testu:

- Powtórzone wysłanie tej samej treści po utraconej odpowiedzi daje **jeden** zapis.
- Akcje dopisane w trakcie zgubionej odpowiedzi dają **dwa** zapisy, a końcowy dziennik jest równy telefonowi.
- Undo po utraconej odpowiedzi daje 409. Wynika to z warunku `extendsActions` (`src/lib/services/scoring.ts:337-340`): krótszy dziennik nie spełnia `stored.length <= sent.length`.

### Odłożony test undo() podczas wysyłki (z etapu 1)

Przebieg sprawdzonej ścieżki:

1. `record` → `changeActions` → `sync()` ustawia `inFlight` i wysyła migawkę `sent` (`useMatchLog.ts:139-147`).
2. `undo()` w trakcie wysyłki zapisuje `log.actions.slice(0, -1)` jako `pending` (`:291-296`, `:215`).
3. Wywołane `sync()` wraca od razu, bo `inFlight` (`:140`).
4. Po 200 `sameActions(log.actions, sent.actions)` jest fałszywe, więc kopia zostaje `pending` z nową rewizją. Natychmiast idzie wysyłka krótszego dziennika (`:157-169`). Serwer przyjmuje ją przez CAS, bo `base_revision` = zapisana rewizja.

Oczekiwany stan końcowy:

- na serwerze dziennik bez cofniętej akcji;
- 2 zapisy;
- `localStorage` bez klucza `match-log:<id>`;
- status `saved`.

Wariant z utraconą odpowiedzią na pierwszą wysyłkę (wyjątek `fetch` po zapisie po stronie serwera) prowadzi do 409 i stanu `conflict` (`log.ts:133`, `:167`). To ścieżka brzegowa do zapisania w teście. Pytanie produktowe brzmi, czy to akceptowalne.

Wynik ze stopką `generation`: `stop()`/`start()` (np. podwójny efekt StrictMode lub ponowne zamontowanie) podbija `generation`, więc odpowiedź starej wysyłki jest ignorowana (`useMatchLog.ts:144-150`, `:235-237`, `:275-281`). Nowy `start()` wysyła ponownie. Dwie równoległe wysyłki tej samej treści kończą się na serwerze jednym zapisem (krok 5, „ten sam dziennik”).

### Kolejka notatek i obserwacji (rodzeństwo, ten sam moduł ryzyka)

Ustalenia potwierdzone przez worker na pełnym odczycie plików.

- Kolejka FIFO operacji `put`/`delete` w `match-notes:<matchId>`, kształt `{version:1, queue}` (`src/lib/services/match-notes.ts:46-53`). Klucz znika przy pustej kolejce (`useMatchNotes.ts:107-113`). Wysyłana jest zawsze tylko głowa kolejki (`useMatchNotes.ts:174-183`).
- Reguły (`interpretNotesResponse`, `match-notes.ts:220-249`):
  - 200/204 → usunięcie wpisu;
  - 3xx/401 → `unauthorized` i zatrzymanie;
  - 408/429 → ponowienie;
  - 4xx z kodem z `NOTES_REJECTION_CODES` (`match-notes.ts:199-207`) → usunięcie wpisu, `console.error`, zapis w `:rejected` (najnowsze 50; `useMatchNotes.ts:200-211`, `match-notes.ts:252-269`);
  - inne 4xx → ponowienie bez limitu, jedno `console.error`;
  - 5xx → ponowienie.
- Duplikaty:
  - id generuje telefon (`crypto.randomUUID()`, `useMatchNotes.ts:327`, `:342`);
  - kolumna `id uuid primary key` bez wartości domyślnej (`supabase/migrations/20261125120000_create_match_observations_and_notes.sql:8-10`, `:25`);
  - trasa `PUT` traktuje 23505 jako 200 (`src/pages/api/matches/[id]/notes/[noteId].ts:82-89`, `observations/[observationId].ts:91-100`);
  - `DELETE` jest idempotentne i zwraca 204 także dla brakującego wiersza.
- Szczelina z odczytu kodu: przy 23505 trasa zwraca 200 bez porównania treści, więc ponowienie z inną treścią pod tym samym id też dostaje 200. Dla UUIDv4 z telefonu to scenariusz teoretyczny.

### Środowisko testów

- `vitest.config.ts:11-14`: `include: ["src/**/*.test.ts"]`, `environment: "node"`.
- Node 26.13.0 bez flagi `--localstorage-file` nie ma `localStorage` (sprawdzone przez worker).
- Vitest 5.1.0 ma jsdom i happy-dom jako opcjonalne peery (`node_modules/vitest/package.json:127-128`, `:159-164`). Żaden nie jest zainstalowany.
- Docblock `@vitest-environment <nazwa>` jest obsługiwany (`node_modules/vitest/dist/chunks/index.Di8au7q4.js:620-621`).
- Alternatywą są `test.projects`.
- Fetch można podstawić przez `vi.stubGlobal("fetch", …)`. Dla gałęzi 3xx wystarczy `new Response(null, { status: 302 })`, bo `useMatchLog.ts:126` sprawdza też zakres statusu.
- `AbortSignal.timeout` jest w Node 26 globalny. Timer ponowień (`setTimeout`) da się sterować `vi.useFakeTimers()`.
- **Fabryki store'ów są prywatne.** Do wyboru:
  - (a) eksport `createMatchLogStore`/`createMatchNotesStore`, np. przeniesienie do modułu poza `src/lib/services`, bo store dotyka `window` i `document`, a CLAUDE.md trzyma `services` jako czyste funkcje domenowe;
  - (b) `renderHook` z `@testing-library/react`, wtedy dochodzi zależność.
  - Obie drogi zostawiają kolejkę prawdziwą i podstawiają tylko `fetch`.
- **Strona serwera w teście.** Do wyboru:
  - (i) wierny fake w pamięci, który implementuje kontrakt `log.ts` i używa prawdziwych `sameActions`/`extendsActions`/`replayMatch` oraz liczy zapisy;
  - (ii) wywołanie prawdziwego `PUT` z `log.ts` z `vi.mock("@/lib/supabase")`, bo `@/lib/supabase` importuje `astro:env/server`, którego Vitest nie rozwiąże.
  - (ii) ćwiczy prawdziwą logikę deduplikacji. Fake Supabase musi wtedy obsłużyć łańcuch `.from().select/update().eq().eq().select().maybeSingle().overrideTypes()`.
  - (i) jest tańszy, ale grozi lustrem implementacji.
- Ograniczenia narzędzi:
  - ESLint `strictTypeChecked` obejmuje testy bez wyjątków (`eslint.config.js:16-39`);
  - `astro check` typuje pliki testów (`tsconfig.json` include `**/*`);
  - nowe devDependencies muszą trafić do `package-lock.json` (CI używa `npm ci`).

### Przeładowanie bez sieci

- Grep wzorców `serviceWorker|workbox|manifest.webmanifest` w `src/`, `public/` i `astro.config.mjs` nic nie zwrócił. Aplikacja jest SSR (`output: "server"`), więc przeładowanie bez sieci nie załaduje strony meczu.
- Na poziomie integracji „przeładowanie” to nowy store (`stop()` starego i `start()` nowego) na tym samym `localStorage`. Pokrywa to `chooseInitialLog` z kopią `pending` (`match-sync.ts:77-82`).
- Prawdziwe przeładowanie w przeglądarce bez sieci to zakres etapu 3 (E2E).

## Code References

- `src/lib/services/match-sync.ts:4-9`: `StoredMatchLog`, kopia na telefonie
- `src/lib/services/match-sync.ts:77-82`: kopia `pending` wygrywa przy starcie
- `src/lib/services/match-sync.ts:89-121`: klasyfikacja odpowiedzi; `:116-119` każde inne 4xx → `rejected`
- `src/lib/services/match-sync.ts:124-127`: backoff 1 s → 30 s
- `src/components/hooks/useMatchLog.ts:38-330`: `createMatchLogStore` (nieeksportowany)
- `src/components/hooks/useMatchLog.ts:109-137`: `send`, `redirect: "manual"`, timeout 10 s
- `src/components/hooks/useMatchLog.ts:139-199`: `sync`, generacja, `inFlight`, gałęzie wyniku
- `src/components/hooks/useMatchLog.ts:211-223`: nowa akcja wznawia zatrzymaną kolejkę
- `src/components/hooks/useMatchLog.ts:291-296`: `undo()`
- `src/pages/api/matches/[id]/log.ts:96-167`: CAS na rewizji, idempotentny powtórny zapis, rozszerzenie, 409
- `src/lib/services/scoring.ts:333-340`: `sameActions`, `extendsActions`
- `src/middleware.ts:13-17`: 503 `auth_unavailable` dla `/api/*`
- `src/lib/services/match-notes.ts:199-249`: kody odrzucenia i klasyfikacja dla notatek
- `src/components/hooks/useMatchNotes.ts:190-237`: obsługa wyników kolejki notatek
- `src/lib/services/match-sync.test.ts:122-135`: obecne asercje 4xx → `rejected`
- `vitest.config.ts:11-14`: środowisko `node`, tylko `*.test.ts`

## Architecture Insights

- Obie kolejki mają ten sam układ:
  - czysta klasyfikacja odpowiedzi w `src/lib/services/*` (otestowana jednostkowo);
  - stanowy silnik jako domknięcie w hooku;
  - React tylko jako opakowanie (`useSyncExternalStore`).
  - Luka testowa leży dokładnie w silniku: kolejność `persist`, `inFlight`, `generation`, timer, wznawianie. Czyste funkcje są już pokryte (22 i 26 przypadków według workera).
- Punkty: model „cały dziennik + CAS rewizji”, idempotencja po stronie serwera przez porównanie treści. Notatki: model „kolejka operacji + id od klienta”, idempotencja przez klucz główny.
  - Test „dokładnie raz” mierzy co innego w każdym modelu. Dla punktów liczbę podbić `revision` i równość dziennika. Dla notatek liczbę wierszy o danym id.
- Reguła 4xx różni się między kolejkami. Notatki: lista dozwolonych kodów i ponawianie nieznanych. Punkty: każde 4xx poza 401 i 409 zatrzymuje wysyłkę.

## Historical Context (from prior changes)

- `context/archive/2026-11-26-notes-queue-drops-on-any-4xx/`
  - Reguła usuwania tylko przy `NOTES_REJECTION_CODES` (`plan-brief.md:22-23`, `plan.md:30-31`). Świadomie bez limitu prób (`plan.md:47`).
  - Otwarte F5: kolejka punktów nadal traktuje każde 4xx jako `rejected`, a `log.ts` nie loguje 4xx (`follow-ups/review-fixes.md:5-10`, `reviews/impl-review.md:69-81`). Kod przy `e890444` to potwierdza (`match-sync.ts:116-119`, `log.ts:29-33`).
- `context/archive/2026-11-27-auth-outage-looks-signed-out/`
  - Middleware zwraca 503 `auth_unavailable` zamiast przekierowania. Obie kolejki ponawiają 5xx bez zmian po stronie klienta (`plan.md:20`, `:32-33`). Zgodne z obecnym kodem (`middleware.ts:13-17`, `match-sync.ts:120`).
- `context/archive/2026-12-01-testing-score-and-undo/`
  - Testy hooka i kolejki odłożone do etapu 2, bo wymagają `localStorage` i podstawionego `fetch` (`plan-brief.md:26`, `plan.md:46`, `:247`).
  - Otwarte pytanie o zgłoszenie „cofnięcie nie przywróciło stanu na serwerze” (`research.md:36`, `:126`). Badanie wskazuje możliwe źródło: undo po utraconej odpowiedzi kończy się konfliktem 409, a nie zapisem krótszego dziennika. To wniosek z odczytu kodu, nie odtworzenie.

## Related Research

- `context/archive/2026-12-01-testing-score-and-undo/research.md`

## Open Questions

1. **Reguła 4xx dla punktów (decyzja produktowa, nie poprawka testu).**
   - Czy 408, 429 i obce 403 bez kodu mają ponawiać, jak w kolejce notatek? Obecny test `match-sync.test.ts:130-135` utrwala `rejected`.
   - Etap testowy może albo udokumentować obecne zachowanie (zatrzymanie, kopia zostaje, wznowienie akcją lub przeładowaniem), albo zostać poprzedzony zmianą wymagań. To kandydat na korektę §2 planu testów.
2. **Fałszywy konflikt przy undo po utraconej odpowiedzi.** Czy to akceptowalne, czy błąd do osobnej zmiany? Test powinien ten przypadek co najmniej utrwalić.
3. **Fake serwera: wierny fake w pamięci czy prawdziwy `log.ts` z zamockowanym Supabase.** Wybór należy do planu. Drugi wariant chroni przed lustrem implementacji kosztem fake'a łańcucha zapytań.
4. **Środowisko DOM: jsdom czy happy-dom, oraz eksport fabryki store'u czy `renderHook`.** Wybór należy do planu. Obie drogi wymagają nowej devDependency.
5. **Ślad odrzucenia punktów po stronie serwera.** `log.ts` nie loguje 4xx. Czy etap ma tylko to stwierdzić testem, czy dopisać log (F5)? Dopisanie to zmiana kodu, a nie test.
