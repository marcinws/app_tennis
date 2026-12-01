# Poprawność wyniku i cofania: plan implementacji

## Overview

To etap 1 planu testów (`context/foundation/test-plan.md` §3), który obejmuje ryzyka #1 (cofanie) i #3 (wynik i serwujący). Tautologiczne testy cofania zastępujemy testami, w których oczekiwane wartości wynikają z reguł tenisa i są wpisane dosłownie. Uzupełniamy brakujące kombinacje formatów, a logikę panelu ręcznego wyniku przenosimy do serwisu domenowego i obejmujemy testami. Kod `scoring.ts` zmieniamy tylko wtedy, gdy nowy test wykaże błąd w regułach.

## Current State Analysis

Na podstawie `context/changes/testing-score-and-undo/research.md`:

- Cofanie polega na odtworzeniu dziennika. `undo()` zapisuje `actions.slice(0, -1)` (`src/components/hooks/useMatchLog.ts:291-296`), a ekran liczy stan od zera przez `replayMatch` (`src/components/match/MatchRecorder.tsx:66-69`, `src/lib/services/scoring.ts:138-270`). `switch_server` i `game_score` to zwykłe akcje dziennika (`scoring.ts:16-19`).
- Trzy obecne asercje cofania (`src/lib/services/scoring.test.ts:220-224`, `:434-438`) porównują `replay(x)` z `replay(x)`. Przeszłyby przy każdej implementacji.
- W macierzy 6 wariantów (3 formaty × przewagi) brakuje testów `replayMatch` dla:
  - tie-breaka w formacie bez przewag,
  - tie-breaka w 3. secie `best_of_3_sets`,
  - 3. seta krótkich setów,
  - kolejności serwowania w tie-breaku krótkich setów,
  - `game_score` w krótkich setach,
  - sekwencji `switch_server` z `game_score`.
- Panel ręcznego wyniku ma niewyeksportowaną, nietestowaną logikę w komponencie (`src/components/match/ManualGameScore.tsx:43-60`, `:105-111`).
- Obecne testy budują sekwencje pomocnikami `points`, `games`, `evenGames`, `deuce`, `setAll`, `replay` (`scoring.test.ts:37-60`, `:546-549`) i podają oczekiwania jako literały z komentarzem wyjaśniającym, skąd wynikają (np. `scoring.test.ts:197`, `:591`).

## Desired End State

- `npm test` przechodzi.
- `scoring.test.ts` nie zawiera porównania `replay([...before, x].slice(0, -1))` z `replay(before)`.
- Każda granica stanu z listy w fazie 1 ma test z dosłownym stanem przed akcją i po jej cofnięciu.
- Każdy z 6 wariantów formatu ma test tie-breaka z rotacją serwującego.
- Logika panelu leży w `src/lib/services/manual-game-score.ts` z testami, a komponent z niej korzysta.
- W `test-plan.md` §6.1 są wzorce testów sekwencji akcji i cofania.

Weryfikacja: `npm test`, `npm run lint`, `npx astro check` oraz celowe zepsucie reguł opisane w kryteriach faz.

### Key Discoveries:

- `scoring.ts:98-100`: kolejność serwowania w tie-breaku A, B, B, A, A… od `tiebreakStarter`.
- `scoring.ts:200-201`: po tie-breaku serwuje `other(tiebreakStarter)`.
- `scoring.ts:163-172`: super tie-break zaczyna serwujący, na którego przypada kolej.
- `scoring.ts:227-235`: `switch_server` w tie-breaku odwraca `tiebreakStarter`, a poza nim `server`.
- `scoring.ts:40`: `short_sets` nie ma super tie-breaka, więc przy 1:1 w setach grany jest pełny 3. set.
- `MatchRecorder.tsx:246-248`: panel ma `key={actions.length}`, więc cofnięcie montuje go od nowa. Nieaktualny formularz nie jest tu ryzykiem.
- `ManualGameScore.tsx:112`: każdy wynik z panelu przechodzi `isReachableGameScore` przed zapisem.

## What We're NOT Doing

- Testów `useMatchLog.undo()` (localStorage, `fetch`, cofanie w trakcie wysyłki) — należą do etapu 2 planu testów.
- Testów komponentów React i e2e.
- Zmiany reguły krótkich setów. Decyzja: set kończy się przy przewadze 2 gemów (4:3 gra dalej, 5:3 kończy), a przy 4:4 jest tie-break do 7. To zachowanie utrwalamy testami.
- Zmian w wyglądzie panelu ręcznego wyniku i w tym, jakie opcje pokazuje.
- Testów property-based z losowymi sekwencjami i nowej zależności (np. `fast-check`).
- Wyjaśniania przyczyny zgłoszenia z wywiadu poza warstwą domenową. Testy regresji go chronią, ale go nie diagnozują.

