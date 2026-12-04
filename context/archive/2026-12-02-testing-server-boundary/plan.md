# Etap 4 planu testów: granica serwera (walidacja i izolacja kont) — plan implementacji

## Overview

Etap 4 z `context/foundation/test-plan.md` §3 obejmuje ryzyka #6 i #7. Dla #6 trzeba udowodnić, że trasy meczu odrzucają niemożliwe dane i niczego nie zapisują. Dla #7 trzeba udowodnić, że drugie konto nie odczyta ani nie zmieni danych meczu właściciela, także przez bezpośrednie wywołania Data API. Zmiana dotyczy wyłącznie testów i dokumentacji. Kodu aplikacji i migracji nie zmieniamy.

## Current State Analysis

Źródło: `context/changes/testing-server-boundary/research.md`.

- **#6.** `log.ts` odtwarza cały dziennik funkcją `replayMatch` względem formatu zapisanego przy meczu i zwraca 400 przed zapisem (`src/pages/api/matches/[id]/log.ts:108-116`). Klient używa tych samych funkcji, więc rozjazdu klient/serwer nie znaleziono.
  - `src/test-support/routes/log.test.ts` ma 8 przypadków `REJECTION_CASES`, wszystkie na jednym meczu `best_of_3_sets` z przewagami.
  - Brakuje przypadków zależnych od formatu (bez przewag, tie-break, super tie-break) i granic `parseMatchActions` na poziomie trasy.
  - Trasy notatek i obserwacji nie mają testów tras; ich odrzucenia sprawdzają tylko testy kolejek i smoke.
- **#7.** Wszystkie 5 tabel ma RLS z warunkiem właściciela, `anon` ma `revoke all`, a tabele podrzędne mają złożone klucze obce do rodzica.
  - `scripts/smoke.mjs` sprawdza drugie konto wyłącznie przez trasy (`:551-654`) i nie zawiera ani jednego wywołania `rest/v1`.
  - Trasy log i obserwacji najpierw odczytują mecz, więc żądanie konta B nie dociera do polityk. 5 z nich nie jest dziś sprawdzanych żadnym testem: `select` na `match_notes`, `match_observations` i `player_goals`, `update` na `matches`, `insert` na `match_observations`.
- **Fake Supabase** (`src/test-support/fake-supabase.ts`):
  - obsługuje dokładnie łańcuchy zapytań tras log, notatki i obserwacje;
  - modeluje klucze obce notatek i obserwacji (`:154-195`), w tym regułę „mecz i cel tego samego gracza”;
  - liczy udane zapisy w `fake.writes`.

## Desired End State

- `log.test.ts` odrzuca przez trasę wyniki gemów niezgodne z formatem dla wszystkich trzech formatów i granice `parseMatchActions`. Każde odrzucenie ma parę z najbliższą poprawną wartością, którą trasa przyjmuje.
- Nowe testy tras notatek i obserwacji przechodzą przez trasy każdym kodem z `NOTES_REJECTION_CODES` i potwierdzają `writes === 0`.
- `npm run smoke` w trybie pełnym ma blok, w którym konto B wywołuje Data API bezpośrednio na każdej z 5 tabel, a `anon` próbuje odczytu. Asercje sprawdzają dokładną postać odmowy. Konto A odczytem przez Data API potwierdza, że wiersze są bez zmian. Celowe poluzowanie jednej polityki w lokalnej bazie zmienia wynik smoke na czerwony.
- §6.4 planu testów zawiera przepis „nowa trasa albo tabela”, §6.6 notatki etapu 4, a `CLAUDE.md` aktualny opis smoke.

Weryfikacja: `npm test`, `npm run lint`, `npx astro check`, `npm run smoke` na lokalnym Supabase, zielone CI na PR.

### Key Discoveries:

- `log.ts:9` ogranicza treść do 131 072 B, a `:14` przyjmuje `base_revision` jako liczbę całkowitą od 0 do 2147483646.
- 2001 akcji `{"type":"point","winner":"player"}` to około 70 KB, więc przypadek „ponad 2000 akcji” mieści się w limicie treści i trafia w `parseMatchActions`, a nie w 413.
- `FORMAT_RULES` (`src/lib/services/scoring.ts:37-41`):
  - `best_of_3_sets`: tie-break przy 6:6 do 7;
  - `two_sets_super_tiebreak`: przy 1:1 w setach super tie-break do 10;
  - `short_sets`: sety do 4, tie-break przy 4:4.
