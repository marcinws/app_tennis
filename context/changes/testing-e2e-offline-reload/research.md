---
date: 2026-12-02T11:41:28+01:00
researcher: Claude (Opus 5.5)
git_commit: 224b2458be0e664fd1b1f6c389537aff305ac27c
branch: main
repository: app_tennis
topic: "Etap 3 planu testów: E2E offline i przeładowanie w trakcie meczu (ryzyka #2, #4)"
tags: [research, testing, e2e, playwright, offline, reload, match-log-store, MatchRecorder, supabase-local]
status: complete
last_updated: 2026-12-02
last_updated_by: Claude (Opus 5.5)
---

# Research: E2E offline i przeładowanie w trakcie meczu (etap 3 planu testów)

**Date**: 2026-12-02T11:41:28+01:00
**Researcher**: Claude (Opus 5.5)
**Git Commit**: 224b2458be0e664fd1b1f6c389537aff305ac27c
**Branch**: main
**Repository**: app_tennis

## Research Question

Ugruntować etap 3 z `context/foundation/test-plan.md` dla ryzyk #2 i #4. Zweryfikować, a nie przyjąć wprost, wskazówki z §2:

- **#4:** przeładowanie w trakcie meczu, z siecią i bez niej, pokazuje ten sam wynik, serwującego i liczbę punktów. Zakwestionować tezę „dane są na serwerze, więc ekran po przeładowaniu będzie zgodny”.
- **#2:** w prawdziwej przeglądarce punkty zapisane bez sieci przetrwają przeładowanie offline i trafią na serwer dokładnie raz po powrocie sieci. Nie dublować testów integracyjnych kolejki.

Dodatkowo: logowanie konta testowego, symulacja braku sieci względem wykrywania sieci w aplikacji, oraz to, czy lokalny Supabase z `npm run smoke` może obsłużyć przebieg E2E.

## Summary

1. **„Przeładowanie bez sieci” nie jest scenariuszem do udowodnienia.** Aplikacja świadomie nie ma service workera.
   - PRD wyklucza pełne offline: „bez sieci działa tylko zapis trwającego meczu” (`context/foundation/prd.md:133`).
   - Wycinek S-03 zdecydował: „Zapis działa przy otwartej karcie, bez service workera … punkty z telefonu wracają po otwarciu z siecią” (`context/archive/2026-11-18-point-scoring-first-format/plan-brief.md:30`, `plan.md:71`).
   - `public/` zawiera tylko `favicon.png` i `template.png`. Grep `serviceWorker|workbox|manifest|caches.` w `src/`, `public/`, `astro.config.mjs` i `package.json` nic nie zwrócił.
   - Każde żądanie strony przechodzi przez middleware z `supabase.auth.getUser()` (`src/middleware.ts:33-36`), więc przeładowanie offline kończy się stroną błędu przeglądarki. Wyspa Reacta wtedy w ogóle nie startuje.
   - **Korekta wskazówki #2:** w miejsce „przetrwa przeładowanie offline” testujemy obietnicę produktu: punkty zapisane offline przetrwają zamknięcie lub utratę karty i wracają po ponownym otwarciu meczu z siecią.
2. **Po przeładowaniu ekran nie bierze stanu z serwera, gdy na telefonie jest niewysłana kopia.**
   - `[id].astro` czyta `events` i `revision` meczu i przekazuje je do `MatchRecorder` (`src/pages/matches/[id].astro:31-38`, `:130-139`).
   - `start()` store'u czyta `localStorage["match-log:<id>"]`. `chooseInitialLog` wybiera kopię lokalną, gdy ma `pending` (`src/lib/services/match-sync.ts:77-82`), nawet przy wyższej rewizji serwera.
   - To falsyfikuje tezę „dane są na serwerze, więc ekran będzie zgodny”. Ekran po przeładowaniu jest zgodny z telefonem, a nie z serwerem, dopóki pierwsza synchronizacja nie zakończy się sukcesem lub konfliktem.
   - Wniosek dla asercji: zgodność z serwerem trzeba sprawdzać w **świeżym kontekście przeglądarki** (bez `localStorage`) zalogowanym na to samo konto.
