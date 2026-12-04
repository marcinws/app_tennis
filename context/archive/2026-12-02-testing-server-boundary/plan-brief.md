# Etap 4 planu testów: granica serwera — plan w skrócie

> Pełny plan: `context/changes/testing-server-boundary/plan.md`
> Research: `context/changes/testing-server-boundary/research.md`

## Co i po co

Etap 4 z `context/foundation/test-plan.md` zamyka dwa ryzyka:

- **#6:** serwer przyjmuje niemożliwy dziennik zdarzeń albo wynik gema;
- **#7:** inne konto odczytuje lub zmienia mecze, notatki albo obserwacje właściciela.

Research wykazał, że sama ochrona w kodzie i w bazie działa. Brakuje dowodów w testach: odrzucenia zależne od formatu nie są sprawdzane na poziomie trasy, a smoke nie sprawdza ani jednej polityki RLS bezpośrednio przez Data API.

## Punkt wyjścia

- **Trasa logu** odtwarza dziennik przez `replayMatch` przed zapisem.
- **`log.test.ts`** ma 8 odrzuceń, wszystkie w jednym formacie meczu.
- **Trasy notatek i obserwacji** nie mają testów tras.
- **Smoke** sprawdza drugie konto tylko przez trasy, a trasy, które najpierw odczytują mecz, zasłaniają 5 polityk RLS. Poluzowanie którejkolwiek z nich nie dałoby dziś czerwonego wyniku.

## Stan docelowy

- **Testy tras** odrzucają wyniki gemów niezgodne z formatem we wszystkich trzech formatach oraz granice parsowania dziennika. Każde odrzucenie ma parę z najbliższą poprawną wartością, którą trasa przyjmuje.
- **Notatki i obserwacje** mają testy tras, które przechodzą przez trasy każdym kodem odmowy i nic nie zapisują.
- **Smoke** wykonuje przez Data API próby konta B (GET, PATCH, DELETE, POST) i odczyt `anon` na każdej z 5 tabel. Konto A potwierdza odczytem, że nic się nie zmieniło. Celowe poluzowanie polityki daje czerwony wynik.

## Kluczowe decyzje

| Decyzja                                  | Wybór                                                      | Dlaczego                                                                                    | Źródło   |
| ---------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------- |
| Najtańsza warstwa dla #6                 | Test trasy na fake'u Supabase, nie unit                    | Funkcje walidujące mają już testy; brakuje dowodu na trasie                                 | Research |
| Kontrakt odmowy                          | 4xx dla tras JSON, 302 `?error=` dla formularzy            | Taki jest rzeczywisty kontrakt tras                                                         | Research |
| Luka zapisu `events` z pominięciem trasy | Nazwać w §6.6, nie testować, nie naprawiać w tym etapie    | Dotyczy tylko meczów właściciela; naprawa wymaga migracji, a test utrwalałby złe zachowanie | Plan     |
| Warstwa dla Data API (#7)                | Blok w istniejącym smoke                                   | Zero nowych narzędzi, działa w CI na lokalnym Supabase; pgTAP to nowa warstwa               | Plan     |
| Zakres testów tras                       | Log + notatki + obserwacje                                 | Fake już je obsługuje; tworzenie meczu i turniej pokrywa smoke                              | Plan     |
| Token Data API w smoke                   | Logowanie hasłem w GoTrue                                  | Ciasteczka `@supabase/ssr` są dzielone i kodowane, parsowanie byłoby kruche                 | Plan     |
| Asercja odmowy w Data API                | Dokładna treść (`[]`, 42501, 23503) + odczyt przez konto A | `[]` występuje też wewnątrz wiersza; sam status przepuściłby poluzowaną politykę            | Plan     |

## Zakres

**W zakresie:**

- `log.test.ts`: pary formatu i przypadki graniczne;
- nowe `notes.test.ts` i `observations.test.ts`;
- blok Data API w `scripts/smoke.mjs`;
- §6.4 i §6.6 planu testów oraz opis smoke w `CLAUDE.md`.

**Poza zakresem:**

- naprawa luki zapisu `events`;
- testy tras tworzenia meczu i turnieju;
- treść, która nie jest formularzem, na trasach formularzy (prawdopodobnie 500);
- pgTAP;
- zmiany trybu produkcyjnego smoke;
- jakiekolwiek zmiany kodu aplikacji i migracje.

## Podejście

Najpierw tanie testy Vitest na prawdziwych handlerach tras z fake'iem Supabase (asercje: status, kod, log bez danych użytkownika, `writes`). Potem smoke na żywym lokalnym stosie. Konto B uderza bezpośrednio w `rest/v1` z własnym tokenem, z odmową sprawdzaną po dokładnej treści. Konto A tym samym zapytaniem dostaje wiersz bez zmian, co jest też kontrolą pozytywną filtra.

## Fazy w skrócie

| Faza                          | Co dostarcza                                                | Główne ryzyko                                                              |
| ----------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------- |
| 1. Odrzucenia logu wg formatu | Pary odrzucony/przyjęty dla 3 formatów + granice parsowania | Prefiksy akcji do stanu 6:6 czy 1:1 w setach zbudowane z błędem            |
| 2. Trasy notatek i obserwacji | Testy tras z pokryciem `NOTES_REJECTION_CODES`              | Fake modeluje klucz obcy w uproszczeniu; prawdziwy klucz sprawdza smoke    |
| 3. Smoke przez Data API       | Kroki konta B i `anon` na 5 tabelach + kontrola konta A     | Rzeczywista postać odmowy (status, kod) różna od zakładanej w tabeli planu |
| 4. Dokumentacja               | §6.4, §6.6, opis smoke w `CLAUDE.md`                        | —                                                                          |

**Warunki wstępne:** lokalny Supabase przez Podmana i `.env` z kluczami lokalnymi (jak w etapie 3); gałąź i PR, bo push na `main` wdraża.

**Szacowany nakład:** 2–3 sesje na 4 fazy.

## Otwarte ryzyka i założenia

- Statusy HTTP dla 42501 i 23503 zapiszemy po pierwszym uruchomieniu. Zaobserwowana odmowa może zastąpić zakładaną, ale zapisany wiersz to dziura, a nie nowe oczekiwanie.
- Luka zapisu `events` pozostaje otwarta i jest tylko udokumentowana.

## Kryteria sukcesu (skrót)

- Zmiana reguły formatu albo mapowania błędu w trasie daje czerwony test trasy.
- Poluzowanie dowolnej polityki RLS na tabelach z danymi meczu daje czerwony smoke w CI.
- Następna zmiana dodająca trasę lub tabelę ma w §6.4 gotowy przepis na testy.
