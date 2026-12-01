---
date: 2026-12-01T11:09:01+01:00
researcher: Claude (Opus 5.5)
git_commit: 941a7bc46c636c992f16f6c0b5e7dcf1e887d111
branch: main
repository: app_tennis
topic: "Etap 1 planu testów: poprawność wyniku i serwującego oraz odwracalność cofania (ryzyka #1 i #3)"
tags: [research, testing, scoring, undo, replayMatch, useMatchLog, ManualGameScore]
status: complete
last_updated: 2026-12-01
last_updated_by: Claude (Opus 5.5)
---

# Research: poprawność wyniku i cofania (etap 1 planu testów)

**Date**: 2026-12-01T11:09:01+01:00
**Researcher**: Claude (Opus 5.5)
**Git Commit**: 941a7bc46c636c992f16f6c0b5e7dcf1e887d111
**Branch**: main
**Repository**: app_tennis

## Research Question

Z `context/foundation/test-plan.md` §2 (Risk Response Guidance #1 i #3) i §3 (etap 1):

1. Jak powstaje stan po cofnięciu: odtworzenie dziennika czy odwrócenie zmiany? Jak traktowana jest poprawka serwującego i ręczny wynik gema? (#1)
2. Które przejścia i kombinacje (format × przewagi × ręczny gem × poprawka serwującego) nie są pokryte testami? (#3)
3. Jak napisać testy, które nie są tautologiczne i nie mają problemu wyroczni?

## Summary

- **Cofanie to odtworzenie dziennika, nie odwrócenie zmiany.** `undo()` zapisuje `log.actions.slice(0, -1)` (`src/components/hooks/useMatchLog.ts:291-296`). Ekran przelicza cały stan funkcją `replayMatch` z dziennika (`src/components/match/MatchRecorder.tsx:66-69`), a `replayMatch` jest czystą funkcją `(setup, actions)` bez stanu na poziomie modułu (`src/lib/services/scoring.ts:138-270`). Poprawka serwującego (`switch_server`) i ręczny wynik gema (`game_score`) to zwykłe akcje w tym samym dzienniku (`scoring.ts:16-19`), więc cofa się je tak samo jak punkt.
- **Wniosek dla ryzyka #1:** w ścieżce domenowej stan po „wykonaj, potem cofnij” jest z konstrukcji równy stanowi sprzed akcji. Jeśli serwujący po cofnięciu jest zły, to był zły już przed akcją. Ryzyko #1 sprowadza się więc do ryzyka #3, czyli poprawności `replayMatch` dla danego prefiksu, oraz do tego, czy `undo()` w hooku usuwa dokładnie ostatnią akcję. Hook to temat etapu 2 (localStorage i `fetch`).
- **Obecne testy cofania są tautologiczne.** Trzy asercje porównują `replay([...before, x].slice(0, -1))` z `replay(before)` (`src/lib/services/scoring.test.ts:220-224`, `434-438`). `[...before, x].slice(0, -1)` daje tablicę równą `before`, więc test przejdzie przy każdej implementacji `replayMatch`. To dokładnie anty-wzorzec z planu testów: „oczekiwany stan wyliczony tą samą funkcją, którą testujemy”.
- **Pokrycie formatów jest nierówne.** Najmocniej pokryty jest `best_of_3_sets` z przewagami. Brakuje m.in.: tie-breaka w formacie bez przewag, tie-breaka w secie decydującym `best_of_3_sets`, trzeciego seta i kolejności serwowania w tie-breaku w `short_sets`, `game_score` w tie-breaku krótkich setów oraz sekwencji mieszających `switch_server` z `game_score` (lista luk w „Detailed Findings”).
- **Przyczyna zgłoszenia „cofanie nie przywracało serwującego” (interview Q2) nie jest potwierdzona w kodzie.** W historii gita nie ma commitu, który naprawiałby cofanie serwującego (`git log --grep` dla „serw|server|undo|cofn”, sprawdzone 2026-12-01). Według bieżącego kodu cofnięcie nie może dać innego serwującego niż ten sprzed akcji. Zostaje to otwartym pytaniem do właściciela.

## Detailed Findings

### Mechanizm cofania (ryzyko #1)

- `MatchAction` ma dokładnie 3 warianty: `point`, `switch_server`, `game_score` (`src/lib/services/scoring.ts:16-19`).
- `replayMatch` buduje stan od zera z `setup.firstServer` i przechodzi po wszystkich akcjach (`scoring.ts:139-253`). Komentarz w kodzie: „Rebuilds the match from the full action log, so undo is just dropping the last action” (`scoring.ts:138`).
- W `scoring.ts` nie ma zmiennych na poziomie modułu poza stałymi (`POINT_LABELS`, `MAX_MATCH_ACTIONS`, `MAX_GAME_SCORE_POINTS`, `FORMAT_RULES`; `scoring.ts:3-41`). Obiekty `points` i `games` w pętli są zastępowane nowymi (`{ ...points, ... }`), a nie mutowane (`scoring.ts:186`, `246`), więc rekordy w `history` nie zmieniają się po zapisaniu.
- Hook: `record` dopisuje akcję, a `undo` odcina ostatnią. Obie metody wołają `changeActions`, które zapisuje dziennik w localStorage i uruchamia synchronizację (`useMatchLog.ts:211-223`, `283-296`). `undo` nic nie robi przy pustym dzienniku i podczas konfliktu (`useMatchLog.ts:292`).
- Ekran: `replayMatch` w `useMemo` z zależnością od `actions` (`MatchRecorder.tsx:66-69`). Przycisk „Cofnij” jest aktywny także po końcu meczu (`MatchRecorder.tsx:213`), co odpowiada planowi S-03 (`context/archive/2026-11-18-point-scoring-first-format/plan.md:41`).
- Panel ręcznego wyniku ma `key={actions.length}` (`MatchRecorder.tsx:246-248`), więc cofnięcie przy otwartym panelu montuje go od nowa z bieżącym wynikiem. Nieaktualny formularz po cofnięciu nie jest więc ryzykiem w tej ścieżce.
- Serwer przyjmuje krótszy dziennik po cofnięciu, gdy `base_revision` zgadza się z zapisaną rewizją (`src/pages/api/matches/[id]/log.ts:96-106`). Gdy rewizja się nie zgadza, a dziennik jest krótszy, zwraca konflikt 409 (`log.ts:133`, `167`). To należy do ryzyka #2 i etapu 2.

### Reguły wyniku i serwującego (ryzyko #3)

- Formaty: 3 identyfikatory w `FORMAT_RULES` (`scoring.ts:37-41`) × `withAdvantage` true/false = 6 wariantów z PRD (FR-004, `context/foundation/prd.md:64`; Business Logic, `prd.md:110-121`).
- Cel gema: zwykły gem do 4 punktów z przewagą 2 albo 1 (bez przewag), tie-break do `tiebreakTo` zawsze z przewagą 2 (`scoring.ts:115-121`). To zgadza się z PRD: „tie-break jest zawsze z przewagami” (`prd.md:121`).
- Serwujący:
  - zmienia się co gem (`scoring.ts:209`);
  - w tie-breaku kolejność A, B, B, A, A… od `tiebreakStarter` (`scoring.ts:98-100`, `255`);
  - po tie-breaku serwuje odbierający jego pierwszy punkt (`scoring.ts:200-201`);
  - super tie-break zaczyna następny w rotacji (`scoring.ts:163-172`);
  - `switch_server` w tie-breaku odwraca `tiebreakStarter`, a poza nim `server` (`scoring.ts:227-235`).
- Ręczny wynik gema ustawia punkty bieżącego gema i jest walidowany przez `isReachableGameScore` względem celu bieżącego gema (`scoring.ts:238-244`, `125-136`).
- Logika poza `scoring.ts`, która wpływa na wpisywany wynik: `ManualGameScore.tsx` ma niewyeksportowane czyste funkcje `initialProgress`, `chooseProgress` i wyliczenie wyniku „wygrany gem” (`ManualGameScore.tsx:43-60`, `105-111`). Bez przewag, przy przegrywającym na 40, wynik wynosi 4:3, a z przewagami 5:3. Te funkcje nie mają testów, bo leżą w komponencie. O tym, co trafia do dziennika, ostatecznie decyduje walidacja `isReachableGameScore` (`ManualGameScore.tsx:112`), więc błąd w nich da najwyżej zablokowany przycisk lub inny wpis, a nie niemożliwy stan.

### Istniejące testy i luki (stan na 941a7bc)

`src/lib/services/scoring.test.ts` ma 673 linie. Bloki `describe` i nazwy testów są w liniach 18–658. Pokryte (wg nazw testów):

| Obszar                                             | `best_of_3_sets` adv                               | `best_of_3_sets` no-adv                               | `short_sets` adv | `short_sets` no-adv | `two_sets_super_tiebreak` adv | `two_sets_super_tiebreak` no-adv |
| -------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------- | ---------------- | ------------------- | ----------------------------- | -------------------------------- |
| Gem (punkty)                                       | tak (`:63-75`)                                     | tak (`:77`)                                           | pośrednio        | tak (`:576`)        | pośrednio                     | brak                             |
| Set i przejście do tie-breaka                      | tak (`:122-160`)                                   | brak                                                  | tak (`:552-568`) | brak                | pośrednio                     | brak                             |
| Tie-break bez przewag w gemach (cel 7, przewaga 2) | —                                                  | brak testu `replayMatch` (tylko `gameTarget`, `:328`) | —                | brak                | —                             | brak                             |
| Set decydujący (3. set)                            | tak, start (`:172`), bez tie-breaka 6:6 w 3. secie | brak                                                  | brak 3. seta     | brak                | super tie-break (`:583-656`)  | brak                             |
| Rotacja serwującego i tie-break                    | tak (`:189-218`)                                   | brak                                                  | brak             | brak                | tak (`:590-601`, `:658`)      | brak                             |
| `game_score`                                       | tak (`:359-438`)                                   | tak (`:381-384`)                                      | brak             | brak                | tak (`:647`)                  | brak                             |
| Cofanie                                            | tautologiczne (`:220-224`, `:434-438`)             | brak                                                  | brak             | brak                | brak                          | brak                             |

Luki, które plan powinien rozważyć (bez rozstrzygania priorytetów):

1. **Cofanie z wyrocznią niezależną od `replayMatch`:** literalne oczekiwane wartości (wynik, gemy, sety, serwujący, `history.length`) przed akcją i po jej cofnięciu, dla akcji, która przekracza granicę: kończy gem, kończy set, kończy tie-break, otwiera tie-break lub super tie-break, kończy mecz, a także dla `switch_server` w tie-breaku i `game_score` kończącego gem.
2. **Tie-break w formacie bez przewag:** sekwencja 6:6 w gemach, potem 6:6 w punktach, i sprawdzenie, że 7:6 nie kończy tie-breaka, a 8:6 kończy.
3. **3. set w `best_of_3_sets` z tie-breakiem przy 6:6**, który kończy mecz.
4. **`short_sets`:** kolejność serwowania w tie-breaku przy 4:4, serwujący po tie-breaku, 3. set przy 1:1 w setach (format nie ma super tie-breaka, `scoring.ts:40`).
5. **Sekwencje mieszane:** `switch_server`, potem `game_score`, potem cofnięcie. Także `switch_server` tuż przed pierwszym punktem tie-breaka.
6. **Niezmiennik prefiksu, który nie jest tautologią:** stan po `n` akcjach z jednego przebiegu i rekord `history[k]` nie zmieniają się po dopisaniu kolejnych akcji, czyli `replay(prefix).history` jest prefiksem `replay(full).history`. Ten niezmiennik złapie mutowanie współdzielonych obiektów, a porównanie `slice` z tym samym wejściem tego nie zrobi.

### Wyrocznia (problem z planu testów)

- Obecne testy wyliczają oczekiwane wartości z komentarzy opisujących reguły, np. „12 games served P, O, …, O” (`scoring.test.ts:197`) oraz „7:5 and 3:6 take 21 games served P, O, …, P” (`scoring.test.ts:591`). Ten styl można rozszerzyć. Oczekiwane wartości są literałami, a nie wynikiem `replayMatch`.
- Pomocniki `points`, `games`, `evenGames`, `deuce`, `setAll`, `replay` (`scoring.test.ts:37-60`, `546-549`) budują sekwencje, nie oczekiwania. Można je dalej używać do tabel scenariuszy.

## Code References

- `src/lib/services/scoring.ts:16-19` — trzy rodzaje akcji
- `src/lib/services/scoring.ts:37-41` — reguły trzech formatów
- `src/lib/services/scoring.ts:98-100` — kolejność serwowania w tie-breaku
- `src/lib/services/scoring.ts:138-270` — `replayMatch`
- `src/lib/services/scoring.ts:175-221` — `closeGame`: zamknięcie gema, seta i tie-breaka oraz zmiana serwującego
- `src/lib/services/scoring.ts:227-235` — `switch_server`
- `src/lib/services/scoring.test.ts:220-224`, `434-438` — tautologiczne testy cofania
- `src/components/hooks/useMatchLog.ts:291-296` — `undo()` jako `slice(0, -1)`
- `src/components/match/MatchRecorder.tsx:66-69` — stan ekranu z `replayMatch`
- `src/components/match/MatchRecorder.tsx:246-248` — `key={actions.length}` w panelu ręcznego wyniku
- `src/components/match/ManualGameScore.tsx:43-60`, `105-111` — nietestowana logika panelu
- `src/pages/api/matches/[id]/log.ts:88-94` — serwer waliduje dziennik przez `replayMatch`

## Architecture Insights

- Wybrany model (dziennik akcji i pełne odtworzenie) sprawia, że odwracalność wynika z czystości funkcji, a nie z osobnej logiki cofania. Testy cofania na poziomie domeny mają więc sens tylko z literalnymi oczekiwaniami albo jako niezmiennik prefiksu. Porównanie `replay(x)` z `replay(x)` niczego nie dowodzi.
- `replayMatch` działa w trzech miejscach: na ekranie (`MatchRecorder.tsx:66`), na serwerze przy zapisie (`log.ts:88`) i w podsumowaniu (`summary.ts`, przez `history`). Jeden zestaw testów jednostkowych chroni więc wszystkie trzy ścieżki.
- Logikę z `ManualGameScore.tsx:43-60` da się przenieść do `src/lib/services/` i przetestować zgodnie z konwencją z CLAUDE.md. To decyzja dla planu, nie wymóg.

## Historical Context (from prior changes)

- `context/archive/2026-11-18-point-scoring-first-format/plan.md:93` — „poprawka serwującego też jest akcją i da się ją cofnąć”. Wspiera to bieżący kod (`scoring.ts:227-235`).
- `context/archive/2026-11-18-point-scoring-first-format/plan.md:150-154` — reguły serwującego (A, B, B, A, A; gem po tie-breaku dla odbierającego; `switch_server` od bieżącego miejsca). Wspiera to bieżący kod (`scoring.ts:98-100`, `200-201`, `227-235`).
- `context/archive/2026-11-18-point-scoring-first-format/plan.md:74` — „redo” i limit głębokości cofania poza zakresem. Wspiera to kod: brak redo, limit tylko `MAX_MATCH_ACTIONS` (`useMatchLog.ts:285`).
- `context/archive/2026-11-18-point-scoring-first-format/plan.md:198` — „odcięcie ostatniej akcji (cofnięcie) przywraca poprzedni stan” jako kryterium testu. Częściowo wspiera: testy istnieją, ale są tautologiczne (patrz wyżej).
- `context/archive/2026-11-18-point-scoring-first-format/reviews/impl-review.md:34` — cofnięcie i ponowienie zapisu z innym dziennikiem (`[P,P]` na serwerze, `[P]` wysłane) daje konflikt. To ryzyko #2, etap 2.

## Related Research

- Brak wcześniejszych `research.md` dla wyniku i cofania w `context/archive/` (sprawdzono foldery z 2026-11-18 i 2026-11-21 po plikach `research.md`; nie przeglądano pozostałych archiwów pod tym kątem).

## Open Questions

1. **Interview Q2 („cofanie nie przywracało serwującego”):** w jakiej sytuacji to wystąpiło i kiedy? Bieżący kod nie może tego zrobić w ścieżce domenowej. Możliwe przyczyny to wersja sprzed `93a8ab5`, rozbieżność oczekiwań (np. cofnięcie `switch_server` przywraca serwującego sprzed poprawki, a nie „właściwego”) albo konflikt synchronizacji z innym telefonem. Jeśli objaw jest powtarzalny, należy go odtworzyć przed planem (`/10x-frame`).
2. Czy przenieść logikę panelu (`initialProgress`, `chooseProgress`, wynik „wygrany gem”) do `src/lib/services/` i objąć ją etapem 1, czy zostawić poza zakresem?
3. Czy testy `useMatchLog.undo()` (usuwa dokładnie ostatnią akcję, także w trakcie wysyłki) należą do etapu 1, czy do etapu 2? Wymagają środowiska z localStorage i podstawionym `fetch`, które plan testów przypisuje etapowi 2 (`test-plan.md` §4).
4. Reguła krótkich setów: kod wymaga 2 gemów przewagi (4:3 gra dalej, 5:3 kończy; `scoring.ts:210`, test `scoring.test.ts:557-561`). PRD mówi tylko „set do 4 gemów, przy 4:4 tie-break do 7” (`prd.md:120`). Przy tie-breaku przy 4:4 wynik 5:3 to jedyny wynik powyżej 4 możliwy bez tie-breaka, więc reguła jest spójna. Warto jednak potwierdzić z właścicielem, czy tak liczy się na jego turniejach.
