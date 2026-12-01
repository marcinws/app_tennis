# Poprawność wyniku i cofania: brief planu

> Full plan: `context/changes/testing-score-and-undo/plan.md`
> Research: `context/changes/testing-score-and-undo/research.md`

## What & Why

To etap 1 planu testów, który obejmuje ryzyka #1 (cofnięcie nie przywraca dokładnie stanu, zwłaszcza serwującego) i #3 (zły wynik lub serwujący po serii przejść). Testy mają udowodnić, że wynik i serwujący zgadzają się z regułami tenisa we wszystkich 6 wariantach formatu, a każda akcja jest w pełni odwracalna.

## Starting Point

Cofanie odcina ostatnią akcję z dziennika, a ekran liczy stan od zera czystą funkcją `replayMatch`. Obecne testy cofania porównują `replay(x)` z `replay(x)`, więc niczego nie dowodzą. Kilka kombinacji formatów nie ma testów, a logika panelu ręcznego wyniku leży nietestowana w komponencie.

## Desired End State

Każda granica stanu ma test cofania z dosłownie wpisanym stanem przed akcją i po jej cofnięciu: koniec gema, seta, tie-breaka, otwarcie tie-breaka i super tie-breaka, koniec meczu, poprawka serwującego, ręczny wynik gema. Każdy wariant formatu ma test tie-breaka z rotacją serwującego. Logika panelu jest w `src/lib/services/manual-game-score.ts` z testami. Plan testów ma wzorce w §6.1.

## Key Decisions Made

| Decision                                         | Choice                                                  | Why (1 sentence)                                                                                       | Source   |
| ------------------------------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------- |
| Mechanizm cofania                                | Testujemy go przez `replayMatch`, bez osobnej logiki    | Cofanie to odcięcie akcji i ponowne odtworzenie, więc odwracalność zależy od poprawności `replayMatch` | Research |
| Wyrocznia                                        | Literały wyprowadzone z reguł z komentarzem             | Unika problemu wyroczni i tautologii `f(x) = f(x)`                                                     | Research |
| Zgłoszenie „cofanie nie przywracało serwującego” | Testy regresji z dosłownym serwującym na każdej granicy | Chronią przed błędem w logice wyniku, a w kodzie nie ma śladu tego błędu                               | Plan     |
| Panel ręcznego wyniku                            | Wydzielić do `src/lib/services/` i przetestować         | Konwencja CLAUDE.md; FR-007 powstaje w tym panelu                                                      | Plan     |
| `useMatchLog.undo()`                             | Poza zakresem, etap 2                                   | Wymaga localStorage i `fetch`, które przygotowuje etap 2                                               | Plan     |
| Reguła krótkich setów                            | Przewaga 2 gemów (5:3 kończy), tie-break przy 4:4       | Zgodna z obecnym kodem i krótkimi setami ITF                                                           | Plan     |

## Scope

**In scope:**

- testy cofania na 8 granicach stanu i niezmiennik braku mutacji;
- tie-break bez przewag, tie-break w 3. secie, krótkie sety (rotacja, 3. set, `game_score`), sekwencje mieszane;
- wydzielenie i testy logiki panelu;
- wzorce w `test-plan.md` §6.1 i §6.6.

**Out of scope:**

- testy hooka i kolejki synchronizacji;
- testy komponentów React i e2e;
- zmiana reguł formatów;
- testy property-based i nowe zależności.

## Architecture / Approach

Testy są jednostkowe, w Vitest, obok kodu (`src/lib/services/*.test.ts`), i korzystają z istniejących pomocników sekwencji (`points`, `games`, `evenGames`, `setAll`). Oczekiwania zawsze są literałami. Kod `scoring.ts` zmienia się tylko po czerwonym teście, który wykaże rozbieżność z regułami, i dopiero po pokazaniu jej użytkownikowi.

## Phases at a Glance

| Phase                               | What it delivers                                                             | Key risk                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1. Cofanie z niezależną wyrocznią   | Scenariusze a–h z literałami, niezmiennik braku mutacji, usunięte tautologie | Błędnie wyprowadzony literał; łagodzi to komentarz z rachunkiem gemów |
| 2. Uzupełnienie kombinacji formatów | Pełne pokrycie tie-breaka i rotacji w 6 wariantach                           | Test wykaże błąd reguł; wtedy stop i decyzja użytkownika              |
| 3. Wydzielenie logiki panelu        | `manual-game-score.ts` z testami, panel bez zmian, wzorce w planie testów    | Niezamierzona zmiana zachowania panelu; sprawdzana ręcznie            |

**Prerequisites:** brak; Vitest jest skonfigurowany (`vitest.config.ts`).
**Estimated effort:** ~1–2 sesje w 3 fazach.

## Open Risks & Assumptions

- Zgłoszenie z wywiadu mogło dotyczyć innej warstwy (synchronizacja, dwa telefony). Te testy jej nie zdiagnozują; zajmą się tym etapy 2 i 3.
- Zakładamy, że turnieje liczą krótkie sety z przewagą 2 gemów.

## Success Criteria (Summary)

- `npm test` jest zielony, a celowe zepsucie reguł serwującego, przewag w tie-breaku i formatu krótkich setów daje czerwone testy.
- W testach nie ma porównań `replay` z `replay` dla tego samego wejścia.
- Panel ręcznego wyniku działa na ekranie meczu jak wcześniej.