## Implementation Approach

Wyrocznia testów to reguły tenisa, nie `replayMatch`. Każdy oczekiwany stan jest literałem, a krótki komentarz wyjaśnia, skąd się bierze (liczba rozegranych gemów, kto serwował). Testy cofania sprawdzają oba kierunki: stan przed akcją jako literał i ten sam literał po odcięciu akcji z dłuższego dziennika. Odtworzenie bez akcji porównujemy z literałem, a nie z innym wywołaniem `replay`. Prawdziwy niezmiennik prefiksu dotyczy braku współdzielenia i mutacji między wywołaniami, a nie równości `f(x) = f(x)`.

Jeśli test wykaże rozbieżność z regułami, poprawka w `scoring.ts` idzie w tej samej fazie. Najpierw powstaje czerwony test, zgodnie z zasadami w CLAUDE.md.

## Faza 1: Cofanie z niezależną wyrocznią

### Overview

Zastąpić tautologiczne testy cofania testami granic stanu z literalnymi oczekiwaniami i dodać niezmiennik braku mutacji między wywołaniami. Pokrywa to ryzyko #1 i zgłoszenie z wywiadu („cofanie nie przywracało serwującego”) jako test regresji.

### Changes Required:

#### 1. Testy cofania na granicach stanu

**File**: `src/lib/services/scoring.test.ts`

**Intent**: Usunąć asercje z `:220-224` i `:434-438` i zastąpić je jednym blokiem `describe("replayMatch: undo", …)` z tabelą scenariuszy. Każdy scenariusz ma prefiks `before`, akcję i dosłowne oczekiwane pola przed akcją i po niej: `sets`, `games`, `points`, `inTiebreak`, `superTiebreak`, `server`, `winner`, `history.length`. Asercje:

1. `replay(before)` daje stan „przed”;
2. `replay([...before, action])` daje stan „po”, różny od „przed” przynajmniej w jednym polu;
3. `replay([...before, action].slice(0, -1))` daje literał stanu „przed”.

**Contract**: Scenariusze i wartości wyprowadzone z reguł. `setup` to `best_of_3_sets` z przewagami i pierwszym serwującym `player`, chyba że podano inaczej. Implementujący sprawdza każdą wartość z regułami w komentarzu, a nie przez uruchomienie kodu.

| #   | `before`                                                                                                  | akcja                 | przed                                                                             | po                                                           |
| --- | --------------------------------------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| a   | `points("player", 3)`                                                                                     | punkt dla zawodnika   | gemy 0:0, punkty 3:0, serwuje zawodnik                                            | gemy 1:0, serwuje przeciwnik                                 |
| b   | `games("player", 5)` + `points("player", 3)`                                                              | punkt dla zawodnika   | sety [], gemy 5:0, serwuje przeciwnik (6. gem)                                    | sety [6:0], gemy 0:0, serwuje zawodnik                       |
| c   | `evenGames(6)` + `points("player", 6)` + `points("opponent", 5)`                                          | punkt dla zawodnika   | tie-break 6:5, serwuje zawodnik (12. punkt w tie-breaku zaczętym przez zawodnika) | set 7:6 z tie-breakiem 7:5, serwuje przeciwnik               |
| d   | `evenGames(5)` + `games("player", 1)` + `points("opponent", 3)`                                           | punkt dla przeciwnika | gemy 6:5, punkty 0:3, bez tie-breaka, serwuje przeciwnik                          | tie-break przy 6:6, serwuje zawodnik                         |
| e   | `games("player", 11)` + `points("player", 3)`                                                             | punkt dla zawodnika   | zwycięzca brak, sety [6:0], gemy 5:0, serwuje przeciwnik (12. gem)                | zwycięzca zawodnik, 2 sety                                   |
| f   | `evenGames(6)` + `points("player", 1)`                                                                    | `switch_server`       | tie-break 1:0, serwuje przeciwnik                                                 | serwuje zawodnik                                             |
| g   | `games("player", 1)` + `points("opponent", 1)`                                                            | `game_score` 2:4      | gemy 1:0, punkty 0:1, serwuje przeciwnik                                          | gemy 1:1, serwuje zawodnik, `history.at(-1).manual === true` |
| h   | format `two_sets_super_tiebreak`: `games("player", 6)` + `games("opponent", 5)` + `points("opponent", 3)` | punkt dla przeciwnika | sety [6:0], gemy 0:5, punkty 0:3, serwuje przeciwnik (12. gem)                    | super tie-break do 10, sety [6:0, 0:6], serwuje zawodnik     |

