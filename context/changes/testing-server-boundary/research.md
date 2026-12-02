---
date: 2026-12-02T13:52:50+01:00
researcher: Claude (Opus 5.5)
git_commit: 95919df
branch: main
repository: app_tennis
topic: "Etap 4 planu testów: granica serwera — walidacja wejścia (#6) i izolacja kont (#7)"
tags: [research, testing, api-routes, rls, smoke, supabase]
status: complete
last_updated: 2026-12-02
last_updated_by: Claude (Opus 5.5)
---

# Research: Etap 4 planu testów — granica serwera (ryzyka #6 i #7)

## Research Question

Ugruntować w kodzie ryzyka #6 i #7 z `context/foundation/test-plan.md` §2 oraz zweryfikować ich Risk Response Guidance:

- **#6**: serwer przyjmuje dziennik zdarzeń albo wynik gema, który klient by odrzucił, i zapisuje mecz w niemożliwym stanie. Wskazówka: trasa odrzuca takie dane odpowiedzią 4xx i niczego nie zapisuje; najtańsza warstwa „unit + smoke”; antywzorzec: walidacja formularza w przeglądarce zamiast trasy.
- **#7**: inne konto odczytuje lub zmienia mecze, notatki albo obserwacje właściciela. Wskazówka: 403/404 albo nic się nie zmienia na każdej tabeli z danymi meczu, także przez bezpośrednie wywołania Data API; najtańsza warstwa „smoke (już istnieje)”; antywzorzec: powielanie smoke w Vitest.

## Summary

- **#6 dla dziennika zdarzeń jest w dużej mierze zabezpieczone (zaobserwowane).** `log.ts` odtwarza cały wysłany dziennik funkcją `replayMatch` względem formatu zapisanego przy meczu i zwraca 400 przed zapisem (`src/pages/api/matches/[id]/log.ts:108-114`, zapis dopiero w `:116`). Klient i serwer używają tych samych funkcji (`replayMatch`, `isReachableGameScore`, `MAX_MATCH_ACTIONS`), a kody odrzuceń to jedna lista `LOG_REJECTION_CODES`. Nie znaleziono przypadku, który klient odrzuca, a serwer przyjmuje.
- **Wskazówka #6 wymaga trzech korekt:**
  1. Trasy formularzy (tworzenie meczu, nazwa turnieju, gracze, cele) odpowiadają na złe wejście **302 z `?error=<kod>`**, nie 4xx. 4xx zwracają tylko trasy JSON (log, notatki, obserwacje).
  2. Najtańszą brakującą warstwą jest **test trasy na fake'u Supabase** (`src/test-support/routes/`) z asercją `writes === 0`, a nie test jednostkowy. Funkcje walidujące mają już gęste testy w `scoring.test.ts`.
  3. Rzeczywista luka leży poza trasą: `authenticated` ma `update (events, revision)` na `matches` (`supabase/migrations/20261118120000_add_match_events.sql:11`), a ograniczenie w bazie sprawdza tylko, że `events` to tablica do 2000 elementów (`:5-8`). Właściciel może przez PostgREST zapisać niemożliwy dziennik własnego meczu z pominięciem `replayMatch` (wniosek z uprawnień; nie uruchamiano). Strony meczu ponownie parsują to, co odczytują, więc zły dziennik jest wykrywany, a nie wyświetlany jako poprawny.
- **#7: baza jest szczelna, a pokrycie testami częściowe (zaobserwowane).** Wszystkie 5 tabel (`players`, `matches`, `player_goals`, `match_observations`, `match_notes`) ma RLS z politykami `to authenticated` i `owner_id = (select auth.uid())`. `anon` ma `revoke all`, a tabele podrzędne mają złożone klucze obce `(…, owner_id)` do rodzica. Nie znaleziono dziury.
- **Wskazówka #7 jest nieprawdziwa w części „także przez Data API”.** `scripts/smoke.mjs` nie zawiera żadnego wywołania `rest/v1` (0 trafień). Wszystkie przypadki z drugim kontem idą przez trasy. Kilka tras najpierw robi `select`, więc polityki `update`/`insert` dla konta B nigdy nie są wykonywane. W takim przypadku poluzowanie 5 polityk nie dałoby czerwonego smoke (lista niżej).

## Detailed Findings

### #6 — walidacja wejścia na trasach