3. **Bez widocznego komunikatu stan po przeładowaniu zmienia się w dwóch sprawdzonych przypadkach:**
   - (a) nie ma kopii `pending`, a serwer jest nowszy (inny telefon). Ekran pokazuje serwer ze statusem „Zapisano”, zgodnie z założeniem.
   - (b) kopia `pending` rozszerza dziennik serwera po cofnięciu na drugim telefonie. Serwer zapisuje rozszerzenie bez 409 (`src/pages/api/matches/[id]/log.ts:151-166`), więc cofnięcie z drugiego telefonu znika po cichu.
   - Oba przypadki to decyzje produktowe z S-03, a nie defekty do testu E2E (patrz Open Questions).
4. **Wykrywanie sieci w aplikacji nie używa `navigator.onLine`.**
   - Grep `onLine` w `src/` nic nie zwrócił. Brak sieci aplikacja rozpoznaje po wyjątku `fetch` albo timeoucie 10 s (`src/components/hooks/match-log-store.ts:113-126`, `:34`). Daje to status „Czeka na sieć — punkty są na telefonie” i backoff od 1 s do 30 s (`match-sync.ts:150-153`).
   - Powrót sieci wywołuje `sync()` przez zdarzenie `online` i powrót widoczności (`match-log-store.ts:214-222`, `:282-283`).
   - Playwright `context.setOffline(true)` od razu odrzuca `fetch`, a `setOffline(false)` wysyła `online`, więc ponowienie jest natychmiastowe. Prawdziwa utrata sieci (zawieszony `fetch`, brak zdarzenia `online`) idzie wolniejszą ścieżką timeoutu i backoffu. E2E z `setOffline` jej nie ćwiczy.
5. **Lokalny Supabase ze smoke wystarcza do E2E.**
   - Potwierdzenie e-mail jest wyłączone (`supabase/config.toml:209`), a rejestracja od razu ustawia sesję (`src/pages/auth/confirm-email.astro:3-4`).
   - CI już uruchamia stos, zapisuje `.env` i `.dev.vars`, buduje aplikację i serwuje `npm run preview` na porcie 4321 (`.github/workflows/ci.yml:46-66`).
   - Limit `sign_in_sign_ups = 30` na 5 minut na IP (`supabase/config.toml:190`) przemawia za jednym kontem na przebieg, zapisanym w `storageState`.
   - Playwright nie jest zainstalowany ani skonfigurowany. Prerekwizytem jest `/10x-e2e-setup`.
6. **Najtańsza warstwa.** Logikę kolejki, czyli równość dziennika, liczbę zapisów, 409, `keepServer` i `:discarded`, pokrywają już testy integracyjne z etapu 2. Sprawdzono plan archiwum: `context/archive/2026-12-01-testing-sync-queue-offline/plan.md:172-181`.
   - E2E daje sygnał tylko w trzech miejscach: prawdziwe `localStorage` i cykl życia strony, hydracja z propsów SSR, zdarzenie `online` w przeglądarce.
   - Rekomendacja: 2–3 scenariusze E2E (sekcja „Rekomendowane scenariusze”). Bez dublowania macierzy odpowiedzi 4xx/5xx.

## Detailed Findings

### Skąd ekran bierze stan po przeładowaniu (#4)

