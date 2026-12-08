---
type: observability-audit
date: 2026-12-07 14:35
mode: audit
commit: 2678a6f
branch: main
dirty_tree: false
areas: [auth, players-goals, match-start]
area_source: user
runtime_proof: not-run
error_tracker: none (Cloudflare Workers Logs only)
previous_report: context/audits/observability/2026-11-26_point-sync-notes-deletion.md
findings: { critical: 1, high: 5, medium: 13, low: 14 }
---

# Audyt observability: logowanie, zawodnicy i cele, start meczu (2026-12-07)

## 1. TL;DR

- **Trasy logowania omijają klasyfikator błędów Auth.** `classifyAuthError` działa tylko w middleware. `signin.ts`, `signup.ts` i `signout.ts` zamieniają każdy `{ error }` z auth-js w przekierowanie z surowym komunikatem albo go ignorują, bez linii logu. Przy logowaniu bez ciasteczka middleware nie woła Auth, więc przerwa w Supabase Auth na ekranie logowania jest całkowicie niewidoczna.
- **Gałęzie „brak danych” są nieme.** Brak sekretów Supabase, update bez zmienionych wierszy, naruszenie klucza obcego „nie twój zawodnik” i `!match` kończą się 302, 404 albo 204 bez logu. Regresja polityki RLS lub grantu po migracji wygląda w logach jak seria zwykłych 404 i przekierowań.
- **Ekran meczu nie odtwarza logu z serwera.** `[id].astro` sprawdza tylko kształt logu. Log, którego nie da się odtworzyć, daje stronę 200 z komunikatem obwiniającym telefon, a serwer nic nie zapisuje. `summary.astro` ten sam stan loguje.
- **Logi nie mają kontekstu.** Brakuje user id, statusu HTTP PostgREST, wersji i `cf-ray`, z wyjątkiem trzech helperów `rejected()` dla 4xx. Przerwa w Supabase (`code: ""`, `TypeError: fetch failed`) wygląda jak błąd zapytania.
- **Przyczyny źródłowe 1, 4 i 5 z audytu 2026-11-26 są nadal otwarte.** Przeglądarka nie ma kanału błędów, nie ma wspólnego helpera logowania, a wyjątki obsługuje Astro: pusta 500, ucięta 200, wynik wywołania `ok`.
- **Najważniejsza konsekwencja:** awaria Supabase Auth lub limit 429 przy logowaniu albo rejestracji zostawia rodzica z angielskim komunikatem „fetch failed” na formularzu, a w Workers Logs są tylko udane przekierowania 302.

## 2. Model przechwytywania

- **Środowisko:** Astro 7.4.4 SSR na Cloudflare Workers (`@astrojs/cloudflare` 14.4.3), wyspy React 19 (`@astrojs/react` 7.1.2), Supabase Auth i PostgREST przez `@supabase/ssr` 0.12.7 (auth-js i postgrest-js 2.118.0, klient w trybie PKCE: `createServerClient.js:34`). Serwer nie ma pracy w tle (brak `waitUntil`, cron, kolejek).
- **Tracker błędów:** brak. Serwerowe `console.*` trafia do Workers Logs (`wrangler.jsonc`, `observability.enabled: true`).
- **Granice przechwytywania:**
  - Wyjątek w middleware, trasie lub frontmatterze łapie Astro (`node_modules/astro/dist/core/routing/handler.js:166-195`). Do logu trafia `err.stack` jako tekst, bez `cause`. Odpowiedź to pusta 500, bo nie ma `src/pages/500.astro`. Wynik wywołania to `ok`.
  - Wyjątek w ciele strony po pierwszym bajcie (`astro/dist/runtime/server/render/astro/render.js:69-80`) daje uciętą 200 bez logu Astro. Dotyczy to SSR wysp `client:load` na `[id].astro` oraz obliczeń w `summary.astro:186,221,229`.
- **Middleware** (`src/middleware.ts:31-67`) klasyfikuje błąd `getUser()` funkcją `classifyAuthError` (`src/lib/services/auth.ts:6-19`):
  - niedostępne Auth → `console.error("Supabase Auth unavailable", {name, status, code, path, method})` i 503;
  - odrzucona sesja → `console.warn`.

  Log nie zawiera `error.message`. Brak klienta (`src/lib/supabase.ts:6-8`) zostawia wynik `signed_out`, bez logu.