| Trasa                                        | Parser                                                     | Co sprawdza                                                                        | Złe wejście daje                                                                                                                                              | Zapis przed walidacją? |
| -------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `matches/index.ts` POST                      | `astro/zod` + `parseMatchStart`                            | uuid gracza, format z `MATCH_FORMATS`, przewagi, pierwszy serwujący, turniej ≤ 100 | 302 `/matches/new?error=<kod>` (`src/pages/api/matches/index.ts:5`, `:15`, `:24`); obcy lub nieistniejący gracz → 302 `player_not_found` (złożony klucz obcy) | nie                    |
| `[id]/log.ts` PUT                            | `astro/zod` (`:11-16`), `parseMatchActions`, `replayMatch` | patrz niżej                                                                        | 404/413/400 JSON `{error}`                                                                                                                                    | nie (`:108-116`)       |
| `[id]/tournament.ts` POST                    | zod uuid + `parseTournamentName`                           | uuid, nazwa 1–100                                                                  | 404 / 302 `summary?error=`                                                                                                                                    | nie                    |
| `[id]/delete.ts` POST                        | zod uuid                                                   | id                                                                                 | 404                                                                                                                                                           | nie                    |
| `notes/[noteId].ts` PUT/DELETE               | zod uuid×2, `parseNoteText`                                | id, rozmiar 4096, tekst 1–200                                                      | 404/413/400                                                                                                                                                   | nie                    |
| `observations/[observationId].ts` PUT/DELETE | zod uuid×2, `{goal_id: z.uuid()}`                          | id, rozmiar 1024, cel przez klucz obcy                                             | 404/413/400; obcy cel → 404 `goal_not_found`                                                                                                                  | nie                    |
| `players/*`, `players/[id]/goals/*`          | zod + `parsePlayerName` / `parseGoalText`, `canAddGoal`    | nazwa, tekst, limit 3 aktywnych celów (też trigger w bazie)                        | 302 `?error=` / 400 / 404                                                                                                                                     | nie                    |

Żadna z tych tras nie rzutuje danych `as string`. Trasy formularzy wywołują `request.formData()` bez `try`. Treść, która nie jest formularzem, prawdopodobnie daje więc 500, a nie 4xx (wniosek, nie sprawdzano).

**Co odrzuca `log.ts`** (`src/lib/services/scoring.ts`):

- `parseMatchActions` (`:301-321`): nieznana akcja, zły `winner`, nie-tablica, ponad 2000 akcji, `game_score` spoza liczb całkowitych 0–99. Wynik: 400 `invalid_log`. Nieznane klucze są usuwane (`:300`).
- `replayMatch`:
  - akcja po końcu meczu → `action_after_match_end` (`:224-226`);
  - wynik gema niezgodny z formatem → `invalid_game_score` (`:237-242`). `gameTarget` (`:115`) i `isReachableGameScore` (`:125-136`) uwzględniają tie-break do 7, super tie-break do 10 i gemy bez przewag dla wszystkich trzech formatów z `FORMAT_RULES` (`:37`).
- `switch_server` jest dozwolony w każdym miejscu, bo to korekta serwującego (decyzja produktowa, a nie luka).
- Wyniku seta nie da się wysłać, bo nie ma takiej akcji. Wynik seta i meczu wylicza odtworzenie.
- Niezgodny `base_revision` to zapis warunkowy: 200 przy idempotentnym ponowieniu albo rozszerzeniu, 409 bez zapisu przy konflikcie.

**Serwer a klient (zaobserwowane):**

- Klient używa tych samych funkcji: `ManualGameScore.tsx:76,95` używa `isReachableGameScore`, `MatchRecorder.tsx:67` używa `replayMatch`, a `match-log-store.ts:301` używa `MAX_MATCH_ACTIONS`.
- Serwer jest luźniejszy od UI tylko dla wyników **osiągalnych**. Ręczny wybór w UI daje przegranemu 0–40, a zwycięzcy 4 lub 5 (`manual-game-score.ts:55-57`). Serwer przyjmie każdy osiągalny wynik do 99, np. 12:10. To legalne wyniki, nie niemożliwe.
- Trasa obserwacji nie sprawdza, czy cel jest aktywny, więc serwer przyjmie obserwację zakończonego celu. Strona pokazuje zakończone cele tylko wtedy, gdy były już obserwowane (`src/pages/matches/[id].astro:93-94`). To drobiazg, nie niemożliwy stan meczu (wniosek).

