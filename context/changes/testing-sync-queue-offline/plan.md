# Testy kolejki synchronizacji bez sieci (etap 2): plan implementacji

## Overview

Etap 2 z `context/foundation/test-plan.md` (ryzyko #2). Dodajemy testy integracyjne prawdziwych silników obu kolejek synchronizacji:

- punktów (`createMatchLogStore`);
- notatek i obserwacji (`createMatchNotesStore`).

Testy działają w jsdom z prawdziwym `localStorage`. Podstawiony jest wyłącznie `fetch`: router wywołuje prawdziwe handlery tras (`log.ts`, `notes/[noteId].ts`, `observations/[observationId].ts`) na fake'u Supabase w pamięci, który liczy zapisy. „Dokładnie raz” jest mierzone po stronie serwera, a nie końcowym statusem. Przy okazji czerwony test, a potem poprawka zamykają otwarte F5: kolejka punktów przestaje zatrzymywać się na 408, 429 i obcych 4xx, a `log.ts` zostawia ślad odrzucenia.

## Current State Analysis

Z `research.md`:

- **Punkty.** To migawka całego dziennika w `localStorage` pod kluczem `match-log:<id>` (`src/lib/services/match-sync.ts:4-9`, `:29-31`). Każda synchronizacja to `PUT` całego dziennika z `base_revision` (`src/components/hooks/useMatchLog.ts:109-137`). Serwer robi CAS na `revision` i rozpoznaje powtórki:
  - ten sam dziennik → 200 bez zapisu;
  - rozszerzenie → jeden zapis;
  - w pozostałych przypadkach → 409 (`src/pages/api/matches/[id]/log.ts:96-167`).
- **Usuwanie kopii punktów.** Kopia znika wyłącznie po 200 dla niezmienionego dziennika (`useMatchLog.ts:155-160`). Klasyfikacja odpowiedzi: `interpretSyncResponse` (`match-sync.ts:89-121`). Każde 4xx poza 401 i 409 daje `rejected` i zatrzymanie (`:116-119`), także 408, 429 i obce 403 (F5 z `context/archive/2026-11-26-notes-queue-drops-on-any-4xx/follow-ups/review-fixes.md`). `log.ts` nie loguje 4xx (`log.ts:29-33`).
- **Notatki i obserwacje.** To kolejka FIFO operacji w `match-notes:<id>`. Id pochodzi od klienta, a 23505 jest traktowane jako 200 (`src/pages/api/matches/[id]/notes/[noteId].ts:82-89`, `observations/[observationId].ts:91-100`). Reguła 4xx opiera się na liście `NOTES_REJECTION_CODES` (`src/lib/services/match-notes.ts:199-249`). Wpis odrzucony trafia do `:rejected`.
- **Silniki są prywatne.** `createMatchLogStore` (`useMatchLog.ts:38-330`) i `createMatchNotesStore` (`useMatchNotes.ts:60-350`) nie są eksportowane. Potrzebują `window`, `document` i `localStorage`.
- **Środowisko testów.** Vitest 5.1.0 działa w `environment: "node"` (`vitest.config.ts:13`). Nie ma jsdom ani happy-dom. Czyste funkcje obu kolejek mają testy jednostkowe (`match-sync.test.ts`, `match-notes.test.ts`). Silniki nie mają żadnych testów.

## Desired End State

- `npm test` uruchamia testy integracyjne obu kolejek w jsdom. Każdy scenariusz z §2 ryzyka #2 ma test, który sprawdza trzy rzeczy:
  - stan serwera (dziennik lub wiersze);
  - liczbę zapisów;
  - stan `localStorage`.
- 408, 429 i 4xx bez znanego kodu trasy nie zatrzymują kolejki punktów. Kolejka ponawia, a kopia zostaje. Znany kod trasy zatrzymuje wysyłkę i zostawia kopię. `log.ts` loguje każde odrzucenie 4xx przez `console.warn`.
- Test `undo()` w trakcie wysyłki (przeniesiony z etapu 1) jest zielony. Przebieg „undo po utraconej odpowiedzi → 409” jest utrwalony testem.
- `test-plan.md` §6.2 opisuje, jak dodać test kolejki. §6.6 ma notatkę z etapu, a §4 wskazuje jsdom.

Weryfikacja: `npm test`, `npm run lint`, `npx astro check`, `npm run build`. Do tego celowe psucie wybranych reguł daje czerwony test (Phase 2 i 4).

### Key Discoveries:

- Przy chybionym CAS serwer czyta wiersz ponownie i porównuje treść. Powtórzenie bez zmian nie podbija `revision` (`log.ts:128-130`), więc „licznik UPDATE-ów” w fake'u DB jest właściwą miarą dublowania.
- `replayMatch` zwraca kody `action_after_match_end` i `invalid_game_score` (`src/lib/services/scoring.ts:91`). Trafiają one do odpowiedzi 400 `log.ts:93`, więc muszą być na liście kodów odrzucenia punktów.
- Wzorzec do powtórzenia: `NOTES_REJECTION_CODES` + typ `NotesRejectionCode` używany przez helper `rejected()` w trasach notatek (`notes/[noteId].ts:25-37`), dzięki czemu listy nie rozjeżdżają się.
- `sync()` nic nie robi przy `stopped` (`useMatchLog.ts:140`), więc zdarzenie `online` nie wznawia kolejki po `rejected`.
- `stop()`/`start()` podbija `generation`, a odpowiedź starej wysyłki jest ignorowana (`useMatchLog.ts:144-150`).

## What We're NOT Doing

- **Naprawa fałszywego 409 przy undo po utraconej odpowiedzi.** Tylko test utrwalający. Poprawka wymaga zmiany protokołu i idzie do osobnej zmiany.
- **Testy warstwy React** (`useSyncExternalStore`, `useEffect`, podwójny efekt StrictMode przez prawdziwy render). Podwójny start symulujemy wywołaniem `stop()`/`start()` na store.
- **Prawdziwe przeładowanie przeglądarki bez sieci i brak service workera.** To etap 3 (E2E).
- **Testy middleware.** 503 `auth_unavailable` jest symulowane odpowiedzią routera. `authDecision` ma już testy jednostkowe.
- **Limit prób albo pauza dla ponawianych 4xx.** Świadoma decyzja z archiwum `2026-11-26` obowiązuje teraz także dla punktów.
- **Zmiana zachowania kolejki notatek.** Testujemy obecne reguły.
- **Usuwanie kopii punktów przy znanym kodzie odrzucenia.** Kopia zostaje, bo jej usunięcie skasowałoby cały dziennik.

## Implementation Approach

Najpierw harness i czysty refaktor bez zmiany zachowania. Następnie testy, które powinny być zielone na obecnym kodzie (Phase 2 i 4). Każdy z nich sprawdzamy jednorazowym celowym zepsuciem reguły, żeby nie był tautologiczny. Jedyna zmiana zachowania (Phase 3) idzie zgodnie z zasadą z CLAUDE.md: najpierw czerwony test, potem poprawka. Zmiana asercji w `match-sync.test.ts` dla 403 i 415 jest dozwolona, bo zmieniło się wymaganie (decyzja planu). Dokumentacja na końcu.

## Critical Implementation Details

- **Importy w Vitest.** `log.ts` i trasy notatek importują `createClient` z `@/lib/supabase`, a ten importuje `astro:env/server`, którego Vitest nie rozwiąże. Test musi zastąpić moduł przez `vi.mock("@/lib/supabase", factory)` bez ładowania oryginału. Należy też potwierdzić w Phase 1, że `astro/zod` importuje się w Vitest. Jeśli nie, zatrzymaj się i zgłoś to przed obchodzeniem.
- **Timery i mikrozadania.** Store wysyła żądanie z `void sync()` i ponawia przez `setTimeout`. Testy używają `vi.useFakeTimers()` i jednego pomocnika „dokończ wszystko”, który przewija timery i opróżnia kolejkę promise'ów, np. `vi.runAllTimersAsync()`. Inaczej asercje trafią w stan pośredni. Przy ponawianiu bez końca (obce 4xx) pomocnik przewija o skończony czas, a nie „wszystkie timery”.
- **Utracona odpowiedź.** Router wywołuje prawdziwy handler, czyli zapis po stronie serwera się wykonuje, a potem rzuca wyjątek zamiast zwrócić `Response`. Właśnie ten przypadek odróżnia „dokładnie raz” od „co najmniej raz”.

## Phase 1: Harness i wydzielenie silników kolejek

### Overview

Środowisko jsdom, eksportowane silniki obu kolejek, fake Supabase i router `fetch` do prawdziwych tras. Jeden zielony test szczęśliwej ścieżki dla każdej kolejki potwierdza, że harness działa. Bez zmiany zachowania aplikacji.

### Changes Required:

#### 1. Zależność jsdom

**File**: `package.json`, `package-lock.json`

**Intent**: Dodać jsdom jako devDependency, żeby testy kolejek miały prawdziwe `localStorage`, `window` i `document`. Pozostałe testy zostają w `node`.

**Contract**: `devDependencies.jsdom` w wersji zgodnej z peerem Vitest 5.1 (Vitest rozwijano na `^30`). `npm install` nie może wymagać nowego wpisu w `allowScripts`. Jeśli wymaga, odnotuj to i zatwierdź zgodnie z CLAUDE.md. `vitest.config.ts` się nie zmienia: środowisko ustawia docblock `// @vitest-environment jsdom` w każdym pliku testów kolejki.

#### 2. Wydzielenie silnika kolejki punktów

**File**: `src/components/hooks/match-log-store.ts` (nowy), `src/components/hooks/useMatchLog.ts`

**Intent**: Przenieść `createMatchLogStore` bez zmian logiki do eksportowanego modułu. Hook zostaje cienkim wrapperem, żeby test mógł sterować prawdziwym silnikiem bez Reacta.

**Contract**: `export function createMatchLogStore(matchId: string, server: ServerMatchLog)` z tym samym API co dziś (`subscribe`, `getSnapshot`, `getServerSnapshot`, `start`, `stop`, `record`, `undo`, `keepServer`, `keepMine`). Typy `MatchLogStatus*` i `MatchLogSnapshot` przechodzą do nowego modułu i są reeksportowane z `useMatchLog.ts`, więc importy w `MatchRecorder.tsx` się nie zmieniają.

#### 3. Wydzielenie silnika kolejki notatek

**File**: `src/components/hooks/match-notes-store.ts` (nowy), `src/components/hooks/useMatchNotes.ts`

**Intent**: Ten sam ruch dla `createMatchNotesStore`, bez zmian logiki.

**Contract**: `export function createMatchNotesStore(matchId: string, initial: MatchNotesState)` z dzisiejszym API (`start`, `stop`, `addObservation`, `removeObservation`, `addNote`, `removeNote`, `dismissRejected`, `subscribe`, `getSnapshot`). Typy `MatchNotes*` są reeksportowane z hooka.

#### 4. Fake Supabase w pamięci

**File**: `src/test-support/fake-supabase.ts` (nowy)

**Intent**: Klient Supabase w pamięci, który obsługuje dokładnie zapytania używane przez trzy trasy i liczy zapisy. Dzięki temu testy sprawdzają prawdziwą deduplikację tras, a nie jej kopię.

**Contract**:

- Tabele i operacje:
  - `matches`: `select(...).eq("id").maybeSingle()` oraz `update({events, revision}).eq("id").eq("revision").select("revision").maybeSingle()` z semantyką CAS;
  - `match_notes` i `match_observations`: `insert` zwraca błąd `{code: "23505"}` przy istniejącym id i `{code: "23503"}` przy brakującym meczu lub celu; `delete().eq().eq()`.
- Każdy łańcuch kończy się thenable lub `.overrideTypes()` tam, gdzie używają go trasy.
- Liczniki: `writes.matches` (udane UPDATE), `writes.match_notes` i `writes.match_observations` (udane INSERT/DELETE).
- Podgląd stanu: aktualny wiersz meczu i lista wierszy notatek i obserwacji.
- Nieobsługiwane wywołanie rzuca czytelny błąd, a nie zwraca `undefined`, żeby zmiana zapytania w trasie dawała czerwony test, a nie fałszywą zieleń.

#### 5. Router `fetch` z wstrzykiwaniem awarii

**File**: `src/test-support/sync-harness.ts` (nowy)

**Intent**: Podstawiany globalnie `fetch`, który kieruje `PUT /api/matches/:id/log`, `PUT|DELETE /api/matches/:id/notes/:noteId` i `.../observations/:observationId` do prawdziwych handlerów. Pozwala skryptować awarie per żądanie.

**Contract**:

- Wynik per żądanie (kolejka skryptów, domyślnie „przekaż do trasy”):
  - `offline` (rzuca `TypeError` bez wywołania trasy);
  - `lostResponse` (wywołuje trasę, potem rzuca);
  - `respond(status, body)` (np. 503 `{error:"auth_unavailable"}` albo obce 403 HTML, bez wywołania trasy);
  - `redirect` (`new Response(null, {status: 302})`).
- Rejestr wysłanych żądań: metoda, ścieżka, ciało.
- Minimalny `APIContext` z `params`, `request` i `cookies`.
- Pomocnik `settle(ms?)`, który przewija fake timery i opróżnia mikrozadania.
- Pomocnik `reload()`: `stop()` starego store'u i `start()` nowego na tym samym `localStorage` i stanie serwera.

#### 6. Test dymny harnessu

**File**: `src/components/hooks/match-log-store.test.ts`, `src/components/hooks/match-notes-store.test.ts` (nowe)

**Intent**: Dla każdej kolejki jeden test szczęśliwej ścieżki: akcja → `settle` → serwer ma dziennik lub wiersz, liczba zapisów wynosi 1, klucz w `localStorage` usunięty, status `saved`. Potwierdza, że harness i refaktor działają.

**Contract**: Pliki zaczynają się od `// @vitest-environment jsdom`. `describe`, `it` i `expect` są importowane z `vitest`. Mieszczą się we wzorcu `src/**/*.test.ts`.

### Success Criteria:

#### Automated Verification:

- `npm test` przechodzi, w tym dwa nowe testy dymne i wszystkie dotychczasowe testy
- `npm run lint` przechodzi bez nowych błędów
- `npx astro check` przechodzi
- `npm run build` przechodzi

#### Manual Verification:

- Na `npm run dev` zapis punktu, cofnięcie, dodanie i usunięcie notatki działają jak przed refaktorem

**Implementation Note**: Po zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przed Phase 2.

---

## Phase 2: Kolejka punktów — dokładnie raz i błędy przejściowe

### Overview

Testy integracyjne silnika punktów na obecnym kodzie. Każdy test sprawdza trzy rzeczy: dziennik na serwerze (`events`), `writes.matches` i `localStorage` (kopia `pending` albo jej brak). Status ekranu jest tylko dodatkowym sygnałem.

### Changes Required:

#### 1. Scenariusze kolejki punktów

**File**: `src/components/hooks/match-log-store.test.ts`

**Intent**: Udowodnić, że punkty zapisane bez sieci trafiają na serwer dokładnie raz, a błąd przejściowy nie usuwa kopii. Wszystkie oczekiwane wartości są literałami (dziennik, liczba zapisów), a nie wynikiem tej samej funkcji.

**Contract**: Scenariusze (zachowanie → regresja, którą łapie):

1. **Offline, potem online.** 3 punkty przy `offline` → kopia `pending` z 3 akcjami, 0 zapisów. Potem `window.dispatchEvent(new Event("online"))` → serwer ma 3 akcje, 1 zapis, kopia usunięta. Łapie: utratę kopii przy błędzie sieci albo brak wznowienia po `online`.
2. **Utracona odpowiedź, ten sam dziennik.** `lostResponse` na pierwszym PUT → po ponowieniu serwer ma dziennik, **1** zapis (nie 2), kopia usunięta. Łapie: dublowanie zapisu i teza „końcowe 200 znaczy, że nic nie zginęło”.
3. **Utracona odpowiedź, w trakcie dodany punkt.** Po ponowieniu serwer ma wszystkie akcje, 2 zapisy, kopia usunięta. Łapie: utratę punktu dodanego w trakcie wysyłki.
4. **5xx i 503 `auth_unavailable`.** Dla 500 `save_failed` i dla 503 `auth_unavailable`: kopia zostaje `pending`, status `error` z kodem, kolejne próby w odstępach backoffu (1 s, 2 s). Po przywróceniu trasy 1 zapis. Łapie: usunięcie kopii albo zatrzymanie kolejki przy błędzie przejściowym.
5. **200 bez rewizji.** Kopia zostaje, wysyłka ponowiona. Łapie: uznanie zniekształconego 200 za zapis.
6. **Przeładowanie z kopią `pending`.** Offline, 2 punkty, `reload()` przy serwerze z nowszą rewizją, ale tym samym prefiksem → nowy store startuje z kopii, po synchronizacji serwer ma rozszerzony dziennik. Wariant z rozbieżnym serwerem: konflikt, a nie nadpisanie. Łapie: start z kopii serwera i utratę punktów po przeładowaniu.
7. **Podwójny start (StrictMode / ponowne zamontowanie).** `stop()` i `start()` w trakcie wysyłki → 1 zapis, końcowy dziennik równy telefonowi. Łapie: dublowanie przy ponownym montowaniu.
8. **Konflikt.** Serwer zmieniony przez „drugi telefon” → status `conflict`, kopia zostaje. `keepServer` zapisuje `match-log:<id>:discarded` z dziennikiem telefonu. `keepMine` daje dziennik telefonu na serwerze po 1 dodatkowym zapisie. Łapie: ciche porzucenie punktów przy konflikcie.
9. **Undo w trakcie wysyłki** (przeniesione z etapu 1). `record(a)`, `record(b)`; podczas wysyłki `[a, b]` → `undo()` → końcowy dziennik serwera `[a]`, 2 zapisy, kopia usunięta, status `saved`. Dodatkowo undo bez wysyłki usuwa dokładnie ostatnią akcję. Łapie: undo, które usuwa złą akcję albo nie dociera na serwer.
10. **Undo po utraconej odpowiedzi** (test utrwalający). `lostResponse` na `[a, b]`, potem `undo()` → status `conflict` z `serverCount: 2`, kopia `[a]` zostaje, 1 zapis. Potem `keepMine` → serwer `[a]`, 2 zapisy. Komentarz w teście wskazuje, że to znane zachowanie do osobnej poprawki. Łapie: cichą utratę danych w tym przebiegu.
11. **Przekierowanie i 401.** Status `unauthorized`, kopia zostaje, `online` nie wznawia, a następna akcja wznawia. Łapie: przekierowanie odczytane jako zapis.

Po napisaniu scenariuszy 2, 3 i 9 wykonaj jednorazowe celowe zepsucie (nie commituj). Usuń warunek `sameActions` w `useMatchLog`/`match-log-store.ts:159` albo gałąź „ten sam dziennik” w `log.ts:128-130`. Odpowiedni test musi być czerwony. Wynik odnotuj w opisie commitu.

### Success Criteria:

#### Automated Verification:

- `npx vitest run src/components/hooks/match-log-store.test.ts` przechodzi ze wszystkimi 11 scenariuszami
- `npm test`, `npm run lint` i `npx astro check` przechodzą

#### Manual Verification:

- Celowe zepsucie `sameActions` w store i gałęzi „ten sam dziennik” w `log.ts` dało czerwony test

**Implementation Note**: Po zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przed Phase 3.

---

## Phase 3: Reguła 4xx dla punktów (F5)

### Overview

Zmiana wymagania: 408, 429 i 4xx bez znanego kodu trasy nie zatrzymują kolejki punktów, tylko są ponawiane jak w kolejce notatek. Znany kod trasy zatrzymuje wysyłkę i zostawia kopię. `log.ts` zostawia ślad każdego odrzucenia 4xx. Kolejność: najpierw czerwone testy, potem poprawka.

### Changes Required:

#### 1. Czerwone testy

**File**: `src/components/hooks/match-log-store.test.ts`, `src/lib/services/match-sync.test.ts`, `src/pages/api/matches/[id]/log.test.ts` (nowy, jsdom niepotrzebny)

**Intent**: Zapisać nowe wymaganie jako testy, które na obecnym kodzie są czerwone.

**Contract**:

- Integracja: obce 403 z HTML, 429 i 408 → kopia `pending`, status `error`, kolejne próby. Po przywróceniu trasy 1 zapis.
- Integracja: 400 `invalid_log` z prawdziwej trasy (dziennik spoza formatu, np. akcja po końcu meczu) → status `rejected`, kopia zostaje, 0 zapisów, następna akcja wznawia.
- Unit `interpretSyncResponse`: 408 i 429 → `retry`; 403 i 415 bez kodu → `retry` z `http_<status>`; każdy kod z listy → `rejected`. Asercje w `match-sync.test.ts:130-135` zmieniają się, bo zmieniło się wymaganie (decyzja planu, nie dopasowanie testu do kodu).
- Unit trasy `log.ts`: odpowiedź 4xx wywołuje `console.warn` z trasą, `matchId` i kodem, bez treści dziennika.

#### 2. Lista kodów odrzucenia punktów

**File**: `src/lib/services/match-sync.ts`

**Intent**: Tylko kod zwrócony przez trasę dowodzi, że dziennik jest zły. Inne 4xx to przejściowa lub obca odpowiedź i są ponawiane.

**Contract**: `export const LOG_REJECTION_CODES = ["match_not_found", "payload_too_large", "invalid_body", "invalid_log", "action_after_match_end", "invalid_game_score"] as const` oraz typ `LogRejectionCode`. Kolejność w `interpretSyncResponse`:

1. 200;
2. 409;
3. 401 → `unauthorized`;
4. 408 i 429 → `retry`;
5. 4xx z kodem z listy → `rejected`;
6. pozostałe 4xx → `retry` z `errorCode`;
7. ≥ 500 → `retry`.

Wzorzec: `interpretNotesResponse` (`match-notes.ts:220-249`).

#### 3. Ślad odrzucenia w trasie

**File**: `src/pages/api/matches/[id]/log.ts`

**Intent**: Każda odpowiedź 4xx trasy przechodzi przez helper typowany `LogRejectionCode`, który loguje `console.warn`. Dzięki temu lista kodów i trasa nie rozjeżdżają się, a odrzucenie zostawia ślad na serwerze.

**Contract**: `function rejected(context, code: LogRejectionCode, status: number)` według wzorca `notes/[noteId].ts:25-37` (route, method, matchId przycięty do 64 znaków, userId, code; bez `events`). Wynik `replayMatch` (`replay.error`) musi typować się jako `LogRejectionCode`. Odpowiedzi 409 i 500 bez zmian.

#### 4. Jednorazowy log klienta przy zablokowanej wysyłce

**File**: `src/components/hooks/match-log-store.ts`

**Intent**: Przy pierwszym ponowieniu z powodu 4xx (obce, 408, 429) jedno `console.error` z kodem, tak jak w kolejce notatek (F1 z archiwum `2026-11-26`), żeby zablokowana kolejka nie była niewidoczna.

**Contract**: Jedno logowanie na serię ponowień, zerowane po udanym zapisie lub nowej akcji. Status ekranu bez zmian („Błąd zapisu (…), ponawiam”).

### Success Criteria:

#### Automated Verification:

- Nowe testy reguły 4xx są czerwone przed poprawką
- Po poprawce testy store'u, `match-sync` i `log.ts` przechodzą
- `npm test`, `npm run lint`, `npx astro check` i `npm run build` przechodzą

#### Manual Verification:

- Override 429 w DevTools daje „ponawiam”, a po zdjęciu punkty się zapisują

**Implementation Note**: Po zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przed Phase 4.

---

## Phase 4: Kolejka notatek i obserwacji

### Overview

Testy integracyjne silnika notatek na obecnym kodzie, z prawdziwymi trasami notatek i obserwacji na fake'u Supabase. Każdy test sprawdza trzy rzeczy: wiersze na serwerze i `writes.match_notes`/`writes.match_observations`, `localStorage` (`match-notes:<id>`, `:rejected`) oraz to, co widzi ekran.

### Changes Required:

#### 1. Scenariusze kolejki notatek

**File**: `src/components/hooks/match-notes-store.test.ts`

**Intent**: Udowodnić, że notatki i obserwacje zapisane bez sieci trafiają na serwer dokładnie raz i w kolejności, błąd przejściowy nie usuwa wpisu, a odrzucenie trwałe zostawia ślad.

**Contract**: Scenariusze:

1. **Offline, potem online.** Notatka i 2 obserwacje → kolejka w `localStorage` ma 3 operacje, 0 zapisów. `online` → 3 wiersze, 3 zapisy, żądania wysłane w kolejności dodania, klucz usunięty. Łapie: utratę lub zmianę kolejności.
2. **Utracona odpowiedź PUT.** `lostResponse` → po ponowieniu 1 wiersz (23505 → 200), wpis zdjęty z kolejki. Łapie: dublowanie wiersza i pozostawienie wpisu na zawsze.
3. **5xx, 503 `auth_unavailable`, 408 i 429.** Wpis zostaje, status `error`, ponowienia. Po przywróceniu 1 wiersz. Łapie: usunięcie wpisu przy błędzie przejściowym.
4. **Obce 4xx** (403 HTML, 404 bez kodu). Wpis zostaje, ponowienia, jedno `console.error`. Łapie: regresję poprawki z `2026-11-26`.
5. **Znany kod odrzucenia** (np. obserwacja dla nieistniejącego celu → 404 `goal_not_found` z prawdziwej trasy). Wpis zdjęty z kolejki i z ekranu, wpis w `match-notes:<id>:rejected` z kodem, 0 wierszy. Łapie: ciche usunięcie bez śladu.
6. **Dodanie i usunięcie przed wysyłką.** Offline, dodanie i usunięcie notatki → para kasuje się, 0 żądań. Wariant: po `lostResponse` na PUT dodaj DELETE, potem `reload()` → serwer kończy bez wiersza (`sentIds` z odczytu kopii). Łapie: osierocony wiersz na serwerze.
7. **Przeładowanie z kolejką.** Offline, 2 operacje, `reload()` → nowy store czyta kolejkę, po `online` 2 wiersze. Łapie: utratę kolejki po przeładowaniu.

Po napisaniu wykonaj jednorazowe celowe zepsucie (nie commituj). Usuń obsługę 23505 w `notes/[noteId].ts:87-89` albo odwróć regułę `retry`/`rejected` dla obcych 4xx. Odpowiedni test musi być czerwony.

### Success Criteria:

#### Automated Verification:

- `npx vitest run src/components/hooks/match-notes-store.test.ts` przechodzi ze wszystkimi 7 scenariuszami
- `npm test`, `npm run lint` i `npx astro check` przechodzą

#### Manual Verification:

- Celowe zepsucie obsługi 23505 lub reguły obcych 4xx dało czerwony test

**Implementation Note**: Po zielonej weryfikacji automatycznej zatrzymaj się na ręczne potwierdzenie przed Phase 5.

---

## Phase 5: Dokumentacja wzorca

### Overview

Utrwalenie wzorca testu kolejki w planie testów i CLAUDE.md, żeby kolejne testy powstawały tak samo.

### Changes Required:

#### 1. Plan testów

**File**: `context/foundation/test-plan.md`

**Intent**: Zamienić „TBD” w §6.2 na przepis i dopisać lekcję etapu.

**Contract**:

- §6.2 „Adding an integration test for the sync queue”:
  - lokalizacja `src/components/hooks/<kolejka>-store.test.ts` z docblockiem jsdom;
  - harness `src/test-support/`;
  - fake Supabase rozszerzany o nowe zapytania trasy;
  - asercje zawsze na trzech warstwach (serwer, liczba zapisów, `localStorage`);
  - skrypty awarii (`offline`, `lostResponse`, `respond`);
  - celowe zepsucie jako dowód, że test nie jest tautologią;
  - wzorcowy test i polecenie uruchomienia.
- §6.6: 2–3 linie o etapie 2 (fałszywy 409 przy undo po utraconej odpowiedzi, F5 zamknięte).
- §4: wiersz „integration w przeglądarce (kolejka)” → jsdom z wersją.
- §3: status etapu 2 aktualizuje orkiestrator.

#### 2. CLAUDE.md

**File**: `CLAUDE.md`

**Intent**: Jedna linia w „Polecenia” lub „Konwencje”: testy kolejek leżą w `src/components/hooks/*-store.test.ts` i włączają jsdom docblockiem, a harness jest w `src/test-support/`.

**Contract**: Sekcja poza blokiem zarządzanym przez 10x-cli.

### Success Criteria:

#### Automated Verification:

- `npm run format` nie zmienia plików `.md`

#### Manual Verification:

- §6.2 da się wykonać jako przepis bez zaglądania do historii zmiany

---

## Testing Strategy

### Unit Tests:

- `interpretSyncResponse` dla nowej reguły 4xx (Phase 3)
- `log.ts`: `console.warn` przy odrzuceniu 4xx (Phase 3)

### Integration Tests:

- 11 scenariuszy kolejki punktów (Phase 2) i 3 nowe (Phase 3)
- 7 scenariuszy kolejki notatek (Phase 4)
- Wszystkie na prawdziwych handlerach tras i prawdziwym `localStorage`, z asercją liczby zapisów

### Manual Testing Steps:

1. Po Phase 1: zapis i cofanie punktów oraz notatki działają na `npm run dev`
2. Po Phase 3: override 429 w DevTools daje „ponawiam”, a nie „Serwer odrzucił zapis”
3. Celowe zepsucia w Phase 2 i 4 dają czerwone testy

## Performance Considerations

jsdom wydłuża start plików testów kolejki. Docblock ogranicza go do tych plików. Fake timery utrzymują czas testów niezależnym od backoffu (do 30 s).

## Migration Notes

Brak migracji bazy. Phase 3 zmienia zachowanie klienta dla 408, 429 i obcych 4xx. Kopie na telefonach zatrzymane wcześniej jako `rejected` wznawiają się przy przeładowaniu lub następnej akcji, bez działań po stronie użytkownika.

## References

- Research: `context/changes/testing-sync-queue-offline/research.md`
- Test plan: `context/foundation/test-plan.md` §2 (ryzyko #2), §6
- Wzorzec reguły 4xx: `src/lib/services/match-notes.ts:197-249`, `src/pages/api/matches/[id]/notes/[noteId].ts:25-37`
- Archiwum: `context/archive/2026-11-26-notes-queue-drops-on-any-4xx/`, `context/archive/2026-11-27-auth-outage-looks-signed-out/`, `context/archive/2026-12-01-testing-score-and-undo/`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Harness i wydzielenie silników kolejek

#### Automated

- [x] 1.1 `npm test` przechodzi, w tym dwa nowe testy dymne i wszystkie dotychczasowe testy — f79fe76
- [x] 1.2 `npm run lint` przechodzi bez nowych błędów — f79fe76
- [x] 1.3 `npx astro check` przechodzi — f79fe76
- [x] 1.4 `npm run build` przechodzi — f79fe76

#### Manual

- [x] 1.5 Na `npm run dev` zapis punktu, cofnięcie, dodanie i usunięcie notatki działają jak przed refaktorem — f79fe76

### Phase 2: Kolejka punktów — dokładnie raz i błędy przejściowe

#### Automated

- [x] 2.1 `npx vitest run src/components/hooks/match-log-store.test.ts` przechodzi ze wszystkimi 11 scenariuszami — 401d12b
- [x] 2.2 `npm test`, `npm run lint` i `npx astro check` przechodzą — 401d12b

#### Manual

- [x] 2.3 Celowe zepsucie `sameActions` w store i gałęzi „ten sam dziennik” w `log.ts` dało czerwony test — 401d12b

### Phase 3: Reguła 4xx dla punktów (F5)

#### Automated

- [x] 3.1 Nowe testy reguły 4xx są czerwone przed poprawką — 92b2dd2
- [x] 3.2 Po poprawce testy store'u, `match-sync` i `log.ts` przechodzą — 92b2dd2
- [x] 3.3 `npm test`, `npm run lint`, `npx astro check` i `npm run build` przechodzą — 92b2dd2

#### Manual

- [x] 3.4 Override 429 w DevTools daje „ponawiam”, a po zdjęciu punkty się zapisują — 92b2dd2

### Phase 4: Kolejka notatek i obserwacji

#### Automated

- [x] 4.1 `npx vitest run src/components/hooks/match-notes-store.test.ts` przechodzi ze wszystkimi 7 scenariuszami — 0964a6a
- [x] 4.2 `npm test`, `npm run lint` i `npx astro check` przechodzą — 0964a6a

#### Manual

- [x] 4.3 Celowe zepsucie obsługi 23505 lub reguły obcych 4xx dało czerwony test — 0964a6a

### Phase 5: Dokumentacja wzorca

#### Automated

- [x] 5.1 `npm run format` nie zmienia plików `.md` — fd79305

#### Manual

- [x] 5.2 §6.2 da się wykonać jako przepis bez zaglądania do historii zmiany — fd79305