- **Logi serwera:** 34 wywołania (30 `error`, 4 `warn`).
  - Błąd PostgREST to zwykły obiekt `{message, details, hint, code}`, więc jego pola przetrwają serializację. Status HTTP nie jest nigdzie czytany.
  - Kontekst (trasa, metoda, user id, kod, status) mają tylko helpery `rejected()` w `log.ts:36-47`, `notes/[noteId].ts:25-37` i `observations/[observationId].ts:24-36`.
- **Przeglądarka:** poza każdą granicą. Nie ma `window.onerror`, `unhandledrejection` ani error boundary, a `hydrateRoot` dostaje domyślne opcje (`@astrojs/react/dist/client.js:78-81,106`). 19 wywołań `console.error` zostaje na telefonie.
- **Tożsamość wdrożenia:** brak SHA w kodzie i logach. CI zapisuje `wrangler deploy --message "CI deploy of <sha>"` (`.github/workflows/ci.yml:223`).

**Założenia (poza repo, niepotwierdzone przez użytkownika):**

- Workers Logs są zbierane na produkcji z domyślnym próbkowaniem i retencją 3 dni (`context/deployment/deploy-plan.md`).
- Reguły alertów i przekazywanie logów: nieznane.
- Potwierdzanie maila na produkcji: nieznane. Lokalnie `supabase/config.toml:209` ma `enable_confirmations = false`. Od tego zależą AU3, AU5 i AU7.
- Site URL i SMTP w panelu Supabase: nieznane.
- Każde zdarzenie Workers Logs ma id wersji skryptu: zachowanie platformy, niezweryfikowane.

## 3. Co dociera do Workers Logs (tylko analiza statyczna)

| Postać awarii                                                        | Odpowiedź                                            | Workers Logs                                        | Werdykt                        |
| -------------------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------- | ------------------------------ |
| Przerwa w Auth lub 429 przy `signInWithPassword`                     | 302 `/auth/signin?error=fetch%20failed`              | tylko udane 302, bez linii aplikacji                | missed                         |
| Błąd wysyłki maila przy `signUp` (5xx, `over_email_send_rate_limit`) | 302 z surowym komunikatem                            | brak                                                | missed                         |
| `signOut` nieudany przy przerwie w Auth                              | 302 `/`, ciasteczka zostają                          | tylko linia middleware dla `/api/auth/signout`      | poor                           |
| Brak `SUPABASE_URL` lub `SUPABASE_KEY`                               | 302 do logowania na każdej chronionej trasie         | brak                                                | missed                         |
| Przerwa w Auth na chronionej trasie                                  | 503 `auth_unavailable`                               | `console.error` bez `message`                       | good (bez przyczyny sieciowej) |
| Regresja RLS lub grantu na `matches`                                 | 404 „Nie znaleziono meczu”                           | brak                                                | missed                         |
| Update zawodnika lub celu bez zmienionych wierszy                    | 404 tekst lub `?error=goal_not_found`                | brak                                                | missed                         |
| Log meczu w bazie, którego nie da się odtworzyć                      | 200, komunikat o kopii „na telefonie”                | brak (na `summary.astro` jest)                      | missed                         |
| `match.player` równe `null` (regresja RLS na `players`)              | pusta 500 na `[id].astro`, ucięta 200 na `new.astro` | stack jako tekst bez match id                       | poor                           |
| Błąd PostgREST w trasie zawodników                                   | 500 tekst                                            | `console.error(msg, pgError)` bez user id i statusu | poor                           |
| Zawieszone wywołanie Supabase                                        | klient przerywa po 10 s                              | wywołanie anulowane, brak linii aplikacji           | missed                         |

## 4. Systemowe przyczyny źródłowe

1. **Trasy Auth wołają auth-js bez klasyfikacji i logu.** `src/pages/api/auth/signin.ts:13-17` i `signup.ts:13-17` zamieniają `error.message` w parametr URL, a `signout.ts:7` odrzuca wynik. `classifyAuthError` (`src/lib/services/auth.ts:6`) powstał przy poprawce middleware i nie trafił do tras. auth-js nie rzuca, tylko zwraca `AuthRetryableFetchError` ze statusem 0 albo 5xx (`@supabase/auth-js/dist/module/lib/fetch.js:25-43`). Wyjaśnia: AU1, AU2, AU4, AU5, AU7, AU10, P6, P7.
2. **Gałęzie „brak danych” nie są traktowane jako sygnał.** Wynik `null`, 0 wierszy, kod `23503` lub brak klienta kończy się odpowiedzią bez logu:
   - `src/lib/supabase.ts:6-8`;
   - `src/pages/matches/[id].astro:44-46`;
   - `src/pages/api/matches/index.ts:57-61`;
   - `src/pages/api/players/[id].ts:51-53`;
   - `src/pages/api/players/[id]/goals/index.ts:60-62`;
   - `goals/[goalId].ts:59-61`;
   - `delete.ts:26-28`, `tournament.ts:49-51`.

   Komentarze słusznie ukrywają przed użytkownikiem różnicę między „nie twój” a „nie istnieje”, ale przy okazji ukrywają ją przed osobą diagnozującą. Wyjaśnia: PL1, PG1, PG2, M3, M4, N10, D1, D2.