**Ograniczenia w bazie:** `format in (...)`, `first_server in (...)`, `revision >= 0`, `events` jako tablica do 2000 elementów (`20261118120000_add_match_events.sql:5-8`) oraz długości tekstów. **Treści zdarzeń baza nie sprawdza.**

### #6 — istniejące pokrycie

- **`src/test-support/routes/log.test.ts`.** `REJECTION_CASES` ma 8 przypadków:
  - id spoza uuid;
  - brak meczu;
  - za duży `Content-Length`;
  - zły JSON;
  - brak `base_revision`;
  - zły `winner`;
  - punkt po końcu meczu;
  - niemożliwy wynik 5:2 w gemie z przewagami.

  Każdy przypadek sprawdza status, `{error}`, log ostrzeżenia bez treści dziennika i `fake.writes.matches === 0`. Osobny test przechodzi przez trasę każdym kodem z `LOG_REJECTION_CODES`.

- **`scoring.test.ts`.** Granice `parseMatchActions` (2000/2001, złe elementy, usuwanie kluczy, granice `game_score`), tabele `isReachableGameScore` oraz `invalid_game_score` i `action_after_match_end` dla gemów bez przewag, tie-breaków, krótkich setów i super tie-breaka.
- **`scripts/smoke.mjs`** (tryb pełny), na trasie logu:
  - nieznana akcja → `invalid_log`;
  - punkt po końcu → `action_after_match_end`;
  - niemożliwy wynik → `invalid_game_score`;
  - przewaga w meczu bez przewag na krótkich setach → `invalid_game_score`.

  Pozostałe trasy:
  - tworzenie: `format_invalid` i `advantage_invalid` (302);
  - turniej: `tournament_empty`;
  - notatki: `text_too_long` i `text_empty`;
  - obserwacje: `goal_not_found`.

  Brak zapisu smoke sprawdza tylko pośrednio, przez oczekiwaną kolejną rewizję.

- **Luki na poziomie trasy:**
  - w `log.test.ts` brakuje:
    - wyników zależnych od formatu (bez przewag, tie-break, super tie-break, krótkie sety);
    - ponad 2000 akcji;
    - `game_score` powyżej 99 albo ułamkowego;
    - `events`, które nie jest tablicą;
    - ujemnego lub ułamkowego `base_revision`;
    - sprawdzenia, że nieznane klucze są usuwane przed zapisem.
  - Nie ma testów tras dla notatek, obserwacji, tworzenia meczu ani turnieju. Notatki i obserwacje sprawdzają tylko testy kolejek.
  - Fake obsługuje wyłącznie łańcuchy zapytań tras log, notatki i obserwacje, a na pozostałe zgłasza „unsupported” (`src/test-support/fake-supabase.ts:1-4`, `:72-74`). Testy tras tworzenia i turnieju wymagają rozszerzenia fake'a o `insert` i `update(tournament_name)` na `matches`.

### #7 — RLS i uprawnienia

Wszystkie tabele mają `enable row level security`, polityki `to authenticated` z `owner_id = (select auth.uid())` oraz `revoke all … from anon`:

- `20261117120000_restrict_players_grants.sql:3`;
- `20261117140000_create_matches.sql:37`;
- `20261122120000_create_player_goals.sql:36`;
- `20261125120000_create_match_observations_and_notes.sql:73-74`.

`select` dla `authenticated` pochodzi z domyślnych uprawnień Supabase, bo nigdy go nie odebrano.

| Tabela             | SELECT                 | INSERT                                                         | UPDATE                                             | DELETE                                    |
| ------------------ | ---------------------- | -------------------------------------------------------------- | -------------------------------------------------- | ----------------------------------------- |
| players            | polityka + uprawnienie | polityka; uprawnienie na `(name)`                              | polityka; uprawnienie na `(name)`                  | brak polityki i uprawnienia               |
| matches            | polityka + uprawnienie | polityka; uprawnienie na kolumny formularza + `with_advantage` | polityka; `(events, revision)` i `tournament_name` | polityka + uprawnienie (`20261125160000`) |
| player_goals       | polityka + uprawnienie | polityka; `(player_id, text)`                                  | polityka (właściciel i aktywny); `(text, active)`  | brak                                      |
| match_observations | polityka + uprawnienie | polityka; `(id, match_id, player_id, goal_id)`                 | brak                                               | polityka + uprawnienie                    |
| match_notes        | polityka + uprawnienie | polityka; `(id, match_id, text)`                               | brak                                               | polityka + uprawnienie                    |