#### 2. Niezmiennik braku mutacji między wywołaniami

**File**: `src/lib/services/scoring.test.ts`

**Intent**: Sprawdzić, że wynik `replayMatch` dla prefiksu nie zmienia się po odtworzeniu dłuższego dziennika (brak współdzielonych, mutowanych obiektów) i że `history` prefiksu jest prefiksem `history` pełnego dziennika. To złapie regresję, której porównanie `slice` nie wykryje.

**Contract**: Długi dziennik mieszany (punkty, `switch_server`, `game_score`, tie-break). Zapamiętaj `structuredClone(replay(prefix))`, potem wywołaj `replay(full)` i sprawdź, że wcześniejszy wynik jest nadal równy klonowi oraz że `replay(full).history.slice(0, n)` jest równe `replay(prefix).history`.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe przechodzą: `npm test`
- Celowe zepsucie zmiany serwującego po tie-breaku (`server = tiebreakStarter` w `scoring.ts:201`) daje czerwony scenariusz „c” w `npx vitest run src/lib/services/scoring.test.ts`; zmiana cofnięta
- Celowe zepsucie `switch_server` w tie-breaku (zmiana `server` zamiast `tiebreakStarter`) daje czerwony scenariusz „f”; zmiana cofnięta
- `scoring.test.ts` nie zawiera już wzorca `.slice(0, -1))).toEqual(replay(`
- Lint przechodzi: `npm run lint`

**Implementation Note**: Po zakończeniu tej fazy i przejściu weryfikacji automatycznej przejdź do fazy 2. Ta faza nie ma kroków ręcznych.

---

## Faza 2: Uzupełnienie kombinacji formatów

### Overview

Pokryć luki w macierzy 6 wariantów i sekwencje mieszane. Pokrywa to ryzyko #3.

### Changes Required:

#### 1. Tie-break i super tie-break bez przewag w gemach

**File**: `src/lib/services/scoring.test.ts`

**Intent**: Udowodnić regułę z PRD („tie-break jest zawsze z przewagami”, `prd.md:121`) na pełnej sekwencji, a nie tylko w `gameTarget`.

**Contract**:

- `noAdvantage`: `evenGames(6)` + 6 punktów dla zawodnika + 6 dla przeciwnika daje tie-break 6:6. Kolejny punkt dla zawodnika daje 7:6 i tie-break trwa. Jeszcze jeden kończy set: `{ player: 7, opponent: 6, tiebreak: { player: 8, opponent: 6 } }`.
- `two_sets_super_tiebreak` bez przewag: `setAll` + 9:9 + punkt dla zawodnika daje 10:9 bez zwycięzcy.

#### 2. Tie-break w 3. secie `best_of_3_sets`

**File**: `src/lib/services/scoring.test.ts`

**Intent**: Pokryć rozstrzygnięcie meczu tie-breakiem w secie decydującym.

**Contract**: `games("player", 6)` + `games("opponent", 6)` + `evenGames(6)` daje tie-break w 3. secie. Zaczyna go zawodnik, bo rozegrano 24 gemy, a 25. serwuje zawodnik. Następne 7 punktów dla zawodnika: zwycięzca zawodnik, `sets[2]` = `{ player: 7, opponent: 6, tiebreak: { player: 7, opponent: 0 }, superTiebreak: false }`.

#### 3. Krótkie sety

**File**: `src/lib/services/scoring.test.ts`, blok `replayMatch: short sets`

**Intent**: Pokryć rotację, tie-break, 3. set i `game_score` w formacie z 4 gemami.

**Contract**:

- `evenGames(4)`: kolejność serwowania po 0–4 punktach tie-breaka to zawodnik, przeciwnik, przeciwnik, zawodnik, zawodnik. Po wygranym tie-breaku (7 punktów zawodnika) serwuje przeciwnik.
- `games("player", 4)` + `games("opponent", 4)`: dwa sety, brak zwycięzcy, `superTiebreak: false`, gemy 0:0, serwuje zawodnik (rozegrano 8 gemów). Dodatkowe `games("player", 4)` daje zwycięzcę zawodnika i 3 sety.
- `evenGames(4)` + `game_score` 7:5 kończy set 5:4 z tie-breakiem 7:5. `game_score` 8:5 daje `invalid_game_score`.
- Bez przewag: tie-break przy 4:4 wymaga przewagi 2 (7:6 trwa, 8:6 kończy).