3. **Nie ma wspólnego helpera logowania.** Każda trasa ma własne `console.error(msg, pgError)` albo kopię `saveFailed`, bez user id, trasy, statusu PostgREST, `cf-ray` i wersji. Wyjątkiem są trzy kopie `rejected()` dla 4xx. Wyjaśnia: PL2, PG4, AU6, M6, X8.
4. **Wyjątki i walidacja semantyczna wypadają poza aplikację.** Bez `500.astro` każdy wyjątek daje pustą 500 z wynikiem `ok` (`handler.js:188`). Obliczenia w szablonie i w SSR wysp (`match.player.name`, `pointLabel` → `RangeError` w `scoring.ts:8`) dają uciętą 200. `[id].astro:54-59` nie wywołuje `replayMatch`, więc błąd odtworzenia ląduje dopiero na telefonie. Wyjaśnia: M1, M5, M8, PL3, P3, P4.
5. **Przeglądarka nie ma kanału raportowania** (bez zmian od 2026-11-26). Magazyny `match-log-store.ts` i `match-notes-store.ts` kończą każdą awarię na `console.error` na urządzeniu. Bezpieczniejsze ponawianie z etapu testów sprawiło, że awarie, które wcześniej zatrzymywały kolejkę, teraz kręcą się w kółko bez śladu. Wyjaśnia: P2, PL6, A2, A10 oraz ślad urządzenia dla M1.

## 5. Ustalenia według obszarów

### 5.1 Logowanie i rejestracja