Żadna operacja nie ma uprawnienia bez polityki, a `owner_id` nie występuje w żadnym uprawnieniu `insert`. Tabele podrzędne wiążą właściciela złożonymi kluczami obcymi:

- notatki `(match_id, owner_id) → matches` (`20261125120000_…:30`);
- obserwacje: do meczu i do celu (`:16-17`);
- cele `(player_id, owner_id) → players`;
- mecze `(player_id, owner_id) → players`.

Notatka konta B z identyfikatorem meczu konta A daje więc błąd klucza obcego 23503. Ten sam błąd daje nieistniejący mecz, więc odpowiedź nie zdradza, czy id istnieje (wniosek ze schematu).

**Trasy i strony:** nic w `src` nie filtruje po `owner_id`. Klient używa klucza anon i sesji z ciasteczka (`src/lib/supabase.ts:9`), więc o dostępie decyduje wyłącznie RLS. Konto B na identyfikatorach konta A dostaje:

- 404 (odczyt albo zmiana z 0 wierszy, a w notatkach błąd klucza obcego);
- przekierowanie z błędem (usunięcie, turniej, zakończenie celu, start meczu);
- 204 bez zmian przy usunięciu notatki lub obserwacji.

### #7 — co sprawdza smoke

Wszystkie przypadki drugiego konta są wywołaniami tras w `fullSteps`. Logowanie konta B zaczyna się od `scripts/smoke.mjs:551`, a kroki ponownego odczytu przez konto A, potwierdzające brak zmian, są w `:629-654`.

| tabela.operacja                | przez trasę                         | ponowny odczyt przez A | przez Data API                                                                  |
| ------------------------------ | ----------------------------------- | ---------------------- | ------------------------------------------------------------------------------- |
| players.select / update        | :564, :565 → 404                    | :638-641               | brak                                                                            |
| player_goals.insert / update   | :566 → 404, :572 → `goal_not_found` | :642 (update)          | brak                                                                            |
| player_goals.select            | :571 (404 już na graczu)            | —                      | brak; polityka nieosiągana                                                      |
| matches.select                 | :582, :593-595                      | —                      | brak                                                                            |
| matches.update events          | :583 → 404                          | brak                   | brak; trasa robi najpierw `select`, polityka `update` nieosiągana               |
| matches.update tournament_name | :601                                | :649-653               | brak                                                                            |
| matches.insert z graczem A     | :588 → `player_not_found`           | —                      | brak                                                                            |
| matches.delete                 | :596                                | :654                   | brak                                                                            |
| match_observations.insert      | :611 → 404                          | brak                   | brak; trasa zatrzymuje się na `select` meczu, polityka i klucz obcy nieosiągane |
| match_observations.delete      | :623 → 204                          | :644-647               | brak                                                                            |
| match_notes.insert             | :616 → 404 (błąd klucza obcego)     | brak                   | brak                                                                            |
| match_notes.delete             | :622 → 204                          | :643                   | brak                                                                            |
| notes/observations select      | tylko przez 404 strony meczu        | —                      | brak                                                                            |
| anon na wszystkich tabelach    | tylko przekierowania middleware     | —                      | brak                                                                            |

**Skutek (wniosek):** poluzowanie którejkolwiek z tych 5 polityk nie dałoby czerwonego smoke:

- `select` na `match_notes`, `match_observations` i `player_goals`;
- `update` na `matches`;
- `insert` na `match_observations`.

Vitest nie ma testów własności, a fake Supabase świadomie obsługuje jednego właściciela („RLS is out of scope here”, `src/test-support/fake-supabase.ts:4`). Nie ma więc dziś duplikacji. Test RLS na fake'u byłby fałszywą ochroną.

## Code References

- `src/pages/api/matches/[id]/log.ts:11-16` — schemat zod id i `base_revision`
- `src/pages/api/matches/[id]/log.ts:108-116` — `replayMatch` przed `update`
- `src/lib/services/scoring.ts:37` — `FORMAT_RULES`
- `src/lib/services/scoring.ts:115`, `:125-136` — `gameTarget`, `isReachableGameScore`
- `src/lib/services/scoring.ts:224-242` — `action_after_match_end`, `invalid_game_score`
- `src/lib/services/scoring.ts:300-321` — `parseMatchActions`
- `src/pages/api/matches/index.ts:5`, `:15`, `:24` — odrzucenia jako 302 `?error=`
- `supabase/migrations/20261118120000_add_match_events.sql:5-11` — ograniczenie `events` (tablica ≤ 2000) i `grant update (events, revision)`
- `src/test-support/fake-supabase.ts:1-4`, `:72-74` — zakres fake'a
- `src/test-support/routes/log.test.ts` — `REJECTION_CASES`, `writes.matches === 0`
- `scripts/smoke.mjs:551-654` — drugie konto i ponowny odczyt przez konto A
- `.github/workflows/ci.yml:53-57` — `supabase.env` z `API_URL` i `ANON_KEY` dostępne w jobie `smoke`

