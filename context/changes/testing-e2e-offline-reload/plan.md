# Testy E2E offline i przeładowania w trakcie meczu (etap 3): plan implementacji

## Overview

Etap 3 z `context/foundation/test-plan.md` (ryzyka #2 i #4). Dodajemy pierwsze testy E2E w Playwright, uruchamiane w prawdziwej przeglądarce na buildzie produkcyjnym (`npm run preview`) z lokalnym Supabase. Udowadniają dwie rzeczy:

- punkty zapisane bez sieci trafiają na serwer po powrocie sieci, także gdy karta została zamknięta bez sieci i otwarta ponownie z siecią;
- po przeładowaniu ekran pokazuje kopię z telefonu, a świeże urządzenie (kontekst bez `localStorage`) po synchronizacji pokazuje ten sam wynik i tego samego serwującego.

Testy stają się bramką w CI (krok joba `smoke`, od którego zależy `deploy`). Na końcu `test-plan.md` dostaje wzorzec E2E w §6.3 i poprawione brzmienie ryzyk #2 i #4 w §2.

## Current State Analysis

Z `research.md`:

- **Brak service workera, z decyzji produktowej** (PRD `context/foundation/prd.md:133`; S-03 `context/archive/2026-11-18-point-scoring-first-format/plan.md:71`). Każda strona jest renderowana na serwerze, a middleware wywołuje `getUser()` przy każdym żądaniu (`src/middleware.ts:33-36`). Przeładowanie bez sieci kończy się stroną błędu przeglądarki. Obietnica produktu brzmi: zapis działa przy otwartej karcie, a punkty z telefonu wracają po ponownym otwarciu z siecią.
- **Stan po przeładowaniu.** `[id].astro` przekazuje `events` i `revision` z serwera do `MatchRecorder` (`src/pages/matches/[id].astro:130-139`). Przed hydracją ekran pokazuje stan serwera ze statusem „Wczytywanie zapisu z telefonu…” (`src/components/match/MatchRecorder.tsx:287`). `start()` czyta `match-log:<id>`, a `chooseInitialLog` wybiera kopię `pending` zamiast serwera (`src/lib/services/match-sync.ts:77-82`).
- **Wykrywanie sieci.** Aplikacja nie czyta `navigator.onLine`. Brak sieci rozpoznaje po wyjątku `fetch` (status „Czeka na sieć — punkty są na telefonie”), a powrót obsługuje przez zdarzenie `online` → `sync()` (`src/components/hooks/match-log-store.ts:214-216`, `:282`). Bez tego zdarzenia zostaje backoff do 30 s (`match-sync.ts:150-153`).
- **Pokrycie z etapu 2.** Testy integracyjne (`src/components/hooks/*-store.test.ts`) pokrywają już logikę kolejki: macierz odpowiedzi, liczbę zapisów, 409, `keepServer`, `:discarded` i przeładowanie jako `stop()`/`start()`.
- **Infrastruktura.** Lokalny Supabase ma wyłączone potwierdzenie e-mail (`supabase/config.toml:209`) i limit 30 rejestracji i logowań na 5 minut na IP (`:190`). Smoke tworzy konto, gracza i mecz przez API z nagłówkiem `Origin` (`scripts/smoke.mjs:49-63`, `:116-141`, `:240-265`). Job `smoke` w CI uruchamia Supabase, build i preview na porcie 4321 (`.github/workflows/ci.yml:46-66`). Playwright nie jest zainstalowany ani skonfigurowany.

## Desired End State

- `npm run test:e2e` uruchamia lokalnie Playwright (Chromium) na preview z lokalnym Supabase. Jedno konto powstaje w projekcie `setup` i trafia do `storageState`.
- Dwie specyfikacje E2E (E1, E2) są zielone. Każda ma kontrolę celowego zepsucia, która daje czerwony test.
- CI uruchamia E2E w jobie `smoke` po smoke. Przy błędzie raport Playwright trafia do artefaktów, a `deploy` się nie wykona.
- `test-plan.md` ma:
  - wzorzec dodawania testu E2E w §6.3;
  - poprawione §2 dla #2 i #4;
  - wiersz e2e w §4 i aktywną bramkę w §5;
  - notatkę etapu w §6.6;
  - etap 3 w §3 ze statusem `complete`.

### Key Discoveries:

- Wynik i serwującego da się sprawdzić bez `data-testid`:
  - tabela `getByRole("table", { name: "Wynik meczu" })` (`MatchRecorder.tsx:95-96`);
  - tekst „Serwuje: {imię | Przeciwnik}” (`:71`, `:181`);
  - status `role="status"` zawężony do regionu „Zapis meczu” (`:93`, `:283-288`), bo `MatchNotes` ma drugi `role="status"` (`MatchNotes.tsx:219`).
- Przycisk „Cofnij” wymaga `exact: true`, bo `MatchNotes` ma „Cofnij obserwację…”. Pole hasła wymaga `getByLabel("Password", { exact: true })`, bo przycisk podglądu ma `aria-label="Show password"`.
- `storageState` zapisuje też `localStorage`. Projekt `setup` zapisuje stan zaraz po logowaniu, zanim powstanie jakakolwiek kopia meczu, więc świeży kontekst z tego pliku nie ma `match-log:*`.
- W CI `npm run preview` startuje w tle w kroku smoke (`ci.yml:61-64`) Astro 7 pozwala na jeden preview na projekt, a konfiguracja Playwright w CI nie używa cudzego serwera (`reuseExistingServer: !CI`), więc przed E2E krok `npx astro preview stop` zatrzymuje preview ze smoke (faza 4).

## What We're NOT Doing

- **E3 — dwa telefony i alert konfliktu.** Logikę 409 i `keepServer` pokrywa etap 2. UI alertu zostaje przy ręcznym teście (S-03 `plan.md:498`). Niski przyrost sygnału względem kosztu.
- **Przeładowanie bez sieci.** Daje stronę błędu przeglądarki z założenia produktu (brak service workera). Nie testujemy tego ani nie dodajemy service workera.
- **Macierz odpowiedzi serwera w E2E** (4xx, 5xx, 503 `auth_unavailable`, 409, liczba zapisów). To już robią testy integracyjne etapu 2.
- **Ścieżka prawdziwej utraty sieci** (zawieszony `fetch` 10 s, brak zdarzenia `online`, backoff). `setOffline` jej nie odtwarza. Timeout i backoff pokrywają fake timery w etapie 2.
- **Notatki i obserwacje w E2E.** Ryzyka #2 i #4 dotyczą wyniku. Kolejkę notatek pokrywa etap 2.
- **Inne przeglądarki niż Chromium**, testy wizualne i snapshoty (§7 planu testów).
- **Zmiany w kodzie aplikacji.** Cicha utrata cofnięcia z drugiego telefonu przy rozszerzeniu (`log.ts:151-166`) i niespójności kolejek z researchu (`retryNow`, uszkodzona kopia) idą do osobnych zmian.
- **Osobny job CI dla E2E** i hooki agenta (etap 5 planu testów).

## Implementation Approach

Konfigurację robi skill `/10x-e2e-setup`, który zna przepis (webServer, `storageState`, trace, seed test, `test-stack.md`). Fazy E1 i E2 prowadzi `/10x-e2e` (plan → generate → review → verify) na wspólnym `## Progress`. Każda specyfikacja ma wyrocznię z reguł tenisa, a nie z implementacji:

- po 4 punktach zawodnika gem wygrywa zawodnik;
- serwis przechodzi na przeciwnika, bo serwował zawodnik (`first_server: player`).

Zdublowany lub zgubiony punkt zmienia wynik albo serwującego w świeżym kontekście. Dopiero potem CI, na gałęzi przez PR (push na `main` wdraża produkcję), a na końcu dokumentacja.

## Critical Implementation Details

- **Hydracja przed asercją.** Po każdym `goto` lub `reload` asercję wyniku robi się dopiero, gdy status w regionie „Zapis meczu” przestał być „Wczytywanie zapisu z telefonu…”. Przedtem tabela pokazuje stan serwera z SSR, co w E2 dałoby fałszywy wynik.
- **Offline dotyczy kontekstu.** `context.setOffline(true)` blokuje też nawigację. Strony meczu nie da się otworzyć offline, więc w E2 kartę zamyka się offline, a nową otwiera się po `setOffline(false)` w tym samym kontekście (to samo `localStorage`).
- **Jedno konto na przebieg.** Smoke i E2E razem nie mogą przekroczyć 30 rejestracji i logowań na 5 minut (`supabase/config.toml:190`). Każdy test tworzy własnego gracza i mecz przez UI, ale nie nowe konto.

## Phase 1: Konfiguracja Playwright

### Overview

Wykonana przez `/10x-e2e-setup`, nie przez `/10x-implement`. Instaluje Playwright, konfiguruje uruchamianie na preview z lokalnym Supabase, zakłada konto w projekcie `setup` i zostawia zielony seed test oraz `context/foundation/test-stack.md`.

### Changes Required:

#### 1. Zależność i skrypt

**File**: `package.json`, `package-lock.json`

**Intent**: Dodać `@playwright/test` jako devDependency i skrypt uruchamiający E2E.

**Contract**: skrypt `test:e2e` → `playwright test`. Jeśli `npm install` wymaga nowego wpisu w `allowScripts`, odnotuj to i zatwierdź zgodnie z CLAUDE.md. Przeglądarkę instaluje osobno `npx playwright install chromium`.

#### 2. Konfiguracja

**File**: `playwright.config.ts`

**Intent**: Testy w Chromium na produkcyjnym buildzie, z jednym kontem w `storageState`, trace i zrzutami przy błędzie.

**Contract**:

- `testDir: "./tests/e2e"`, pliki `*.spec.ts`, poza `src/` (Vitest bierze tylko `src/**/*.test.ts`);
- port z `E2E_PORT`, domyślnie 4321; `baseURL` z tego portu; `.env` wczytywany przez `process.loadEnvFile`;
- `webServer` z `npm run build && npm run preview -- --port $E2E_PORT`, `ASTRO_PREVIEW_BACKGROUND=1` (Astro 7 inaczej odpina preview do tła) i `reuseExistingServer: !process.env.CI`;
- projekt `setup` przed projektem `chromium`, który używa `storageState` z `playwright/.auth/user.json`;
- `trace: "on-first-retry"`, zrzut przy błędzie, `retries` tylko w CI.

#### 3. Konto testowe i seed test

**File**: `tests/e2e/auth.setup.ts`, `tests/e2e/seed.spec.ts`

**Intent**: Projekt `setup` loguje się przez formularz `/auth/signin` kontem z `E2E_USERNAME` / `E2E_PASSWORD` (`.env`, konto istnieje tylko w lokalnym Supabase) i zapisuje `storageState`. Seed test chroni ryzyko #4 w wariancie z siecią: gracz i mecz przez UI, 4+1 punktów, przeładowanie, ten sam wynik i serwujący, potem usunięcie meczu.

**Contract**: jedno logowanie na przebieg, bez rejestracji. `playwright/.auth/`, `playwright-report/` i `test-results/` w `.gitignore`.

> ADAPT (setup, 2026-12-02): plan zakładał `e2e/`, rejestrację przez API i `reuseExistingServer: true`. `/10x-e2e-setup` ustalił `tests/e2e/`, logowanie przez UI kontem z `.env` i `reuseExistingServer` tylko poza CI. Gracz i mecz w testach powstają przez UI (jak w seedzie), nie przez API.

#### 4. Opis stosu testów

**File**: `context/foundation/test-stack.md`

**Intent**: Zapis skilla `/10x-e2e-setup`: wersja Playwright, polecenia, wymagania (lokalny Supabase, `.dev.vars`), port, sposób logowania.

**Contract**: format według skilla.

### Success Criteria:

#### Automated Verification:

- Seed test przechodzi na lokalnym Supabase: `npm run test:e2e`
- Testy jednostkowe i integracyjne bez zmian (Vitest nie bierze `tests/e2e/`): `npm test`
- Lint obejmuje nowe pliki i przechodzi: `npm run lint`
- Typy przechodzą: `npx astro check`

#### Manual Verification:

- `context/foundation/test-stack.md` opisuje, jak uruchomić E2E od zera (Supabase, `.dev.vars`, instalacja Chromium)

**Implementation Note**: Faza wykonywana przez `/10x-e2e-setup`. Po jej zakończeniu wiersze Progress fazy 1 zaznacza `/10x-e2e` albo `/10x-implement` przy commicie.

---

## Phase 2: E1 — offline, potem online, potem świeży kontekst

### Overview

Pierwsza specyfikacja ryzyka #2 przez `/10x-e2e`. Punkty zapisane bez sieci trafiają na serwer po powrocie sieci, a świeże urządzenie widzi dokładnie ten sam wynik i serwującego.

### Changes Required:

#### 1. Pomocnik meczu

**File**: `tests/e2e/support/match.ts`

**Intent**: Utworzyć gracza i mecz przez API w kontekście zalogowanym, jak smoke (`scripts/smoke.mjs:116-141`, `:263-265`), i zwrócić id meczu oraz imię gracza.

**Contract**: unikalne imię gracza na test; mecz `best_of_3_sets`, `with_advantage: true`, `first_server: player`; nagłówek `Origin` przy formularzach; id meczu z przekierowania na `/matches/<uuid>`.

#### 2. Specyfikacja E1

**File**: `tests/e2e/offline-sync.spec.ts`

**Intent**: Sprawdzić zachowanie i regresje opisane niżej.

- **Asertowane zachowanie.**
  1. Otwarcie meczu i czekanie na status „Zapisano”.
  2. `setOffline(true)`, potem 4 punkty zawodnika i 1 punkt przeciwnika.
  3. Status „Czeka na sieć — punkty są na telefonie”. Tabela pokazuje gemy 1:0, punkty 0:15 i „Serwuje: Przeciwnik”.
  4. `setOffline(false)` daje status „Zapisano”, a klucz `match-log:<id>` znika z `localStorage`.
  5. Nowy kontekst z tym samym `storageState` (bez kopii) otwiera mecz i po hydracji pokazuje ten sam wynik i serwującego.
- **Wykrywana regresja.**
  - Punkty zgubione albo zdublowane przy powrocie sieci: świeży kontekst pokazuje inny wynik lub serwującego.
  - Brak reakcji na zdarzenie `online`: status nie wraca do „Zapisano” w czasie asercji.
- **Źródło w researchu**: „Wykrywanie sieci i symulacja w przeglądarce”, scenariusz E1; S-03 ręczne kroki `plan.md:492-498`.
- **Przypadek brzegowy**: punkt kończący gem zapisany offline zmienia serwującego. Asercja na serwującym chroni regułę zmiany serwisu po synchronizacji.
- **Unikany antywzorzec**:
  - asercja przed hydracją;
  - porównanie tylko w kontekście z kopią lokalną;
  - wyrocznia wyliczona funkcją `replayMatch` zamiast reguł tenisa;
  - testowanie kodów 4xx/5xx.

**Contract**: selektory wyłącznie przez role i teksty (Key Discoveries). Asercje statusu zawężone do regionu „Zapis meczu”.

### Success Criteria:

#### Automated Verification:

- E1 przechodzi: `npx playwright test tests/e2e/offline-sync.spec.ts`
- Kontrola celowego zepsucia: usunięcie nasłuchu `online` w `match-log-store.ts` daje czerwony E1; przywrócenie daje zielony
- Lint i typy przechodzą: `npm run lint`, `npx astro check`

#### Manual Verification:

- Trace z celowo zepsutego przebiegu pokazuje czytelnie, na której asercji test padł

---

## Phase 3: E2 — karta zamknięta bez sieci, ponowne otwarcie z siecią

### Overview

Specyfikacja ryzyk #2 i #4 przez `/10x-e2e`. Punkty z telefonu przetrwają zamknięcie karty bez sieci. Po ponownym otwarciu z siecią ekran pokazuje kopię z telefonu, a nie stan serwera. Po synchronizacji świeże urządzenie i przeładowanie pokazują to samo.

### Changes Required:

#### 1. Specyfikacja E2

**File**: `tests/e2e/offline-reopen.spec.ts`

**Intent**: Sprawdzić zachowanie i regresje opisane niżej.

- **Asertowane zachowanie.**
  1. W kontekście A: mecz, „Zapisano”, `setOffline(true)`, 4 punkty zawodnika i 2 punkty zawodnika, potem zamknięcie karty.
  2. Kontekst B (świeży, online) otwiera mecz i widzi stan serwera bez tych punktów (gemy 0:0, punkty 0:0, „Serwuje: {imię}”). To dowodzi, że punkty były tylko na telefonie.
  3. A: `setOffline(false)` i nowa karta z meczem. Po hydracji: gemy 1:0, punkty 30:0, „Serwuje: Przeciwnik”, potem status „Zapisano”.
  4. `reload()` w A pokazuje ten sam stan.
  5. Ponowne otwarcie meczu w B pokazuje ten sam stan.
- **Wykrywana regresja.**
  - Ekran po ponownym otwarciu bierze stan z serwera zamiast z kopii `pending` (`chooseInitialLog`).
  - Kopia z telefonu nie zostaje wysłana po ponownym otwarciu.
  - Stan po przeładowaniu z siecią różni się od stanu sprzed przeładowania.
- **Źródło w researchu**: „Skąd ekran bierze stan po przeładowaniu”, scenariusz E2; S-03 `plan.md:49`, `:71`, `:114`.
- **Przypadek brzegowy**: SSR przy ponownym otwarciu renderuje stan serwera, różny od telefonu. Asercja po hydracji odróżnia „pokazuje telefon” od „pokazuje serwer”.
- **Unikany antywzorzec**:
  - asercja w oknie „Wczytywanie zapisu z telefonu…”;
  - próba `reload()` offline (strona błędu przeglądarki z założenia produktu);
  - dublowanie scenariusza 409 z etapu 2.

**Contract**: krok 2 nie może zmieniać meczu (tylko otwarcie i odczyt), żeby nie wywołać konfliktu.

### Success Criteria:

#### Automated Verification:

- E2 przechodzi: `npx playwright test tests/e2e/offline-reopen.spec.ts`
- Kontrola celowego zepsucia: `chooseInitialLog` zawsze zwracający serwer daje czerwony E2; przywrócenie daje zielony
- Cały zestaw E2E przechodzi 3 razy z rzędu bez flaków: `npx playwright test --repeat-each=3`
- Lint i typy przechodzą: `npm run lint`, `npx astro check`

#### Manual Verification:

- Trace E2 pokazuje kolejność: B ze stanem serwera, potem A z kopią telefonu, potem zgodny B

---

## Phase 4: Bramka CI

### Overview

E2E uruchamiane w jobie `smoke` po smoke, na tym samym lokalnym Supabase i preview. Przy błędzie raport trafia do artefaktów, a `deploy` (który ma `needs: [ci, smoke]`) się nie wykona.

### Changes Required:

#### 1. Job smoke

**File**: `.github/workflows/ci.yml`

**Intent**: Zainstalować Chromium i uruchomić E2E po smoke w tym samym kroku, w którym działa preview (`:60-64`). Dodać artefakt raportu przy błędzie.

**Contract**:

- krok `npx playwright install --with-deps chromium` przed krokiem smoke, z cache `~/.cache/ms-playwright` po wersji `@playwright/test`;
- konto E2E w lokalnym Supabase przed Playwright (rejestracja jak w smoke, losowe hasło), `E2E_USERNAME` / `E2E_PASSWORD` jako zmienne kroku;
- po smoke krok `npx astro preview stop`, potem `npm run test:e2e`. Astro 7 pozwala na jeden preview na projekt (drugi, nawet na innym porcie, kończy się błędem „Another astro preview server is already running”), a w CI `reuseExistingServer` jest wyłączone, więc Playwright startuje własny serwer na porcie 4321;
- krok `if: failure()` wysyłający `playwright-report/` i `test-results/`;
- `supabase stop` zostaje ostatnim krokiem z `if: always()`.

### Success Criteria:

#### Automated Verification:

- CI na gałęzi PR przechodzi z E2E w jobie smoke: `gh pr checks <nr> --watch`
- Log joba smoke pokazuje przebieg Playwright z 3 testami (setup, E1, E2) oraz seedem

#### Manual Verification:

- Zmiana idzie przez gałąź i PR, nie push na `main` (push na `main` wdraża produkcję)
- Czas joba smoke po zmianie jest akceptowalny (zanotować przyrost)

---

## Phase 5: Dokumentacja

### Overview

Plan testów i zasady projektu opisują E2E: jak dodać test, co jest bramką, co dokładnie chronią ryzyka #2 i #4.

### Changes Required:

#### 1. Plan testów

**File**: `context/foundation/test-plan.md`

**Intent**: Uzupełnić plan testów o wyniki etapu 3.

**Contract**:

- **§2**: ryzyko #2 i #4 oraz ich wiersze Risk Response Guidance mówią o zamknięciu karty bez sieci i ponownym otwarciu z siecią zamiast „przeładowania bez sieci”. #4: ekran po przeładowaniu pokazuje kopię z telefonu, a świeże urządzenie stan serwera; oba zgadzają się po synchronizacji. Bez kotwic do plików (zasada 3 z §1).
- **§3**: etap 3 ma status `complete` i folder zmiany.
- **§4**: wiersz e2e (Playwright, Chromium, wersja, `npm run test:e2e`).
- **§5**: bramka „e2e offline i przeładowanie” aktywna w jobie `smoke`.
- **§6.3**: przepis na test E2E:
  - konto w `storageState`;
  - mecz przez API;
  - asercja po hydracji;
  - świeży kontekst jako widok serwera;
  - `setOffline` dotyczy całego kontekstu;
  - wyrocznia z reguł tenisa;
  - kontrola celowego zepsucia.
- **§6.6**: notatka etapu 3. Przeładowanie offline jest poza produktem; `setOffline` nie odtwarza zawieszonej sieci; E3 odłożone.

#### 2. Zasady projektu

**File**: `CLAUDE.md`

**Intent**: Dopisać polecenie `npm run test:e2e` z wymaganiami (lokalny Supabase, `.dev.vars`) i konwencję: specyfikacje E2E w `tests/e2e/*.spec.ts`, poza `src/`. Dopisać też w opisie CI, że job `smoke` uruchamia E2E.

**Contract**: sekcje „Polecenia”, „Konwencje” i „Środowisko”, poza blokiem zarządzanym przez 10x-cli.

### Success Criteria:

#### Automated Verification:

- Pliki w stylu Prettier: `npx prettier --check context/foundation/test-plan.md CLAUDE.md "context/changes/testing-e2e-offline-reload/*.md"`
- §2 nie zawiera kotwic `plik:linia`: `grep -nE "\.(ts|tsx|astro):[0-9]" context/foundation/test-plan.md` nie zwraca wierszy z §2

#### Manual Verification:

- §6.3 wystarcza, żeby dodać nowy test E2E bez czytania tego planu

## Testing Strategy

### E2E:

- E1: offline → online → świeży kontekst (#2).
- E2: karta zamknięta offline → ponowne otwarcie online → przeładowanie i świeży kontekst (#2, #4).
- Każda specyfikacja z kontrolą celowego zepsucia i wyrocznią z reguł tenisa.

### Manual Testing Steps:

1. Lokalnie: `npx supabase start`, `.dev.vars` z kluczami lokalnymi, `npm run test:e2e`.
2. Celowo zepsuć regułę z kryterium fazy, sprawdzić czerwony test i trace, przywrócić.
3. Na PR sprawdzić log joba smoke i brak artefaktu przy zielonym przebiegu.

## Performance Considerations

Build i preview powstają raz (w CI już istnieją). Jedno konto na przebieg. Chromium tylko. Oczekiwany przyrost joba smoke to instalacja przeglądarki z cache plus kilkadziesiąt sekund testów.

## Migration Notes

Brak migracji bazy. Zmiana CI idzie przez PR, żeby bramka została sprawdzona przed `main`.

## References

- Research: `context/changes/testing-e2e-offline-reload/research.md`
- Plan testów: `context/foundation/test-plan.md` §2 (#2, #4), §3 etap 3, §5, §6.3
- Decyzja o braku service workera: `context/archive/2026-11-18-point-scoring-first-format/plan-brief.md:30`, `plan.md:71`
- Ręczne kroki do automatyzacji: `context/archive/2026-11-18-point-scoring-first-format/plan.md:492-498`
- Etap 2 (integracja kolejki): `context/archive/2026-12-01-testing-sync-queue-offline/plan.md`
- Wzorzec konta i meczu przez API: `scripts/smoke.mjs:49-63`, `:116-141`, `:240-265`
- Job CI: `.github/workflows/ci.yml:38-66`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Konfiguracja Playwright

#### Automated

- [x] 1.1 Seed test przechodzi na lokalnym Supabase — c98e82a
- [x] 1.2 Testy jednostkowe i integracyjne bez zmian — c98e82a
- [x] 1.3 Lint obejmuje nowe pliki i przechodzi — c98e82a
- [x] 1.4 Typy przechodzą — c98e82a

#### Manual

- [ ] 1.5 test-stack.md opisuje uruchomienie E2E od zera

### Phase 2: E1 — offline, potem online, potem świeży kontekst

#### Automated

- [x] 2.1 E1 przechodzi — c31ac4a
- [x] 2.2 Kontrola celowego zepsucia nasłuchu online daje czerwony E1 — c31ac4a
- [x] 2.3 Lint i typy przechodzą — c31ac4a

#### Manual

- [x] 2.4 Trace z zepsutego przebiegu wskazuje asercję — c31ac4a

### Phase 3: E2 — karta zamknięta bez sieci, ponowne otwarcie z siecią

#### Automated

- [x] 3.1 E2 przechodzi — 46f1a28
- [x] 3.2 Kontrola celowego zepsucia chooseInitialLog daje czerwony E2 — 46f1a28
- [x] 3.3 Cały zestaw E2E przechodzi 3 razy z rzędu — 46f1a28
- [x] 3.4 Lint i typy przechodzą — 46f1a28

#### Manual

- [x] 3.5 Trace E2 pokazuje kolejność serwer, telefon, zgodny serwer — 46f1a28

### Phase 4: Bramka CI

#### Automated

- [x] 4.1 CI na gałęzi PR przechodzi z E2E w jobie smoke — 832ec1a
- [x] 4.2 Log joba smoke pokazuje przebieg Playwright — 832ec1a

#### Manual

- [ ] 4.3 Zmiana idzie przez gałąź i PR
- [ ] 4.4 Czas joba smoke akceptowalny

### Phase 5: Dokumentacja

#### Automated

- [x] 5.1 Pliki w stylu Prettier — cd2a9e4
- [x] 5.2 §2 bez kotwic plik:linia — cd2a9e4

#### Manual

- [ ] 5.3 §6.3 wystarcza do dodania testu E2E