- **Strona.** `src/pages/matches/[id].astro` czyta jeden wiersz `matches` z `events` i `revision` (`:31-38`). Zwraca 404 dla złego id lub brakującego meczu (`:20-23`, `:44-46`) i 500 dla nieznanego formatu albo nieparsowalnych zdarzeń (`:49-59`). Zakończony mecz nie przekierowuje.
- **Wyspa.** `<MatchRecorder client:load … initialActions={parsedLog.actions} initialRevision={match.revision}/>` (`:130-139`). `useMatchLog` tworzy store raz z tymi propsami i wywołuje `store.start()` w efekcie (`src/components/hooks/useMatchLog.ts:17-25`).
- **Przed hydracją** SSR i pierwszy render używają `serverSnapshot` z `ready: false` (`match-log-store.ts:42`, `:60`). Status brzmi „Wczytywanie zapisu z telefonu…” (`src/components/match/MatchRecorder.tsx:287`), a przyciski są wyłączone (`:77`).
  - **Konsekwencja dla E2E:** przed asercją wyniku po przeładowaniu trzeba poczekać, aż status zmieni się z „Wczytywanie…”. Inaczej test porówna stan serwera z SSR, a nie stan po wyborze kopii lokalnej.
- **`start()`** (`match-log-store.ts:249-289`): czyta i parsuje kopię (`parseStoredLog`, `match-sync.ts:46-73`), wybiera dziennik (`chooseInitialLog`, `:77-82`), ustawia status `waiting` przy `pending` albo `saved` w przeciwnym razie (`:279`), dodaje nasłuchy i od razu wywołuje `sync()` (`:288`).

Scenariusze przeładowania (sprawdzona ścieżka `start()` → `sync()` → `log.ts`):

| Stan przed przeładowaniem                                        | Ekran po przeładowaniu                                        | Potem                                                                                                              |
| ---------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| brak kopii lokalnej                                              | dziennik serwera, „Zapisano”                                  | —                                                                                                                  |
| kopia `pending`, serwer bez zmian od jej `baseRevision`          | kopia lokalna, „Czeka na sieć…”                               | CAS przechodzi (`log.ts:116-129`), kopia usunięta (`match-log-store.ts:162`), „Zapisano”                           |
| kopia `pending`, serwer ma już te akcje (zgubiona odpowiedź)     | kopia lokalna                                                 | `sameActions` → 200 bez zapisu (`log.ts:148-150`), „Zapisano”                                                      |
| kopia `pending` rozszerza dziennik serwera                       | kopia lokalna                                                 | `extendsActions` → zapis rozszerzenia bez 409 (`log.ts:151-166`)                                                   |
| kopia `pending` rozbieżna z serwerem                             | kopia lokalna                                                 | 409 → alert „Mecz zmieniono na innym telefonie” z liczbami akcji i dwoma przyciskami (`MatchRecorder.tsx:264-279`) |
| kopia nie-`pending` (po `keepServer` lub nieudanym `removeItem`) | dziennik serwera, „Zapisano”                                  | —                                                                                                                  |
| kopia uszkodzona                                                 | dziennik serwera, „Uwaga: kopia na telefonie była uszkodzona” | surowa wartość w `:corrupt` (`match-log-store.ts:266-276`)                                                         |

Ostatni wiersz ma szczegół: log store nie usuwa uszkodzonego klucza, więc komunikat wraca przy każdym przeładowaniu, aż nowa akcja go nadpisze. Store notatek usuwa swój klucz (`match-notes-store.ts:296-297`). To niespójność, nie ryzyko utraty punktów.

**Co E2E może asertywnie sprawdzić** (w `MatchRecorder.tsx`, brak `data-testid` w `src/`):

- sekcja `getByRole("region", { name: "Zapis meczu" })` (`:93`);
- tabela `getByRole("table", { name: "Wynik meczu" })` (`:95-96`): wiersze z imieniem zawodnika i „Przeciwnik”, kolumny „Set N”, „Gemy” oraz „Punkty”, „Tie-break” albo „Super tie-break” (`:116`, `:146-149`);
- serwujący jako tekst „Serwuje: {imię}” (`:181`); kropka ma `aria-hidden` (`:127`);
- status `role="status"` w regionie (`:283-288`), teksty z `statusText` (`:31-50`). `MatchNotes` ma drugi `role="status"` (`MatchNotes.tsx:219`), więc trzeba zawęzić do regionu;
- przyciski „Punkt dla {imię}”, „Punkt dla przeciwnika”, „Cofnij” (z `exact: true`, bo `MatchNotes` ma „Cofnij obserwację…”), „Zmień serwującego” (`:185-227`).

