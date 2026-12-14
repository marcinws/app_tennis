# 10xDevs 4.0 — zgłoszenie 10xBuilder: Tennis Match Companion

Stan na 2026-12-08. Zgłoszenie obejmuje sam blok obowiązkowy 10xBuilder i idzie w terminie 3 (10 stycznia 2027, 23:59).

## Dane do formularza

| Pole                      | Wartość                                                                                                                                                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nazwa projektu            | Tennis Match Companion                                                                                                                                                                                                 |
| Zakres zgłoszenia         | 10xBuilder                                                                                                                                                                                                             |
| Termin                    | 3 (10 stycznia 2027, 23:59)                                                                                                                                                                                            |
| Repozytorium              | https://github.com/marcinws/app_tennis (publiczne, bez dodawania collaboratorów)                                                                                                                                       |
| Publiczny URL             | https://tennis-match-companion.marcin-wojcik-swidnik.workers.dev                                                                                                                                                       |
| Dostęp dla sprawdzających | Własna rejestracja e-mailem i hasłem, bez potwierdzania maila (`context/deployment/deploy-plan.md`, krok 3.2), albo konto demo `demo.tenis@example.com` z przykładowymi meczami (hasło tylko w formularzu, nie w repo) |
| Typ aplikacji             | Aplikacja webowa, mobile-first (telefon przy korcie)                                                                                                                                                                   |
| Dokumenty kontekstowe     | `context/foundation/` (PRD, roadmapa, stack, infrastruktura, plan testów)                                                                                                                                              |

## Opis projektu

Tennis Match Companion pozwala rodzicowi zapisać na telefonie cały mecz turniejowy dziecka i od razu podać mu wynik, gdy o niego zapyta.

**Problem.** Rodzic liczy punkty na kartce lub w notatkach telefonu, żeby pomóc dziecku, gdy pomyli wynik, a osobno notuje uwagi o technice. To rozprasza podczas meczu, a wynik i obserwacje z tego samego meczu lądują w różnych miejscach.

**Użytkownik.** Rodzic dziecka startującego w turniejach tenisowych. W MVP to autor projektu i drugi rodzic tego samego dziecka.

**Główny przepływ:**

1. Logowanie e-mailem i hasłem.
2. Wybór zawodnika, opcjonalnej nazwy turnieju, formatu meczu i pierwszego serwującego.
3. Zapis punktów jednym dotknięciem, z cofaniem i podpowiedzią serwującego, także bez sieci.
4. Zaznaczanie obserwacji przy celach zawodnika i krótkie notatki w trakcie meczu.
5. Podsumowanie po meczu: wynik, lista gemów, cele, obserwacje i notatki na jednym ekranie.

**Stack.** Astro 7 (SSR) z wyspami React 19, Tailwind 4 i shadcn/ui; Supabase (Postgres, Auth, RLS); hosting na Cloudflare Workers; testy w Vitest 5 i Playwright; CI/CD w GitHub Actions.

## Wymagania obowiązkowe 10xBuilder

Wszystkie pięć wymagań obowiązkowych i opcjonalny publiczny URL są spełnione.

| Wymaganie                      | Jak spełnione                                                                                                                                                                                                                  | Dowód w repo                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Kontrola dostępu               | Logowanie i rejestracja przez Supabase Auth; middleware przekierowuje niezalogowanych z chronionych stron. Dane widzi tylko właściciel konta: 5 tabel z włączonym RLS i 16 politykami na operację i rolę.                      | `src/middleware.ts`, `src/pages/api/auth/`, `supabase/migrations/`                                   |
| CRUD                           | Zawodnicy i ich cele: tworzenie, odczyt, edycja, usuwanie. Mecze: start, zapis przebiegu, uzupełnienie turnieju po meczu, historia, usunięcie po potwierdzeniu. Obserwacje i notatki z meczu.                                  | `src/pages/api/players/`, `src/pages/api/matches/`, `src/pages/players*.astro`, `src/pages/matches/` |
| Logika biznesowa               | Liczenie wyniku w trzech formatach (tie-break, super tie-break, krótkie sety; gemy z przewagami lub bez), cofanie, podpowiedź serwującego, walidacja ręcznego wyniku gema, limit trzech celów, kolejka synchronizacji offline. | `src/lib/services/scoring.ts`, `manual-game-score.ts`, `goals.ts`, `match-sync.ts`, `summary.ts`     |
| Dokumenty kontekstowe          | Shape notes, PRD, roadmapa (F-01 i S-01–S-09, wszystkie `done`), stack, infrastruktura, plan testów, lekcje; 22 zarchiwizowane zmiany z planami i 3 raporty audytu observability.                                              | `context/foundation/`, `context/archive/`, `context/audits/observability/`                           |
| Test z perspektywy użytkownika | Testy E2E w Playwright: przeładowanie trwającego meczu zachowuje wynik i serwującego; punkty zapisane bez sieci trafiają na serwer dokładnie raz; punkty z telefonu przeżywają zamknięcie karty offline.                       | `tests/e2e/seed.spec.ts`, `offline-sync.spec.ts`, `offline-reopen.spec.ts`                           |
| Publiczny URL (opcjonalny)     | Produkcja na Cloudflare Workers, wdrażana automatycznie z `main` po zielonych testach.                                                                                                                                         | https://tennis-match-companion.marcin-wojcik-swidnik.workers.dev                                     |

