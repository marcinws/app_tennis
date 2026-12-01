<!-- IMPL-REVIEW-REPORT -->

# Implementation Review: Poprawność wyniku i cofania

- **Plan**: context/changes/testing-score-and-undo/plan.md
- **Scope**: Full plan
- **Reviewed phases**: 1, 2, 3
- **Date**: 2026-12-01
- **Verdict**: APPROVED
- **Findings**: 0 critical, 2 warnings, 3 observations

## Verdicts

| Dimension           | Verdict |
| ------------------- | ------- |
| Plan Adherence      | PASS    |
| Scope Discipline    | PASS    |
| Safety & Quality    | WARNING |
| Architecture        | PASS    |
| Pattern Consistency | PASS    |
| Success Criteria    | PASS    |

## Findings

### F1 — Trzecia asercja testu cofania jest tautologiczna

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/services/scoring.test.ts:1031
- **Detail**: `replay([...before, action].slice(0, -1))` to to samo wejście co `replay(before)`, które linię 1023 już porównuje z `expectedBefore`. Asercja nie może się nie udać sama z siebie i łamie nową regułę z `test-plan.md` §6.1. Błąd pochodzi z planu (asercja 3 w fazie 1). Wartość testu dają literały „przed” i „po”.
- **Fix**: Usunąć asercję z linii 1031 i dopisać komentarz nad tabelą, że cofanie to odcięcie akcji, więc gwarancją są niezależne literały stanu przed i po akcji.
- **Decision**: FIXED

### F2 — Parametry punktów w serwisie panelu mają typ `number`

- **Severity**: ⚠️ WARNING
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/services/manual-game-score.ts:25, :35
- **Detail**: `chooseProgress(…, points: number)` i `wonGameScore(…, loserPoints: number, …)` przyjmują dowolną liczbę; np. `wonGameScore("player", 4, true)` daje niemożliwe 4:4. Walidacja `isReachableGameScore` w komponencie blokuje zapis, ale typ nie chroni wywołań.
- **Fix**: Zawęzić `loserPoints` do `(typeof LOSER_CHOICES)[number]`, a `points` do tego typu `| typeof AD`, i tak samo otypować stan w `ManualGameScore.tsx`.
- **Decision**: FIXED

### F3 — `fromDeuce` liczony w dwóch miejscach

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Architecture
- **Location**: src/components/match/ManualGameScore.tsx (opis), src/lib/services/manual-game-score.ts:36
- **Detail**: Komponent nadal liczy `loserPoints === 3` dla opisu, a serwis to samo dla wyniku. Zmiana jednego bez drugiego rozjedzie opis i zapisany wynik.
- **Fix**: Wyeksportować z serwisu `isFromDeuce(loserPoints)` i użyć go w obu miejscach.
- **Decision**: FIXED

### F4 — Testy cofania nie sprawdzają ostatniego rekordu `history`

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/services/scoring.test.ts (`undoView` w `describe("replayMatch: undo")`)
- **Detail**: `undoView` sprowadza `history` do długości; serwujący i zwycięzca ostatniego gema (używane w liście gemów i podsumowaniu) nie są sprawdzane w scenariuszach a–h, poza `manual` w g. Rekordy historii pokrywa osobny blok `replayMatch: history`.
- **Fix**: Dodać do literałów „po” pola `server` i `winner` ostatniego rekordu `history`.
- **Decision**: FIXED

### F5 — Brak przypadków brzegowych `initialProgress`

- **Severity**: 💬 OBSERVATION
- **Impact**: 🏃 LOW — quick decision; fix is obvious and narrowly scoped
- **Dimension**: Safety & Quality
- **Location**: src/lib/services/manual-game-score.test.ts:30-51
- **Detail**: Brakuje 3:3 (równowaga osiągnięta dokładnie), 4:3 (przewaga jednym punktem) i obcięcia, gdy jedna strona ma ≥3, a druga <3 (np. 4:1 nie występuje w grze, ale 3:1 tak).
- **Fix**: Dopisać 3:3 → 3:3, 4:3 → AD:3 i 3:1 → 3:1 do `it.each`.
- **Decision**: FIXED