Nie ma ogólnego licznika akcji. Liczba akcji pojawia się tylko w alercie konfliktu (`:268`). „Liczba punktów” z wskazówki #4 oznacza więc w praktyce wynik w tabeli plus listę gemów (`GameList`, `:281`).

### Wykrywanie sieci i symulacja w przeglądarce (#2)

- Nasłuchiwane są dwa sygnały: zdarzenie `online` na `window` i `visibilitychange` na `document` (`match-log-store.ts:282-283`). Nie ma nasłuchu `offline` ani odczytu `navigator.onLine` (sprawdzony grep `src/`).
- Po nowej akcji status od razu przechodzi na `waiting` (`:234`). Wyjątek `fetch` daje `network_error` i backoff (`:202-209`).
- `retryNow` tylko wywołuje `sync()` (`:214-216`), a `sync()` nic nie robi przy `stopped`. `online` nie wznawia więc kolejki po `unauthorized`, `rejected` ani konflikcie (`stopped = true` w `:175`, `:181`, `:186`). Wznawia ją nowa akcja (`:230`). Store notatek w `retryNow` zeruje `stopped` (`match-notes-store.ts:240-243`). Kolejki zachowują się tu różnie.
- **Playwright `setOffline`:** `fetch` od razu odrzucony, status „Czeka na sieć — punkty są na telefonie”. Po `setOffline(false)` przychodzi zdarzenie `online` i od razu `sync()`. Asercja na „Zapisano” może mieć krótki timeout.
- **Realna utrata sieci:** możliwe zawieszenie do 10 s i brak zdarzenia `online`. Powrót zależy wtedy od backoffu (do 30 s) albo powrotu widoczności karty. Tej ścieżki `setOffline` nie odtworzy. Odtworzyłby ją `page.route` z opóźnieniem lub abortem, ale logikę timeoutu i backoffu pokrywają już fake timery w testach integracyjnych.

### Przeładowanie bez sieci i service worker

- Brak service workera i manifestu, decyzja produktowa: PRD `:133`, S-03 `plan-brief.md:30`, `plan.md:71`.
- `page.reload()` przy `setOffline(true)` prawdopodobnie odrzuca z `net::ERR_INTERNET_DISCONNECTED`. To wniosek z odczytu kodu, niezaobserwowany w przeglądarce. Nie sprawdzono też, czy back/forward cache odtworzy stronę.
- Ręczne kroki S-03 nigdy nie przeładowywały offline. Kolejność była: tryb samolotowy, punkty, wyłączenie trybu, „Zapisano”, przeładowanie, ten sam wynik (`context/archive/2026-11-18-point-scoring-first-format/plan.md:492-498`). Krok notatek S-07 „zostają po przeładowaniu strony” w trybie samolotowym (`context/archive/2026-11-25-in-match-observations-and-notes/plan.md:155`) też zadziała tylko po powrocie sieci.
- Obietnica produktu do udowodnienia brzmi więc: „karta zamknięta bez sieci → ponowne otwarcie z siecią przywraca i wysyła punkty” (S-03 `plan.md:71`, `plan-brief.md:88`).

### Inne widoki stanu meczu

- `src/pages/matches/[id]/summary.astro` odtwarza wyłącznie `events` z serwera (`:58-70`). Gdy telefon ma kopię `pending`, kolejkę notatek albo uszkodzoną kopię, skrypt odsłania baner „Część zapisu czeka na telefonie — otwórz mecz, żeby ją wysłać.” (`:138-150`, `:262-280`; `src/lib/services/summary.ts:62-69`). Ten baner to jedyny widoczny sygnał, że podsumowanie różni się od telefonu.
- `src/pages/matches/index.astro` nie pokazuje wyniku (`:21-24`).
- Notatki po przeładowaniu: dane serwera z nałożoną lokalną kolejką (`match-notes-store.ts:99`, `:274-316`), te same wyzwalacze sieci, brak konfliktów.