## Jak AI wspierało wytwarzanie

Cały projekt powstał z Claude Code i skillami kursu 10x, prowadzony od pomysłu do wdrożenia przez dokumenty w `context/`.

1. **Pomysł i zakres:** `/10x-shape` dał `shape-notes.md`, a `/10x-prd` z niego PRD (20 wymagań funkcjonalnych, NFR, logika biznesowa).
2. **Stack i infrastruktura:** `/10x-tech-stack-selector`, `/10x-bootstrapper` (szkielet `10x-astro-starter`) i `/10x-infra-research` (wybór Cloudflare Workers).
3. **Roadmapa:** `/10x-roadmap` podzielił MVP na fundament F-01 i dziewięć pionowych wycinków S-01–S-09.
4. **Każda zmiana we własnym folderze:** `/10x-new` → `/10x-research` → `/10x-plan` → `/10x-implement` (lub `/10x-tdd`) → `/10x-impl-review` → `/10x-archive`. W archiwum są 22 zmiany, wszystkie z planem i Progress z SHA commitów, 13 z raportem przeglądu implementacji.
5. **Jakość (moduł 3):** `/10x-test-plan` z etapami wdrażania testów, `/10x-e2e-setup` i `/10x-e2e` dla Playwright, `/10x-configure-hook` dla hooków agenta oraz `/10x-observability-audit` z weryfikacją poprawek.

**Reguły dla agenta.** `CLAUDE.md` opisuje architekturę, konwencje i twarde zasady (RLS na każdej tabeli, migracje przez PR, debugowanie: najpierw dowód i nieprzechodzący test). `context/foundation/lessons.md` zbiera powtarzające się reguły z przeglądów.

**Hooki Claude Code.** Po każdej edycji pliku `src/**/*.{ts,tsx}` uruchamia się `vitest related`, a na koniec tury pełne testy, `astro check` i ESLint; działanie hooków dowodzi test `src/test-support/agent-hooks.test.ts`.

## Testy, CI/CD i wdrożenie

Każdy push na `main` przechodzi testy na lokalnym Supabase, wdraża produkcję i sam robi rollback, gdy produkcyjny smoke nie przejdzie.

| Warstwa                    | Co sprawdza                                                                     | Gdzie                                                              |
| -------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Testy jednostkowe (Vitest) | Reguły liczenia wyniku, cofanie, formaty, cele, klasyfikacja błędów logowania   | `src/lib/services/*.test.ts`                                       |
| Testy integracyjne         | Kolejki synchronizacji na jsdom i prawdziwe trasy API na podstawionym Supabase  | `src/components/hooks/*-store.test.ts`, `src/test-support/routes/` |
| Testy E2E (Playwright)     | Przeładowanie meczu i praca bez sieci w prawdziwej przeglądarce                 | `tests/e2e/`                                                       |
| Smoke                      | Logowanie, wylogowanie i izolacja dwóch kont, także bezpośrednio przez Data API | `scripts/smoke.mjs`                                                |
| Bramka migracji            | Każda migracja z repo jest w bazie produkcyjnej przed wdrożeniem                | `scripts/check-migrations.mjs`                                     |

Razem 480 testów Vitest w 16 plikach i 3 scenariusze E2E; wszystkie przechodzą.

**Pipeline** (`.github/workflows/ci.yml`):

1. `ci`: lint, `astro check`, testy jednostkowe, build.
2. `smoke`: lokalny Supabase, smoke, testy E2E i dowód działania bramki migracji.
3. `deploy` (tylko `main`): bramka migracji przeciw produkcji, `wrangler deploy`, czekanie aż nowa wersja obsługuje ruch (nagłówek `X-Worker-Version`), produkcyjny smoke, przy porażce automatyczny `wrangler rollback`.

`main` jest chroniona: merge PR wymaga zielonych `ci` i `smoke`. Dziennik wdrożeń: `context/deployment/deploy-plan.md`.

## Lista kontrolna przed wysłaniem

- [x] `README.md` opisuje projekt, publiczny URL, główny przepływ i dokumenty kontekstowe.
- [x] Dostęp dla sprawdzających: własna rejestracja bez potwierdzania maila (krok 3.2 planu wdrożenia) albo konto demo z przykładowymi danymi: 3 zawodników, 6 meczów (5 zakończonych, 1 w trakcie).
- [ ] Przejść główny przepływ na produkcji z telefonu: rejestracja, zawodnik, mecz, podsumowanie, historia.
- [ ] Opcjonalnie dodać do README 2–3 zrzuty ekranu meczu i podsumowania.
- [ ] Wysłać formularz raz, z zakresem 10xBuilder, przed 10 stycznia 2027, 23:59 (formularz pojawia się w ostatnim tygodniu programu).
- [ ] Przez 2 tygodnie po terminie sprawdzać wiadomości na platformie; brak odpowiedzi oznacza zaliczenie.