| #    | Lokalizacja                                                                          | Kategoria          | Ważność  | Co dzieje się na produkcji                                                                                                                                                                                                                                                                                                              | Kierunek poprawki                                                                                                                                                                       |
| ---- | ------------------------------------------------------------------------------------ | ------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AU1  | `src/pages/api/auth/signin.ts:13-17`                                                 | flattened-response | critical | Przerwa w Auth, 429, 5xx lub zły klucz kończy się 302 na formularz z „fetch failed”, „HTTP 503” albo „Request rate limit reached”, nie do odróżnienia od złego hasła. Middleware bez ciasteczka sesji nie woła Auth, więc logi pokazują tylko 302.                                                                                      | `classifyAuthError`; dla `unavailable` `console.error` z `{step, name, status, code, message}` i komunikat „spróbuj później”; dla złych danych stały kod błędu zamiast `error.message`. |
| AU2  | `src/pages/api/auth/signup.ts:13-17`                                                 | flattened-response | high     | Błąd wysyłki maila potwierdzającego (5xx, `over_email_send_rate_limit`) albo przerwa w Auth daje surowy komunikat i brak logu. Rejestracja może nie działać nikomu, a logi tego nie pokazują.                                                                                                                                           | Jak AU1, plus `error`-level dla 429 i 5xx, żeby dało się podpiąć alert.                                                                                                                 |
| AU3  | `signup.ts:13` (bez `emailRedirectTo`), brak trasy callback, `src/pages/index.astro` | coverage-gap       | high     | _Przy włączonym potwierdzaniu maila na produkcji._ Link w trybie PKCE wraca z `?code=` albo `?error_code=otp_expired` na `/`, którego nic nie obsługuje. Użytkownik ląduje niezalogowany, bez wyjaśnienia. Wygasłe linki i zły Site URL są niewidoczne.                                                                                 | Trasa `/auth/callback` z `exchangeCodeForSession` (albo `verifyOtp` z `token_hash`), `emailRedirectTo` w `signup.ts`, log przy nieudanej wymianie lub parametrze `error_code`.          |
| AU4  | `src/pages/api/auth/signout.ts:5-9`                                                  | missing-throw      | high     | Wygasły token i nieudane odświeżenie podczas przerwy: auth-js zwraca błąd **bez usunięcia sesji** (`GoTrueClient.js:3424-3452`). Ciasteczka zostają, a po powrocie Auth użytkownik jest znów zalogowany. Nieudane `admin.signOut` oznacza brak globalnego unieważnienia, choć użytkownik myśli, że się wylogował. Trasa nic nie loguje. | Sprawdzić `{ error }`, zalogować krok i kod, pokazać, że wylogowanie się nie udało.                                                                                                     |
| AU5  | `signin.ts:15-16` dla `email_not_confirmed`                                          | missing-context    | medium   | Maile potwierdzające, które nie dochodzą, ujawniają się dopiero przy logowaniu, bez zdarzenia i licznika.                                                                                                                                                                                                                               | `console.warn` z `code` dla nieudanych logowań.                                                                                                                                         |
| AU6  | `src/middleware.ts:42-48,52-57`                                                      | identity-lost      | low      | Log „Supabase Auth unavailable” gubi `error.message`. Przy statusie 0 to jedyna informacja o przyczynie sieciowej. Brak `cf-ray`.                                                                                                                                                                                                       | Dodać przycięty `message` i `cf-ray`.                                                                                                                                                   |
| AU7  | `signup.ts:13-19`                                                                    | flattened-response | medium   | _Przy włączonym potwierdzaniu._ Rejestracja na istniejący mail zwraca zaciemnionego użytkownika bez błędu: użytkownik widzi „sprawdź maila”, logi nic. Zgłoszeń „mail nie przyszedł” nie da się zbadać.                                                                                                                                 | Sprawdzić `data.user?.identities?.length === 0` i zalogować bez adresu.                                                                                                                 |
| AU8  | `middleware.ts:37-38`, `confirm-email.astro:5`, `Topbar.astro:22,44-46`              | flattened-response | low      | Podczas przerwy w Auth publiczne strony renderują się jako niezalogowane. Topbar mówi „Niezalogowany”, co prowadzi do fałszywych zgłoszeń „wylogowało mnie”.                                                                                                                                                                            | Przekazać wynik `unavailable` do `locals` i pokazać baner.                                                                                                                              |
| AU9  | `signin.ts:5-7`, `signup.ts:5-7`                                                     | noise              | low      | `form.get() as string` bez `z` (wbrew `CLAUDE.md`). Błąd klienta daje 400 z GoTrue w tym samym kanale `?error=` co przerwy.                                                                                                                                                                                                             | Walidacja `z` z `astro/zod` i własny kod błędu.                                                                                                                                         |
| AU10 | `signin.astro:5`, `signup.astro:5`, `ServerError.tsx:7-15`                           | noise              | low      | Strona pokazuje dowolny tekst z `?error=`. Jedyny ślad błędów (URL w logach) to wolny tekst, który każdy może podrobić linkiem i którego nie da się grupować.                                                                                                                                                                           | Lista dozwolonych kodów mapowana na komunikaty, log po stronie serwera.                                                                                                                 |
| AU11 | `middleware.ts:49-58`                                                                | noise              | low      | `warn` przy każdym wygasłym lub zrotowanym refresh tokenie, czyli normalnym powrocie po przerwie. Zagłusza prawdziwe odrzucenia.                                                                                                                                                                                                        | `info` dla `refresh_token_not_found` i `session_expired`, `warn` dla pozostałych kodów.                                                                                                 |

### 5.2 Zawodnicy i cele