### Co potrzebne do E2E

- **Konto i sesja.** Smoke rejestruje konto formularzem `POST /api/auth/signup` (302 → `/auth/confirm-email`) z nagłówkiem `Origin` (`scripts/smoke.mjs:49-63`, `:240-249`). Logowanie idzie przez `POST /api/auth/signin`, 302 → `/` (`:255-259`).
  - Bez Inbucket i bez service-role. Ciasteczka `@supabase/ssr` mają `path=/`, `sameSite=lax`, `httpOnly: false`. Nazwa ciasteczka lokalnie nie została potwierdzona.
  - Rekomendacja: projekt `setup` w Playwright rejestruje jedno konto przez `request` z `Origin` i zapisuje `storageState`.
  - Najwyżej jeden test loguje przez UI: `getByLabel("Email")`, `getByLabel("Password", { exact: true })`, bo przycisk podglądu ma `aria-label="Show password"` (`PasswordToggle.tsx:14`), oraz przycisk „Sign in” (`SignInForm.tsx:43`, `:80-82`).
- **Dane meczu.** Najtaniej przez API, jak w smoke: `POST /api/players {name}` (`:263-265`), id z formularzy na `/players` (`:67-75`), potem `POST /api/matches` z `player_id`, `tournament_name`, `format`, `with_advantage`, `first_server` i id z przekierowania na `/matches/<uuid>` (`:116-141`).
  - Formularz UI to `src/pages/matches/new.astro:73-150`. `first_server` jest wymagane i nie ma domyślnej wartości.
- **Serwer aplikacji.** `npm run build` i `npm run preview` na 4321, z sekretami w `.env` i `.dev.vars` (`README.md:102-107`, `.github/workflows/ci.yml:54-61`). Bez `SUPABASE_URL` i `SUPABASE_KEY` logowanie jest wyłączone (`src/lib/supabase.ts:6-8`).
  - Niezweryfikowane: czy `astro preview` z adapterem Cloudflare (workerd) startuje stabilnie jako `webServer` Playwrighta na Windows.
- **CI.** Job `smoke` (`ci.yml:46-66`) uruchamia Supabase CLI 2.122.0 z wykluczeniami, build i preview. E2E może dojść jako kolejny krok tego joba albo jako osobny job o tym samym wzorcu.
  - Do dodania: `npx playwright install --with-deps chromium`, cache przeglądarek i artefakty raportu przy porażce.
  - Żeby E2E blokowało wdrożenie, `deploy` musi mieć ten job w `needs` (`:69`).
  - §5 planu testów przewiduje bramkę „e2e offline i przeładowanie | CI on PR” (`context/foundation/test-plan.md:85`).
- **Lokalizacja specyfikacji.** Vitest bierze `src/**/*.test.ts`, więc specyfikacje E2E powinny leżeć poza `src/` (np. `e2e/*.spec.ts`).
- **Playwright** nie występuje w `package.json:40-61` ani w `node_modules`. Nie ma configu, katalogu E2E ani `context/foundation/test-stack.md`.

### Rekomendowane scenariusze (najtańszy użyteczny sygnał)

Dowody w tabeli to istniejące kotwice. Ostateczny wybór należy do `/10x-plan`.