- `NOTES_REJECTION_CODES` (`src/lib/services/match-notes.ts:199-207`) to `not_found`, `payload_too_large`, `invalid_body`, `match_not_found`, `goal_not_found`, `text_empty` i `text_too_long`. Obie trasy typują nimi swoje odrzucenia.
- Trasa obserwacji zamienia błąd klucza obcego 23503 na `goal_not_found` (`observations/[observationId].ts:100-103`). Trasa notatek zamienia go na `match_not_found` (`notes/[noteId].ts:89-91`).
- Krok smoke ocenia odpowiedź tylko przez `status`, `location` oraz zawieranie lub brak tekstu (`scripts/smoke.mjs`, pętla na końcu pliku). Pusta tablica `[]` występuje też wewnątrz niepustego wiersza (np. `"events":[]`), więc asercja „zawiera `[]`” nie dowodzi braku wierszy.
- CI zapisuje `.env` z `SUPABASE_URL` i `SUPABASE_KEY` lokalnego stosu przed krokiem smoke (`.github/workflows/ci.yml:53-57`).

## What We're NOT Doing

- **Nie zamykamy luki zapisu `events` z pominięciem trasy.** Właściciel ma `update (events, revision)` na `matches`, a baza nie sprawdza treści zdarzeń, więc przez Data API może zapisać niemożliwy dziennik własnego meczu. Strony wykrywają to przy odczycie. Zapisujemy to w §6.6 jako znaną, zaakceptowaną na razie lukę. Poprawka byłaby osobną zmianą z migracją.
- **Nie testujemy jej też smoke'iem utrwalającym dzisiejsze zachowanie.** Taki test byłby zielony dla niepożądanego stanu.
- **Nie dodajemy testów tras tworzenia meczu i nazwy turnieju** ani rozszerzeń fake'a dla nich. Ich odrzucenia (`format_invalid`, `advantage_invalid`, `tournament_empty`) sprawdza istniejący smoke.
- **Nie zmieniamy zachowania tras formularzy dla treści, która nie jest formularzem** (prawdopodobnie 500). Nie zapisuje ona stanu meczu, więc w §6.6 trafia tylko jako obserwacja.
- **Nie wprowadzamy pgTAP** ani żadnego testu RLS na fake'u Supabase, który z założenia obsługuje jednego właściciela.
- **Nie zmieniamy trybu `SMOKE_MODE=production`.** Nadal niczego nie zapisuje i nie wywołuje Data API.

## Implementation Approach

- **Kolejność według kosztu i sygnału.** Najpierw tanie testy tras w Vitest (fazy 1–2), potem smoke na żywym stosie (faza 3), na końcu dokumentacja (faza 4).
- **Wyrocznia z reguł.** Oczekiwane kody pochodzą z reguł tenisa i z kontraktu kodów błędów, a nie z odczytu implementacji.
- **Pary odrzucony/przyjęty.** Każdy przypadek odrzucenia ma parę z najbliższą poprawną wartością, żeby nadmierne odrzucanie też dawało czerwony wynik.
- **Dowód przez bazę.** W smoke asercje porównują dokładną treść odpowiedzi Data API. Każda próba konta B jest potwierdzana odczytem przez właściciela, a dla każdego zapytania jest kontrola pozytywna (to samo zapytanie konta A zwraca wiersz). Dzięki temu literówka w filtrze nie da fałszywie zielonej odmowy.
- **Gałąź i PR.** Zmiany idą przez gałąź i PR, tak jak w etapie 3. Migracji nie ma, ale push na `main` wdraża, a CI ma przejść na PR przed merge. Do pierwszego commita trafiają też niezacommitowane edycje §2 i §3 w `context/foundation/test-plan.md`.

## Critical Implementation Details