| #   | Lokalizacja                                                                                 | Kategoria          | Ważność | Co dzieje się na produkcji                                                                                                                                                                                                 | Kierunek poprawki                                                             |
| --- | ------------------------------------------------------------------------------------------- | ------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| PG1 | `src/pages/api/players/[id].ts:51-53`                                                       | missing-throw      | medium  | Zmiana nazwy bez zmienionych wierszy daje tekstową 404 „Nie znaleziono zawodnika” bez logu, a wpisana nazwa przepada. Regresja polityki wygląda jak „nie twój zawodnik”. Siostra N10, której poprzedni audyt nie wymienił. | `console.warn` z `{playerId, userId}` i przekierowanie z kodem jak dla celów. |
| PG2 | `src/pages/api/players/[id]/goals/index.ts:60-62`                                           | missing-throw      | medium  | Naruszenie złożonego klucza obcego przy dodaniu celu daje tekstową 404 bez logu. Zawodników nie da się usunąć, więc to zawsze niedopasowanie właściciela albo uszkodzone id, czyli dokładnie przypadek wart zobaczenia.    | `console.warn` z `{playerId, userId, code}`.                                  |
| PG4 | `players.astro:21`, `api/players/index.ts:34`, `goals/[goalId].ts:56` i inne odpowiedzi 500 | flattened-response | medium  | Błąd bazy przy wysłaniu formularza daje tekst bez layoutu i bez drogi powrotu. Dane formularza przepadają, a zgłoszenia nie da się połączyć z linią logu.                                                                  | Strona błędu z identyfikatorem korelacji (`cf-ray`) logowanym razem z błędem. |
| PG5 | `api/players/index.ts:29-31`, `api/players/[id].ts:44-46`                                   | swallowed          | low     | Każde `23505` jest komunikatem „duplikat” bez sprawdzenia nazwy ograniczenia (trasa celów to robi). Przyszły indeks unikalny wyglądałby jak błąd użytkownika.                                                              | Dopasować `players_owner_id_lower_name_key`, a resztę logować jako 500.       |
| PG7 | `goals/index.ts:53`                                                                         | missing-throw      | low     | `count ?? 0` traktuje brak licznika jako 0 aktywnych celów. Limit pilnuje trigger, ale nieoczekiwana odpowiedź PostgREST przechodzi po cichu.                                                                              | Gdy `count === null`, logować i zwracać 500.                                  |
| PG8 | `goals/index.ts:63-64`                                                                      | coverage-gap       | low     | Wyścig o limit (`P0001 goal_limit`) daje komunikat bez logu. Częste wystąpienia (podwójne wysłanie, nieaktualna kontrola wstępna) są niewidoczne.                                                                          | `console.info` z `playerId`.                                                  |
| PG9 | `goals/[goalId].ts:25-27`                                                                   | coverage-gap       | low     | Nieznana `action` daje tekstową 400 bez logu, np. gdy formularz i trasa rozjadą się po wdrożeniu.                                                                                                                          | `console.warn` z błędami `z`.                                                 |

### 5.3 Start meczu i wczytanie ekranu meczu

| #   | Lokalizacja                                                             | Kategoria          | Ważność | Co dzieje się na produkcji                                                                                                                                                                                                                                                                                                                          | Kierunek poprawki                                                                                                                     |
| --- | ----------------------------------------------------------------------- | ------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | `src/pages/matches/[id].astro:54-59` + `MatchRecorder.tsx:158-166`      | coverage-gap       | high    | Serwer sprawdza tylko kształt logu. Log z poprawnym kształtem, którego nie da się odtworzyć (np. `action_after_match_end` po zmianie reguł), daje 200 i komunikat „nie można odtworzyć wyniku z zapisu na telefonie”. Wina jest po stronie kopii z serwera, zapis punktów jest zablokowany, a serwer nic nie loguje (`summary.astro:66-68` loguje). | `replayMatch` we frontmatterze, `console.error` z `{id, revision, error, index}` i komunikat wskazujący, która kopia jest uszkodzona. |
| M2  | `src/pages/matches/new.astro:141,213-218`, `api/matches/index.ts:46-67` | missing-context    | medium  | Podwójne dotknięcie lub ponowienie na wolnej sieci tworzy dwa mecze. Pierwszy zostaje w historii jako pusty. Udany insert nie jest logowany, więc duplikatów nie widać.                                                                                                                                                                             | Blokada przycisku, token idempotencji i log `match created {matchId, userId}`.                                                        |
| M3  | `[id].astro:44-46`, `summary.astro:49-50`                               | flattened-response | medium  | `!match` daje 404 bez logu. Zepsuta polityka `select` sprawia, że każdy mecz, także dopiero utworzony, „nie istnieje”, a logi pokazują same 404.                                                                                                                                                                                                    | `console.warn("Match not found", {id, userId})`. Skok po wdrożeniu stanie się widoczny.                                               |
| M4  | `api/matches/index.ts:57-61`                                            | flattened-response | medium  | Naruszenie klucza obcego daje `?error=player_not_found` bez logu. Błąd, przez który klucz zawsze zawodzi, blokuje każdy start meczu i nie zostawia śladu. To osobna gałąź od A11.                                                                                                                                                                   | `console.warn` z `{userId, playerId, code}`.                                                                                          |
| M5  | `[id].astro:90,109,118`, `new.astro:122`                                | missing-throw      | medium  | Kod zakłada, że osadzone `player` nigdy nie jest `null`. Przy regresji RLS na `players` `match.player.id` rzuca `TypeError`: pusta 500 na `[id].astro`, ucięta 200 na `new.astro`, stack bez match id, wynik `ok`.                                                                                                                                  | Jawny warunek, `console.error` z `{id}` i `loadFailed()`.                                                                             |
| M6  | `[id].astro:54-59`                                                      | missing-context    | medium  | „Stored match log is invalid” loguje id i rewizję, ale nie przyczynę ani indeks (`parseMatchActions` zwraca gołe `{ok:false}`). Cały ekran daje 500, więc kopia z telefonu, która mogłaby naprawić log, się nie wczytuje.                                                                                                                           | Przyczyna i indeks z `parseMatchActions`; rozważyć wczytanie rejestratora z kopią lokalną.                                            |
| M8  | `[id].astro` + `MatchRecorder.tsx:94-157` (SSR wyspy)                   | coverage-gap       | medium  | `pointLabel` może rzucić `RangeError` (`scoring.ts:8`) podczas SSR wyspy, już po starcie streamingu: ucięta 200, stack bez match id, wynik `ok`.                                                                                                                                                                                                    | Odtworzenie i etykiety we frontmatterze (M1), żeby błąd padł przed streamingiem.                                                      |
| M9  | `src/middleware.ts:65-66` dla POST `/api/matches`                       | flattened-response | low     | Sesja wygasa w trakcie wypełniania formularza: wysłanie daje 302 do logowania i dane formularza przepadają, bez logu.                                                                                                                                                                                                                               | Zaakceptować albo `info` dla POST na chronioną trasę i powrót do formularza po logowaniu.                                             |