| #   | Scenariusz                                                                                                                                                                                                                  | Ryzyko | Czego nie wykryje integracja                                                                                                            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | Offline (`setOffline`): N punktów, status „Czeka na sieć…”, wynik na ekranie. Online: „Zapisano”. Świeży kontekst bez `localStorage` na tym samym koncie pokazuje ten sam wynik i serwującego.                              | #2     | prawdziwe `localStorage`, zdarzenie `online` w przeglądarce, render po hydracji; zdublowany punkt dałby inny wynik w świeżym kontekście |
| E2  | Offline: punkty, potem zamknięcie karty (lub nawigacja) bez sieci. Online: ponowne otwarcie `/matches/<id>` pokazuje punkty z telefonu (kopia `pending` wygrywa), potem „Zapisano”. Świeży kontekst pokazuje ten sam wynik. | #2, #4 | że SSR podaje stan serwera, a hydracja go zastępuje kopią z telefonu; obietnica S-03 `plan.md:71`                                       |
| E3  | (opcjonalnie) Dwa konteksty na jednym koncie (dwa telefony): rozbieżne punkty, alert konfliktu, wybór jednej opcji, zgodny stan po przeładowaniu w obu.                                                                     | #4     | tylko UI alertu i przycisków; logikę 409 i `keepServer` pokrywa etap 2, więc niski przyrost sygnału                                     |

Asercja „dokładnie raz” w E2E to dokładny wynik w świeżym kontekście: zdublowany punkt zmieniłby wynik. Liczbę zapisów mierzy etap 2. E2E nie powinno sprawdzać kodów 4xx/5xx ani `auth_unavailable`, bo to macierz z testów integracyjnych.

## Code References

- `src/pages/matches/[id].astro:31-38` - odczyt meczu z `events` i `revision`
- `src/pages/matches/[id].astro:130-139` - propsy `initialActions` i `initialRevision` dla `MatchRecorder`
- `src/components/hooks/useMatchLog.ts:17-25` - utworzenie store'u i `start()` w efekcie
- `src/components/hooks/match-log-store.ts:42,60` - `serverSnapshot` przed hydracją
- `src/components/hooks/match-log-store.ts:113-126` - `fetch` z timeoutem 10 s, wyjątek jako `network_error`
- `src/components/hooks/match-log-store.ts:214-222` - `retryNow` i `onVisibilityChange` (bez zerowania `stopped`)
- `src/components/hooks/match-log-store.ts:249-289` - `start()`: odczyt kopii, wybór, nasłuchy, `sync()`
- `src/lib/services/match-sync.ts:77-82` - `chooseInitialLog`, kopia `pending` wygrywa
- `src/pages/api/matches/[id]/log.ts:148-166` - `sameActions` (200 bez zapisu) i `extendsActions` (zapis bez 409)
- `src/components/match/MatchRecorder.tsx:31-50` - teksty statusu
- `src/components/match/MatchRecorder.tsx:93-181` - region, tabela wyniku, „Serwuje”
- `src/components/match/MatchRecorder.tsx:264-279` - alert konfliktu
- `src/middleware.ts:33-36` - `getUser()` przy każdym żądaniu strony
- `src/pages/matches/[id]/summary.astro:138-150,262-280` - baner „Część zapisu czeka na telefonie”
- `scripts/smoke.mjs:49-63,116-141,240-265` - rejestracja, logowanie, gracz i mecz przez API
- `supabase/config.toml:190,209` - limit rejestracji i logowań, potwierdzenie e-mail wyłączone
- `.github/workflows/ci.yml:46-66,69` - job smoke z lokalnym Supabase, `needs` joba deploy

## Architecture Insights

- Stan meczu ma dwa źródła: SSR z serwera i kopię na telefonie. O ekranie decyduje telefon (`chooseInitialLog`). Serwer pozostaje źródłem prawdy między urządzeniami dzięki CAS na rewizji. Dlatego E2E zgodności musi patrzeć z dwóch stron: z kontekstu z kopią i ze świeżego kontekstu bez niej.
- Offline jest modelowany jako „karta otwarta plus kopia w `localStorage`”, a nie jako aplikacja offline. Granica: nawigacja i przeładowanie wymagają sieci (middleware i SSR przy każdym żądaniu).
- Dwie kolejki różnią się w szczegółach wznawiania (`retryNow` zeruje `stopped` tylko w notatkach) i obsługi uszkodzonej kopii.