- **Token dla Data API.** Smoke dostaje tokeny kont A i B logowaniem hasłem w GoTrue: `POST {SUPABASE_URL}/auth/v1/token?grant_type=password` z nagłówkiem `apikey`. Ciasteczka sesji `@supabase/ssr` są dzielone na części i kodowane, więc ich parsowanie byłoby kruche. `SUPABASE_URL` i `SUPABASE_KEY` smoke czyta z `.env` (`process.loadEnvFile`), tylko w trybie pełnym. Brak tych zmiennych w trybie pełnym jest błędem kroku, nie powodem do pominięcia.
- **Kolejność kroków smoke.** Blok Data API konta B musi stać po krokach tras konta B i przed ponownym zalogowaniem konta A (`:629`). Odczyt przez Data API konta A musi stać przed usunięciem meczu A (`a match with observations and notes is deleted`). Wszystkie identyfikatory konta A są już wtedy przechwycone.

## Phase 1: Odrzucenia trasy logu zależne od formatu

### Overview

Rozszerza `log.test.ts` o odrzucenia, które dziś są sprawdzane tylko testami funkcji albo smoke. Każde idzie przez prawdziwą trasę i kończy się asercją `fake.writes.matches === 0`, a każde ma parę z najbliższą poprawną wartością, którą trasa przyjmuje.

### Changes Required:

#### 1. Mecze w innych formatach w seedzie fake'a

**File**: `src/test-support/routes/log.test.ts`

**Intent**: Dodać do `createFakeSupabase` mecze `short_sets` bez przewag i `two_sets_super_tiebreak`, żeby odrzucenia zależne od formatu szły przez format zapisany przy meczu, a nie przez dane z żądania.

**Contract**: Nowe stałe identyfikatorów meczów obok `MATCH_ID`. Wiersze `FakeMatchRow` z `events: []`, `revision: 0`. Bez zmian w `fake-supabase.ts`.

#### 2. Tabela przypadków formatu: pary odrzucony i przyjęty

**File**: `src/test-support/routes/log.test.ts`

**Intent**: Nowy `describe` z tabelą par. Każdy wiersz zawiera mecz, prefiks akcji prowadzący do stanu, wynik gema odrzucany jako `invalid_game_score` i najbliższy wynik przyjmowany (200, `writes.matches === 1`). Oczekiwania wynikają z reguł tenisa:

- gem bez przewag (`short_sets`, `with_advantage: false`): 5:3 odrzucony (gem kończy się przy 4:3), 4:3 przyjęty;
- ten sam wynik 5:3 przyjęty w meczu z przewagami (`MATCH_ID`), co pokazuje, że trasa czyta przewagi z meczu;
- tie-break w `best_of_3_sets` po 6:6 w gemach: 8:5 odrzucony (koniec przy 7:5), 8:6 przyjęty;
- tie-break w `short_sets` po 4:4 w gemach: 8:5 odrzucony, 7:5 przyjęty;
- super tie-break w `two_sets_super_tiebreak` po 1:1 w setach: 11:8 odrzucony (koniec przy 10:8), 10:8 przyjęty.

Prefiksy budować pomocnikiem z akcji `point` (np. „gem dla zawodnika/przeciwnika”). Nie używać funkcji ze `scoring.ts` do wyliczania oczekiwań.

**Contract**: Odrzucenie: status 400, `{ error: "invalid_game_score" }`, `writes.matches === 0`, jedno `console.warn` „Rejected a match log request”. Przyjęcie: status 200. Istniejący test „drives every code in LOG_REJECTION_CODES” zostaje bez zmian.

#### 3. Granice parsowania dziennika i treści żądania

**File**: `src/test-support/routes/log.test.ts`

**Intent**: Dopisać do `REJECTION_CASES` (albo do równoległej tabeli z tym samym kształtem asercji) przypadki graniczne i ich pary przyjęte:

- 2001 akcji `switch_server` → `invalid_log`; 2000 akcji `switch_server` → 200. Akcje `switch_server` nie kończą meczu, więc 2000 jest legalne;
- `game_score` 100 i 1.5 → `invalid_log`; 99:97 w gemie z przewagami → 200 (osiągalny wynik po długiej grze na przewagi);
- `events` jako obiekt zamiast tablicy → `invalid_log`;
- `base_revision` −1 i 1.5 → `invalid_body`.