### 5.4 Infrastruktura wspólna

| #   | Lokalizacja                                                                        | Kategoria     | Ważność | Co dzieje się na produkcji                                                                                                                                                                                                                                                                                                                             | Kierunek poprawki                                                                                                                      |
| --- | ---------------------------------------------------------------------------------- | ------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| PL1 | `src/lib/supabase.ts:6-8` + `src/middleware.ts:31-32` (P5)                         | config        | high    | Brak sekretu po wdrożeniu lub rotacji: wszyscy są „wylogowani”, chronione trasy dają 302, logowanie kończy się „Supabase is not configured”. Logi pokazują same 302. Produkcyjny smoke (strona główna 200, przekierowania niezalogowanego) **przechodzi**, więc automatyczny rollback się nie uruchamia. Gałęzie `not_configured` w trasach są martwe. | `console.error("Supabase not configured", {missing})` raz na izolat i 503 zamiast przekierowania; smoke produkcyjny powinien to łapać. |
| PL2 | wszystkie `saveFailed` i `console.error` w trasach i stronach                      | identity-lost | medium  | Brak user id, statusu PostgREST, `cf-ray` i wersji. Przerwa w Supabase (`code: ""`, `message: "TypeError: fetch failed"`) nie odróżnia się od błędu zapytania. Nie da się ustalić, czy problem dotyczy jednego konta, czy wszystkich.                                                                                                                  | `src/lib/log.ts` z `{event, route, method, userId, ids, pgStatus, pgCode, cfRay, version}`.                                            |
| PL3 | `formData()` w `auth/*`, `players/**`, `matches/index.ts:20`, `tournament.ts:19`   | coverage-gap  | low     | Treść, która nie jest formularzem, rzuca. Wynik to pusta 500 ze stackiem i bez kontekstu trasy.                                                                                                                                                                                                                                                        | `try`, typowana 400 i `console.warn`.                                                                                                  |
| PL4 | `src/lib/supabase.ts:9-20` (brak limitu czasu `fetch`)                             | coverage-gap  | medium  | Zawieszone wywołanie Supabase trzyma żądanie do przerwania przez klienta po 10 s. Wywołanie jest anulowane i nie zostaje żadna linia aplikacji.                                                                                                                                                                                                        | `global.fetch` z `AbortSignal.timeout` poniżej 10 s i log z trasą.                                                                     |
| PL5 | `src/pages/api/matches/[id]/log.ts:185,187`                                        | coverage-gap  | low     | 409 zatrzymuje kolejkę punktów na telefonie (wybór wersji), a serwer nie loguje, jak często ani dla jakiego meczu. Dotyczy też znanego fałszywego 409 po cofnięciu (test-plan §6.6).                                                                                                                                                                   | `console.warn` z `{matchId, userId, base_revision, revision}`.                                                                         |
| PL6 | `src/components/hooks/match-log-store.ts:110-120`, `send` w `match-notes-store.ts` | swallowed     | low     | `AbortSignal.timeout` jest wywoływane wewnątrz `try`. Przeglądarka bez tego API (Safari < 16) dostaje `TypeError` jako błąd sieci przy każdej synchronizacji i ponawia w nieskończoność. Punkty zostają tylko na telefonie.                                                                                                                            | Sprawdzić API przed `fetch` i zgłosić osobną przyczynę.                                                                                |
| PL7 | `match-notes-store.ts:202`                                                         | config        | low     | Log odrzucenia zawiera całe `op`, a więc treść notatki. Przyszły kanał błędów klienta przekazałby ją dalej.                                                                                                                                                                                                                                            | Logować tylko typ operacji, id i kod.                                                                                                  |