#### 4. Sekwencje mieszane

**File**: `src/lib/services/scoring.test.ts`

**Intent**: Pokryć współdziałanie poprawki serwującego z ręcznym wynikiem i z początkiem tie-breaka.

**Contract**:

- `[switch_server, game_score 4:0]`: `history[0]` ma `server: "opponent"` i `manual: true`, a po gemie serwuje zawodnik.
- `evenGames(6)` + `switch_server` przed pierwszym punktem tie-breaka: kolejność po 0–3 punktach to przeciwnik, zawodnik, zawodnik, przeciwnik. Rekord tie-breaka w `history` ma `server: "opponent"`.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe przechodzą: `npm test`
- Celowe zepsucie wymogu przewagi w tie-breaku (lead 1 przy `withAdvantage: false` w `gameTarget`) daje czerwony test tie-breaka bez przewag; zmiana cofnięta
- Celowe ustawienie `superTiebreakTo: 10` dla `short_sets` daje czerwony test 3. seta krótkich setów; zmiana cofnięta
- Lint przechodzi: `npm run lint`

**Implementation Note**: Jeśli któryś test wykaże rozbieżność z regułami, zatrzymaj się i pokaż ją użytkownikowi przed poprawką w `scoring.ts`.

---

## Faza 3: Wydzielenie logiki panelu ręcznego wyniku

### Overview

Przenieść czyste funkcje panelu do serwisu domenowego zgodnie z konwencją CLAUDE.md i objąć je testami. Uzupełnić wzorce w planie testów.

### Changes Required:

#### 1. Nowy serwis

**File**: `src/lib/services/manual-game-score.ts`

**Intent**: Przenieść bez zmiany zachowania `AD`, `LOSER_CHOICES`, `scoreFor`, `initialProgress`, `chooseProgress` oraz wyliczenie wyniku wygranego gema z `ManualGameScore.tsx:43-60` i `:105-111`, które staje się nazwaną funkcją.

**Contract**: Eksporty `AD`, `LOSER_CHOICES`, `initialProgress(points: Score): Score`, `chooseProgress(score: Score, side: Side, points: number): Score` oraz `wonGameScore(winner: Side, loserPoints: number, withAdvantage: boolean): Score`. Ta ostatnia przy `loserPoints === 3` daje 5:3 z przewagami i 4:3 bez przewag, a w pozostałych przypadkach 4:`loserPoints` (dla zwycięzcy). Plik nie importuje niczego z Astro ani React, tylko typy i `other` z `./scoring`.

#### 2. Komponent korzysta z serwisu

**File**: `src/components/match/ManualGameScore.tsx`

**Intent**: Usunąć lokalne definicje i importować je z serwisu. Opisy (`description`) i układ zostają bez zmian.

**Contract**: Zachowanie panelu identyczne jak dziś.

#### 3. Testy serwisu

**File**: `src/lib/services/manual-game-score.test.ts`

**Intent**: Literalne przypadki i przegląd wszystkich wyborów, który sprawdza, że panel nie zaproponuje wyniku, którego `isReachableGameScore` nie przyjmie.

**Contract**:

- `initialProgress`: 5:5 → 3:3, 6:5 → AD:3 (`{ player: 4, opponent: 3 }`), 4:6 → 3:AD, 2:1 → 2:1.
- `chooseProgress`: wybór AD dla zawodnika przy przeciwniku 2 → 4:3; wybór 2 dla zawodnika przy przeciwniku AD → 2:3.
- `wonGameScore`: (zawodnik, 3, przewagi) → 5:3, (zawodnik, 3, bez przewag) → 4:3, (przeciwnik, 1, przewagi) → 1:4.
- Dla obu `withAdvantage` i każdej strony: każdy `wonGameScore` dla `LOSER_CHOICES` jest osiągalny przy `gameTarget(false, 7, withAdvantage)` i wygrany. Każdy wynik `chooseProgress` z wyborów dostępnych w danym trybie (z AD tylko z przewagami) jest osiągalny i jeszcze nie wygrany.

#### 4. Wzorce w planie testów