Osobny test przyjęcia sprawdza, że akcja z nieznanym kluczem zostaje zapisana bez tego klucza.

**Contract**: Kody pochodzą z `LOG_REJECTION_CODES`: `invalid_body` dla kształtu treści, `invalid_log` dla zawartości dziennika. Test usuwania kluczy odczytuje zapisany wiersz z fake'a, a nie z odpowiedzi trasy. Jeśli fake nie udostępnia wierszy, dodać mu minimalny getter tylko do odczytu, bez zmiany obsługiwanych łańcuchów zapytań.

### Success Criteria:

#### Automated Verification:

- Testy trasy logu przechodzą: `npx vitest run src/test-support/routes/log.test.ts`
- Celowe zepsucie: tymczasowe przekazanie do `replayMatch` w `log.ts` `withAdvantage: true` na sztywno daje czerwony przypadek 5:3 w `short_sets`; po cofnięciu zielony
- Cały zestaw, lint i typy przechodzą: `npm test`, `npm run lint`, `npx astro check`

**Implementation Note**: Po fazie zatrzymaj się na potwierdzenie przez człowieka, zanim przejdziesz dalej.

---

## Phase 2: Testy tras notatek i obserwacji

### Overview

Dodaje testy tras dla dwóch tras JSON bez testów tras, na wzór `log.test.ts`. Dowodzą, że każde odrzucenie z `NOTES_REJECTION_CODES` przechodzi przez trasę, nic nie zapisuje i nie loguje treści notatki.

### Changes Required:

#### 1. Trasa notatek

**File**: `src/test-support/routes/notes.test.ts` (nowy)

**Intent**: Tabela odrzuceń dla `PUT` z asercjami jak w `log.test.ts`:

- id meczu albo notatki spoza uuid → 404 `not_found`;
- `Content-Length` powyżej 4096 → 413 `payload_too_large`;
- zły JSON, brak `text`, `text` niebędący napisem → 400 `invalid_body`;
- tekst z samych spacji → 400 `text_empty`;
- 201 znaków → 400 `text_too_long`, a 200 znaków → 200 (para graniczna);
- brakujący mecz → 404 `match_not_found` (klucz obcy w fake'u).

Dla `DELETE` przypadek id spoza uuid → 404 `not_found` bez zapisu.

**Contract**: `vi.mock("@/lib/supabase", () => import("@/test-support/fake-supabase"))`, handler importowany z `@/pages/api/matches/[id]/notes/[noteId]`. Każde odrzucenie sprawdza status, `{ error }`, jedno `console.warn` „Rejected a match note request” z polami `route`, `method`, `matchId`, `noteId`, `userId`, `error` i `status`, treść notatki nieobecną w logu oraz `fake.writes.match_notes === 0`.

#### 2. Trasa obserwacji

**File**: `src/test-support/routes/observations.test.ts` (nowy)

**Intent**: Tabela odrzuceń dla `PUT`:

- id spoza uuid → 404 `not_found`;
- `Content-Length` powyżej 1024 → 413 `payload_too_large`;
- zły JSON, `goal_id` spoza uuid → 400 `invalid_body`;
- brakujący mecz → 404 `match_not_found`;
- brakujący cel → 404 `goal_not_found`;
- **cel innego gracza tego samego konta** → 404 `goal_not_found`. To jest niemożliwy stan: obserwacja łączy cel gracza X z meczem gracza Y.

Para przyjęta: cel gracza z tego meczu → 200, `writes.match_observations === 1`.

**Contract**: Wzór jak w notatkach, log „Rejected a match observation request” z `observationId`. Seed: jeden mecz gracza P1, cel gracza P1 i cel gracza P2.

#### 3. Pokrycie kodów

**File**: `src/test-support/routes/observations.test.ts` albo `notes.test.ts`

**Intent**: Test, że suma kodów z obu tabel odrzuceń równa się zbiorowi `NOTES_REJECTION_CODES`. Kod dodany do listy bez przypadku trasy daje czerwony wynik, tak jak test `LOG_REJECTION_CODES` w `log.test.ts:79-81`.

**Contract**: Importowanie tabeli przypadków między plikami testów jest dopuszczalne. Jeśli komplikuje to strukturę, jeden plik `notes-observations.test.ts` z dwoma blokami `describe` jest równoważny.

### Success Criteria:

#### Automated Verification:

- Nowe testy tras przechodzą: `npx vitest run src/test-support/routes`
- Celowe zepsucie: tymczasowa zamiana mapowania 23503 → `goal_not_found` na `save_failed` w trasie obserwacji daje czerwony przypadek „cel innego gracza”; po cofnięciu zielony
- Cały zestaw, lint i typy przechodzą: `npm test`, `npm run lint`, `npx astro check`

**Implementation Note**: Po fazie zatrzymaj się na potwierdzenie przez człowieka.

---

## Phase 3: Smoke — drugie konto bezpośrednio przez Data API

### Overview

Rozszerza tryb pełny `scripts/smoke.mjs` o blok wywołań `rest/v1`. Konto B próbuje odczytać i zmienić dane konta A na każdej tabeli, `anon` próbuje odczytu, a konto A potwierdza, że wiersze są bez zmian.

### Changes Required:

#### 1. Dostęp do Data API w smoke

**File**: `scripts/smoke.mjs`

**Intent**: Pomocnik wywołań Data API zwracający ten sam kształt co `request()` (`{ status, location, body }`), oraz logowanie hasłem w GoTrue, które zapamiętuje tokeny kont A i B. Zmienne środowiskowe ładowane leniwie, tylko w trybie pełnym, bez nowych zależności.

**Contract**:

- `restRequest(path, { method, token, json, prefer })` wysyła `apikey: SUPABASE_KEY`, a gdy podano `token`, także `Authorization: Bearer <token>`.
- Tokeny trzymane w pamięci procesu, nigdy nie wypisywane.
- Brak `SUPABASE_URL` lub `SUPABASE_KEY` w trybie pełnym rzuca błąd z nazwą brakującej zmiennej, bez jej wartości.

#### 2. Dokładna treść w asercji kroku

**File**: `scripts/smoke.mjs`

**Intent**: Dodać do oczekiwań kroku pole `body` (dokładna równość treści) obok `text` i `absent`. „Brak wierszy” znaczy wtedy treść równą `[]`, a nie zawierającą `[]`.

**Contract**: `expected.body === undefined || actual.body === expected.body` w warunku `ok`. Wypisywanie błędu pokazuje oczekiwaną treść. Istniejące kroki bez zmian.

#### 3. Blok konta B na Data API

**File**: `scripts/smoke.mjs` (`fullSteps`, po krokach tras konta B, przed `signin accepts first account again`)

**Intent**: Dla każdej tabeli próby na identyfikatorach konta A z dokładną asercją. `PATCH` i `DELETE` wysyłają `Prefer: return=representation`, więc 0 zmienionych wierszy daje `[]`. Gdyby kolumna była zła, PostgREST zwróciłby 400, nie `[]`.

| Tabela               | GET `?id=eq.<A>` | PATCH                                          | DELETE                                   | POST z rodzicem A                            |
| -------------------- | ---------------- | ---------------------------------------------- | ---------------------------------------- | -------------------------------------------- |
| `players`            | `[]`             | `name` → `[]`                                  | brak uprawnienia → 401/403 z kodem 42501 | — (brak rodzica)                             |
| `player_goals`       | `[]`             | `text`, `active` → `[]`                        | brak uprawnienia → 42501                 | `player_id` A → 23503                        |
| `matches`            | `[]`             | `events`/`revision` i `tournament_name` → `[]` | `[]`                                     | `player_id` A → 23503                        |
| `match_notes`        | `[]`             | brak uprawnienia → 42501                       | `[]`                                     | `match_id` A → 23503                         |
| `match_observations` | `[]`             | brak uprawnienia → 42501                       | `[]`                                     | `match_id`, `player_id`, `goal_id` A → 23503 |

Plus `anon` (sam `apikey`, bez tokenu) `GET` na każdej z 5 tabel → odmowa z kodem 42501, nie lista wierszy.

**Contract**: Dokładne statusy HTTP dla 42501 i 23503 zapisać po pierwszym uruchomieniu na lokalnym stosie. Asercja obejmuje status i kod błędu z treści (`"code":"42501"` / `"code":"23503"`). Jeśli wynik różni się od tabeli (np. 23503 zamiast 42501 przy insercie), zapisać zaobserwowaną odmowę, ale tylko wtedy, gdy jest to odmowa. Wynik z zapisanym wierszem jest dziurą do zgłoszenia, nie oczekiwaniem do przepisania.

#### 4. Kontrola przez konto A na Data API

**File**: `scripts/smoke.mjs` (`fullSteps`, po ponownym zalogowaniu A, przed usunięciem meczu A)

**Intent**: Konto A tym samym `GET ?id=eq.<id>` co konto B dostaje dokładnie jeden wiersz z niezmienionymi wartościami:

- gracz: nazwa `Smoke Player`;
- cel: aktywny, z tekstem sprzed prób B;
- mecz A: `revision` i liczba zdarzeń jak przed blokiem B;
- mecz bez nazwy turnieju: `tournament_name` null;
- notatka `NOTE_IDS[1]` i obserwacja `OBSERVATION_IDS[1]`: obecne.

To jest jednocześnie kontrola pozytywna filtra: to samo zapytanie, które dla B dało `[]`, dla A zwraca wiersz.

**Contract**: Asercje przez `text` na wartościach pól (np. `"name":"Smoke Player"`, `"tournament_name":null`) albo przez `body`, gdy wiersz jest w pełni przewidywalny. Rewizję i liczbę zdarzeń meczu A przechwycić odczytem przez konto A przed blokiem B. Nie wyliczać ich ponownie z kroków smoke.

### Success Criteria:

#### Automated Verification:

- Smoke przechodzi w trybie pełnym na lokalnym Supabase: `npm run build`, preview na 4321, `npm run smoke`
- Tryb produkcyjny nie wymaga `.env` i niczego nie wywołuje w Data API: `SMOKE_MODE=production npm run smoke` na lokalnym preview przechodzi
- Celowe zepsucie: w lokalnej bazie (`podman exec` + `psql`) polityka `select` na `match_notes` zamieniona na `using (true)` daje FAIL kroku GET notatki konta B; po przywróceniu polityki PASS
- Lint przechodzi: `npm run lint`

#### Manual Verification:

- Przegląd wyjścia smoke: każda tabela ma kroki GET/PATCH/DELETE/POST konta B (zgodnie z tabelą), kroki `anon` i kroki kontroli konta A, a żaden token ani hasło nie pojawia się w wyjściu

**Implementation Note**: Po fazie zatrzymaj się na potwierdzenie przez człowieka.

---

## Phase 4: Dokumentacja

### Overview

Zapisuje przepisy i wnioski etapu tam, gdzie następne zmiany ich szukają.

### Changes Required:

#### 1. Przepis na nową trasę lub tabelę

**File**: `context/foundation/test-plan.md` (§6.4)

**Intent**: Zastąpić „TBD” przepisem:

- nowa trasa JSON dostaje test trasy w `src/test-support/routes/` (tabela odrzuceń, para przyjęta, `writes === 0`, test pokrycia listy kodów);
- trasa formularza zostaje przy smoke (`302 ?error=`);
- nowa tabela dostaje w smoke kroki konta B na Data API (GET/PATCH/DELETE/POST z dokładną treścią) i krok kontroli konta A;
- RLS nie testujemy na fake'u.

**Contract**: Sekcja §6.4 z odwołaniami do `log.test.ts`, `notes.test.ts`/`observations.test.ts` i bloku Data API w `scripts/smoke.mjs`.

#### 2. Notatki etapu 4

**File**: `context/foundation/test-plan.md` (§6.6)

**Intent**: Wpis etapu 4:

- luka zapisu `events` z pominięciem trasy: znana, zaakceptowana na razie, poprawka w osobnej zmianie z migracją;
- treść, która nie jest formularzem, na trasach formularzy (prawdopodobnie 500, nie stan meczu);
- 5 polityk, które od tego etapu są sprawdzane;
- postać odmowy w Data API.

**Contract**: Podsekcja etapu 4 w §6.6, w stylu wpisu etapu 3.

#### 3. Opis smoke

**File**: `CLAUDE.md` (sekcja „Polecenia”, punkt `npm run smoke`)

**Intent**: Dopisać, że tryb pełny sprawdza też izolację kont bezpośrednio przez Data API i wymaga `SUPABASE_URL` i `SUPABASE_KEY` w `.env` lokalnego stosu.

**Contract**: Jedno zdanie w istniejącym punkcie, bez zmiany reszty.

### Success Criteria:

#### Automated Verification:

- Formatowanie dokumentów przechodzi: `npx prettier --check context/foundation/test-plan.md CLAUDE.md`

#### Manual Verification:

- §6.4 i §6.6 czytane bez kontekstu tej rozmowy wystarczają do dodania testu dla nowej trasy lub tabeli

**Implementation Note**: Po fazie PR, zielone CI (lint, typy, testy, smoke z blokiem Data API, E2E), merge commitem.

---

## Testing Strategy

### Unit Tests:

- Bez nowych testów funkcji. `scoring.test.ts` i `match-notes.test.ts` już pokrywają reguły. Ten etap dodaje warstwę trasy.

### Integration Tests:

- Testy tras na fake'u Supabase (fazy 1–2): status, kod, log bez danych użytkownika, `writes`.
- Smoke na lokalnym Supabase (faza 3): RLS, uprawnienia i klucze obce przez Data API, z kontrolą konta A.

### Manual Testing Steps:

1. Przejrzeć wyjście `npm run smoke`: kompletność tabeli kroków Data API i brak sekretów.
2. Przeczytać §6.4 jako osoba dodająca nową tabelę.

## Performance Considerations

Smoke rośnie o około 30 szybkich żądań HTTP do lokalnego Supabase, co daje sekundy, a nie minuty.

## Migration Notes

Brak migracji. Produkcja nie jest dotknięta: tryb `production` smoke pozostaje bez zmian.

## References

- Research: `context/changes/testing-server-boundary/research.md`
- Plan testów: `context/foundation/test-plan.md` §2 (#6, #7), §3 (etap 4), §6
- Wzór testu trasy: `src/test-support/routes/log.test.ts:59-103`
- Fake Supabase: `src/test-support/fake-supabase.ts:1-4`, `:154-195`
- Kroki drugiego konta: `scripts/smoke.mjs:551-654`
- Lekcja o uprawnieniach kolumnowych: `context/foundation/lessons.md`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Odrzucenia trasy logu zależne od formatu

#### Automated

- [x] 1.1 Testy trasy logu przechodzą — fdf6144
- [x] 1.2 Celowe zepsucie przewag w log.ts daje czerwony przypadek short_sets — fdf6144
- [x] 1.3 Cały zestaw, lint i typy przechodzą — fdf6144

### Phase 2: Testy tras notatek i obserwacji

#### Automated

- [x] 2.1 Nowe testy tras przechodzą — f693e7b
- [x] 2.2 Celowe zepsucie mapowania 23503 daje czerwony przypadek celu innego gracza — f693e7b
- [x] 2.3 Cały zestaw, lint i typy przechodzą — f693e7b

### Phase 3: Smoke — drugie konto bezpośrednio przez Data API

#### Automated

- [x] 3.1 Smoke przechodzi w trybie pełnym na lokalnym Supabase — 639c422
- [x] 3.2 Tryb produkcyjny nie wymaga .env i nie wywołuje Data API — 639c422
- [x] 3.3 Celowe poluzowanie polityki select na match_notes daje FAIL, po przywróceniu PASS — 639c422
- [x] 3.4 Lint przechodzi — 639c422

#### Manual

- [x] 3.5 Przegląd wyjścia smoke: komplet kroków i brak sekretów — 639c422

### Phase 4: Dokumentacja

#### Automated

- [x] 4.1 Formatowanie dokumentów przechodzi — 7aaaa9e

#### Manual

- [x] 4.2 §6.4 i §6.6 wystarczają do dodania testu dla nowej trasy lub tabeli — 7aaaa9e