## 6. Rekomendowana kolejność poprawek

1. **Trasy Auth klasyfikują i logują błędy** (`classifyAuthError`, stałe kody w URL, `console.error` dla `unavailable`). Zamyka AU1, AU2, AU4, AU5, AU10, P6, P7. To mała zmiana w trzech plikach. Test regresji w `src/test-support/routes/` na fake'u Supabase (`AuthRetryableFetchError` ze statusem 0 → log i komunikat „spróbuj później”). _Ograniczenie:_ nie logować adresu e-mail.
2. **Brak konfiguracji jest głośny** (log i 503) **i łapie go smoke produkcyjny.** Zamyka PL1 (P5). Bez tego rollback w CI nie zadziała przy brakującym sekrecie.
3. **Wspólny helper `src/lib/log.ts`** z user id, trasą, statusem i kodem PostgREST, `cf-ray` i wersją, wołany `warn` na gałęziach „brak danych”. Zamyka PL2, PG1, PG2, M3, M4, N10, D1, D2 (log), AU6, PL5 i daje kontekst wszystkim pozostałym. _Ograniczenie:_ UUID zamiast maila, bez treści notatek.
4. **Odtworzenie logu przy wczytaniu `[id].astro`** z logiem przyczyny, jawny warunek dla `match.player`, `src/pages/500.astro`. Zamyka M1, M5, M6, M8 i P3.
5. **Kanał błędów klienta** (`POST /api/client-errors`, globalny handler, boundary wokół wysp). Zamyka P2, A2, PL6 (sygnał) i ślad urządzenia dla M1. _Ograniczenia:_ bez treści notatek (PL7), deduplikacja i limit na sesję.
6. **Limit czasu `fetch` do Supabase** (PL4).
7. **Callback potwierdzania maila** (AU3, AU7), jeśli potwierdzanie jest włączone na produkcji.
8. **Idempotencja startu meczu** (M2).
9. Pozostałe, lokalne: AU8, AU9, AU11, PG4, PG5, PG7, PG8, PG9, M9, PL3.

## 7. Zmiany od ostatniego audytu

Przyczyny źródłowe z 2026-11-26:

| #   | Przyczyna                                                    | Status                         | Dowód                                                                                                                                                                                                                           |
| --- | ------------------------------------------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Przeglądarka bez kanału raportowania                         | still open                     | Brak `/api/client-errors`, handlera i boundary. Logi przeniesione z hooków do `match-log-store.ts` i `match-notes-store.ts`.                                                                                                    |
| 2   | `getUser()` czytane jako user albo null                      | changed (częściowo naprawione) | Middleware klasyfikuje błąd i daje 503 z logiem (`middleware.ts:31-67`, `auth.ts:6-44`). Otwarte: brak konfiguracji bez logu (PL1), log bez `message` (AU6), trasy Auth bez klasyfikacji (AU1).                                 |
| 3   | Serwer loguje tylko 5xx, klient traktuje 4xx jako ostateczne | changed (częściowo naprawione) | Helpery `rejected()` z kontekstem dla 4xx; kolejki usuwają lub zatrzymują tylko przy znanych kodach (`match-sync.ts:86-145`, `match-notes.ts:239-246`). Otwarte: 0 wierszy w `delete.ts` i `tournament.ts`, 409 bez logu (PL5). |
| 4   | Brak wspólnego helpera logowania                             | still open                     | Trzy kopie `rejected()` i trzy kopie `saveFailed`, brak `src/lib/log.ts` (PL2).                                                                                                                                                 |
| 5   | Wyjątki obsługuje framework                                  | still open                     | Brak `500.astro`, `handler.js:188` bez zmian.                                                                                                                                                                                   |

Ustalenia ponownie sprawdzone:

| Poprzedni id       | Status                         | Dowód                                                                                                                                 |
| ------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| P1                 | fixed                          | `middleware.ts:31-67`: 503 `auth_unavailable` z logiem, JSON dla `/api/*`.                                                            |
| P2                 | still open                     | Brak boundary i handlera w `Layout.astro`.                                                                                            |
| P3                 | still open                     | Brak `src/pages/500.astro`.                                                                                                           |
| P4                 | still open                     | `render.js:69-80`; dotyczy też SSR wysp (M8).                                                                                         |
| P5                 | still open                     | `supabase.ts:6-8` bez zmian (PL1); ważność podniesiona, bo smoke produkcyjny tego nie łapie.                                          |
| P6                 | still open                     | `signin.ts:15-16`, `signup.ts:15-16` bez zmian (AU1, AU2).                                                                            |
| P7                 | changed                        | Bez zmian w kodzie, ale źródło auth-js pokazuje tryb, w którym ciasteczka zostają (AU4); ważność podniesiona do high.                 |
| P8                 | changed (częściowo)            | CI zapisuje SHA w komunikacie wdrożenia, logi nadal bez wersji.                                                                       |
| A2                 | changed                        | Nadal tylko konsola; ten sam alert pojawia się teraz także dla nieodtwarzalnego logu z serwera, bez logu serwera (M1).                |
| A3                 | changed (częściowo naprawione) | `rejected()` loguje 4xx z kontekstem, klient zatrzymuje się tylko na znanych kodach.                                                  |
| A11                | still open                     | `api/matches/index.ts:28-29`.                                                                                                         |
| N1                 | fixed                          | Kolejka notatek usuwa wpis tylko przy znanych kodach (`match-notes.ts:239-246`).                                                      |
| N4                 | still open                     | DELETE notatek i obserwacji zwraca 204 bez względu na wynik (`notes/[noteId].ts:108-112`, `observations/[observationId].ts:120-128`). |
| N10                | still open                     | `goals/[goalId].ts:59-61`.                                                                                                            |
| D1, D2             | still open                     | `delete.ts:26-28`, `tournament.ts:49-51`.                                                                                             |
| Pozostałe A, N i D | not re-checked                 | Obszary punktów, notatek i usuwania nie były w tym przebiegu audytowane.                                                              |

## 8. Metoda i ograniczenia

- **Agenci:** trzech audytorów obszarów (logowanie, zawodnicy i cele, start meczu) i audytor infrastruktury wspólnej, wszyscy tylko do odczytu, uruchomieni równolegle na commicie `2678a6f`.
- **Sprawdzone ręcznie:**
  - `signin.ts:13-17` przekierowuje z `error.message` bez logu;
  - `signout.ts:7` ignoruje wynik;
  - `supabase.ts:6-8` zwraca `null` bez logu;
  - `@supabase/ssr` ustawia `flowType: "pkce"` (`createServerClient.js:34`), a `src/` nie zawiera `exchangeCodeForSession`, `verifyOtp` ani `emailRedirectTo`;
  - `[id].astro` importuje tylko `parseMatchActions`, a `summary.astro` także `replayMatch`;
  - formularz `new.astro:73` nie blokuje wysłania;
  - `match-log-store.ts:117` wywołuje `AbortSignal.timeout` wewnątrz `try`;
  - `log.ts:185,187` zwraca 409 bez logu;
  - lokalnie `enable_confirmations = false`.

  Wszystkie twierdzenia się potwierdziły.

- **Ważności obniżone przy syntezie:**
  - PG1 z high na medium, bo zawodników nie da się usunąć, więc dotyczy to tylko regresji;
  - M2 z high na medium, bo to bardziej błąd produktu niż luka obserwowalności;
  - PL6 z medium na low, bo przeglądarki bez `AbortSignal.timeout` to rzadkość.
- **Połączone duplikaty:**
  - brak konfiguracji, zgłoszony przez czterech audytorów, to PL1;
  - `formData()` rzucające wyjątek, zgłoszone przez trzech, to PL3;
  - brak kontekstu w logach, zgłoszony przez trzech, to PL2;
  - `match.player` równe `null`, zgłoszone przez dwóch, to M5.
- **Przegląd całego repo (bez testów):**
  - puste `catch`: 0;
  - `catch` bez wiązania: 6, wszystkie z komentarzem i zdefiniowanym wynikiem;
  - `.catch(() => …)`: 0;
  - `console.error` i `console.warn`: 53 (34 serwer, 19 klient);
  - `throw`: 1 (`scoring.ts:8`).
- **Nie zweryfikowano:**
  - czy workerd rozwija `Error.cause` w `console.error`;
  - jak Workers Logs pokazują błąd strumienia z `controller.error`;
  - ustawienia potwierdzania maila, Site URL i SMTP na produkcji;
  - odsetek użytkowników z Safari < 16.
- **Dowód uruchomieniowy:** nie wykonano (wybór użytkownika: tylko statycznie). Brak harnessu sond.