**File**: `context/foundation/test-plan.md`, §6.1

**Intent**: Zastąpić wiersz „Wzorce sekwencji akcji i niezmiennika cofania: TBD” 2–3 punktami: literalna wyrocznia z komentarzem o rozegranych gemach, tabela scenariuszy cofania z `describe("replayMatch: undo")` jako wzorzec, zakaz porównywania `replay` z `replay` dla tego samego wejścia. Dopisać 2–3 linie w §6.6 o tym, czego nauczył etap 1.

**Contract**: Zmieniają się tylko §6.1 i §6.6. Status w tabeli §3 aktualizuje orkiestrator `/10x-test-plan`.

### Success Criteria:

#### Automated Verification:

- Testy jednostkowe przechodzą: `npm test`
- Typy przechodzą: `npx astro check`
- Lint przechodzi: `npm run lint`
- Celowa zmiana `wonGameScore` (5:3 → 4:3 także z przewagami) daje czerwony `npx vitest run src/lib/services/manual-game-score.test.ts`; zmiana cofnięta

#### Manual Verification:

- Na ekranie meczu panel „Wpisz wynik gema” działa jak przed zmianą: wybór AD, wygrany gem „po równowadze” z przewagami i „przy 40:40” bez przewag oraz wpis w tie-breaku

---

## Testing Strategy

### Unit Tests:

- Granice stanu przy cofaniu (faza 1, scenariusze a–h).
- Brak mutacji między wywołaniami `replayMatch` (faza 1).
- Macierz 6 wariantów: tie-break, 3. set, rotacja, `game_score` (faza 2).
- Logika panelu i zgodność jej wyników z walidacją (faza 3).

### Integration Tests:

- Brak. Cofanie w hooku to etap 2 planu testów.

### Manual Testing Steps:

1. Otworzyć trwający mecz, wpisać wynik gema przez panel w trybie „w trakcie” i „wygrany” z przewagami i bez nich, potem cofnąć.
2. Wpisać wynik tie-breaka przez panel.

## Performance Considerations

Brak. Testy jednostkowe na czystych funkcjach.

## Migration Notes

Brak.

## References

- Research: `context/changes/testing-score-and-undo/research.md`
- Plan testów: `context/foundation/test-plan.md` §2 (#1, #3), §3 (etap 1), §6.1
- Wcześniejsze reguły serwującego: `context/archive/2026-11-18-point-scoring-first-format/plan.md:150-154`
- Wzorzec testów: `src/lib/services/scoring.test.ts:188-218`, `:582-656`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Cofanie z niezależną wyrocznią

#### Automated

- [x] 1.1 Testy jednostkowe przechodzą: `npm test` — 5f83a35
- [x] 1.2 Celowe zepsucie zmiany serwującego po tie-breaku daje czerwony scenariusz „c”; zmiana cofnięta — 5f83a35
- [x] 1.3 Celowe zepsucie `switch_server` w tie-breaku daje czerwony scenariusz „f”; zmiana cofnięta — 5f83a35
- [x] 1.4 `scoring.test.ts` nie zawiera już wzorca `.slice(0, -1))).toEqual(replay(` — 5f83a35
- [x] 1.5 Lint przechodzi: `npm run lint` — 5f83a35

### Phase 2: Uzupełnienie kombinacji formatów

#### Automated

- [x] 2.1 Testy jednostkowe przechodzą: `npm test` — 66901a2
- [x] 2.2 Celowe zepsucie wymogu przewagi w tie-breaku daje czerwony test tie-breaka bez przewag; zmiana cofnięta — 66901a2
- [x] 2.3 Celowe ustawienie `superTiebreakTo: 10` dla `short_sets` daje czerwony test 3. seta krótkich setów; zmiana cofnięta — 66901a2
- [x] 2.4 Lint przechodzi: `npm run lint` — 66901a2

### Phase 3: Wydzielenie logiki panelu ręcznego wyniku

#### Automated

- [x] 3.1 Testy jednostkowe przechodzą: `npm test` — fe85818
- [x] 3.2 Typy przechodzą: `npx astro check` — fe85818
- [x] 3.3 Lint przechodzi: `npm run lint` — fe85818
- [x] 3.4 Celowa zmiana `wonGameScore` daje czerwony test serwisu; zmiana cofnięta — fe85818

#### Manual

- [x] 3.5 Panel „Wpisz wynik gema” działa na ekranie meczu jak przed zmianą — fe85818