## Historical Context (from prior changes)

- `context/archive/2026-11-18-point-scoring-first-format/plan-brief.md:30,34,35`
  - Bez service workera; dwa telefony przez 409 i wybór bez scalania.
  - Dowód FR-011 przez testy jednostkowe, smoke i Androida. „E2E z Playwright zostaje jako dalsza praca”. Potwierdzone w obecnym kodzie.
- `context/archive/2026-11-18-point-scoring-first-format/plan.md:49,114`
  - Kopia z telefonu ma pierwszeństwo po przeładowaniu z siecią. Zgodne z `match-sync.ts:77-82`.
- `context/archive/2026-11-18-point-scoring-first-format/plan.md:492-498`
  - Ręczny test na Androidzie: tryb samolotowy, punkty, powrót sieci, przeładowanie, konflikt w drugiej przeglądarce. To bezpośredni kandydat na E1–E3.
- `context/foundation/infrastructure.md:91`
  - Mitygacja ryzyka: „Odtworzyć utratę sieci testem E2E przed wydaniem”. Dotąd niezrealizowana.
- `context/archive/2026-12-01-testing-sync-queue-offline/plan.md:49,129,172-181`
  - Etap 2 symulował przeładowanie jako `stop()`/`start()` na tym samym `localStorage` i zostawił prawdziwe przeładowanie etapowi 3.
- `context/archive/2026-11-27-auth-outage-looks-signed-out/follow-ups/review-fixes.md:8-9`
  - Otwarte: przeładowanie w czasie awarii Auth pokazuje sam tekst 503 bez układu strony. Dane w kolejce są bezpieczne.
- `idea/shape-notes-full-scope-archive.md:212` (pełne offline, start meczu bez sieci) to materiał historyczny, odrzucony przez PRD `:132-133`. Nie jest wymaganiem.

## Related Research

- `context/archive/2026-12-01-testing-sync-queue-offline/research.md` - mechanika kolejki, reguły odpowiedzi, deduplikacja na serwerze
- `context/archive/2026-12-01-testing-score-and-undo/research.md` - zgłoszenie „cofanie nie przywracało serwującego” i możliwe źródło w synchronizacji

## Open Questions

1. **Korekta §2 planu testów (ryzyka #2 i #4).**
   - Sformułowania „przeładowanie offline” i „z siecią i bez niej” zakładają możliwość, której produkt świadomie nie ma.
   - Proponowane brzmienie: „punkty zapisane bez sieci przetrwają zamknięcie karty i wracają po ponownym otwarciu z siecią; po przeładowaniu ekran pokazuje kopię z telefonu, a świeże urządzenie stan serwera, i oba się zgadzają po synchronizacji”.
   - Decyzja należy do `/10x-test-plan` (backport) albo do planu.
2. **Cicha utrata cofnięcia z drugiego telefonu** przy rozszerzeniu (`log.ts:151-166`). Czy to akceptowalne? To decyzja produktowa z S-03 (F1 w `reviews/impl-review.md:25-37`), a nie cel E2E. Ewentualna zmiana idzie osobnym folderem.
3. **Scenariusz E3 (dwa telefony).** Czy warto go mieć w E2E przy niskim przyroście sygnału względem etapu 2? Rekomendacja: opcjonalny, po E1 i E2.
4. **Niezweryfikowane technicznie:** start `astro preview` (workerd) jako `webServer` Playwrighta na Windows; dokładna nazwa ciasteczka Supabase; zachowanie `page.reload()` offline i back/forward cache. Rozstrzygnie to `/10x-e2e-setup` lub pierwszy test.
5. **Niespójności kolejek** (`retryNow` i `stopped`, uszkodzony klucz nieusuwany w log store). Poza zakresem etapu. Kandydaci do osobnej zmiany.