## Architecture Insights

- Walidacja domenowa jest jednym zestawem czystych funkcji w `src/lib/services/`, używanym przez klienta i serwer. Ochrona przed rozjazdem klient/serwer wynika z budowy kodu, a nie z testów porównujących obie strony.
- Własność danych egzekwuje wyłącznie baza (RLS + złożone klucze obce). Trasy nie dublują tej logiki. Dlatego dowód izolacji musi trafić w bazę, a trasa ze wstępnym `select` zasłania politykę, którą miała sprawdzić.
- Kontrakt błędów jest dwojaki: trasy formularzy przekierowują z `?error=`, trasy JSON zwracają 4xx z `{error}`. Asercje testów muszą to rozróżniać.

## Historical Context (from prior changes)

- Smoke z dwoma kontami wybrano jako dowód izolacji w S-01 (`context/archive/2026-11-16-player-roster/plan-brief.md:26`). Przegląd S-01 zauważył, że gołe 404 dla konta B niczego nie dowodzi bez ponownego odczytu przez konto A (`player-roster/reviews/impl-review.md:66`). Stąd kroki `:629-654`.
- Bezpośredni dostęp przez PostgREST omawiano dotąd tylko dla właściciela omijającego walidację tras (przeglądy `point-scoring…` i `player-goals…`). Nie podjęto decyzji o teście Data API z drugim kontem.
- Lekcja „Uprawnienia tylko na kolumny z formularza” (`context/foundation/lessons.md`) wyjaśnia uprawnienia kolumnowe w macierzy wyżej.

## Open Questions

1. **Dziennik zapisany z pominięciem trasy (#6).** Czy zamknąć tę lukę w bazie, np. ograniczając `update (events, revision)` do funkcji `security definer` albo walidując zdarzenia triggerem? Czy uznać ją za zaakceptowaną, bo dotyczy tylko meczów właściciela, a strony wykrywają zły dziennik? To decyzja produktowa i zmiana kodu, więc poza zakresem etapu testów. Plan powinien ją nazwać, a nie testować.
2. **Warstwa dla Data API (#7).** Pasują dwie opcje:
   - blok bezpośrednich wywołań `rest/v1` w smoke z tokenem konta B (klucz anon i URL są już w `supabase.env` w CI);
   - plik pgTAP (`supabase test db`).

   Smoke jest tańszy przy 5 tabelach i nie dodaje nowego narzędzia. pgTAP mierzy polityki bezpośrednio, ale to nowa warstwa.

3. **Zakres testów tras (#6).** Czy dodać testy tras notatek i obserwacji (fake już je obsługuje)? Czy także tworzenia meczu i turnieju (wymaga rozszerzenia fake'a)? Odrzucenia tych tras pokrywa dziś tylko smoke.
4. **Treść, która nie jest formularzem, na trasach formularzy.** Prawdopodobnie daje 500. Do potwierdzenia jednym testem trasy, jeśli plan uzna to za część #6.

## Proponowane korekty planu testów §2

- **#6, sformułowanie odpowiedzi:** „4xx (trasy JSON) albo 302 z `?error=` (trasy formularzy), bez zapisu”, zamiast samego „4xx”.
- **#6, najtańsza warstwa:** „test trasy na fake'u Supabase z `writes === 0` plus istniejący smoke”, zamiast „unit”. Funkcje walidujące są już pokryte.
- **#6, potrzebny kontekst:** dopisać, że baza nie sprawdza treści `events`, a `authenticated` ma `update (events, revision)`.
- **#7, odpowiedź:** dopisać, że na Data API odmowa ma postać pustej tablicy, 0 zmienionych wierszy, 42501 albo 23503, i że konto A potwierdza ponownym odczytem brak zmian.
- **#7, najtańsza warstwa:** „smoke — przez trasy istnieje, przez Data API brak”.
- **#7, antywzorzec:** dopisać „test na fake'u Supabase udający test RLS”.
