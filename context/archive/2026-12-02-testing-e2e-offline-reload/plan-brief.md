# Testy E2E offline i przeładowania w trakcie meczu (etap 3) — Plan Brief

> Full plan: `context/changes/testing-e2e-offline-reload/plan.md`
> Research: `context/changes/testing-e2e-offline-reload/research.md`

## What & Why

Pierwsze testy E2E w Playwright dla ryzyk #2 i #4 planu testów. Mają udowodnić w prawdziwej przeglądarce dwie rzeczy:

- punkty zapisane bez sieci trafiają na serwer po powrocie sieci, także gdy karta została zamknięta bez sieci;
- po przeładowaniu ekran pokazuje kopię z telefonu, a świeże urządzenie po synchronizacji ten sam wynik i serwującego.

Dotąd sprawdzał to tylko ręczny test na Androidzie z S-03.

## Starting Point

Logikę kolejki pokrywają testy integracyjne z etapu 2, w tym macierz odpowiedzi serwera, liczba zapisów i 409. Nie pokrywają prawdziwego `localStorage` w cyklu życia strony, hydracji z SSR ani zdarzenia `online` w przeglądarce. Playwright nie jest zainstalowany. Lokalny Supabase i job `smoke` w CI mają już stos, build i preview na porcie 4321.

## Desired End State

`npm run test:e2e` uruchamia lokalnie dwie specyfikacje (E1, E2) na preview z lokalnym Supabase. Każda ma kontrolę celowego zepsucia. CI uruchamia je w jobie `smoke`, więc regresja zatrzymuje wdrożenie. `test-plan.md` ma przepis na test E2E (§6.3) i poprawione brzmienie ryzyk #2 i #4.

## Key Decisions Made

| Decision                | Choice                                                  | Why (1 sentence)                                                                                  | Source   |
| ----------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------- |
| Przeładowanie bez sieci | Zastąpione zamknięciem karty offline i otwarciem online | Brak service workera to decyzja produktowa (PRD:133, S-03), więc reload offline daje stronę błędu | Research |
| Widok serwera w teście  | Świeży kontekst z tym samym `storageState`, bez kopii   | Ekran po przeładowaniu pokazuje telefon (`chooseInitialLog`), a nie serwer                        | Research |
| Wyrocznia               | Reguły tenisa: gem po 4 punktach, zmiana serwującego    | Zdublowany lub zgubiony punkt zmienia wynik albo serwującego; nie kopiujemy `replayMatch`         | Research |
| Konfiguracja Playwright | Faza 1 przez `/10x-e2e-setup`                           | Skill ma przepis (webServer, `storageState`, trace, `test-stack.md`) wymagany przez `/10x-e2e`    | Plan     |
| E3 (dwa telefony)       | Poza zakresem                                           | Logikę 409 pokrywa etap 2; UI alertu zostaje przy teście ręcznym                                  | Plan     |
| Miejsce w CI            | Krok w jobie `smoke` po smoke                           | Ten sam Supabase i preview, a `deploy` już czeka na `smoke`                                       | Plan     |
| Korekta §2 planu testów | Tak, w fazie dokumentacji                               | Plan testów przestaje obiecywać test niemożliwy w produkcie                                       | Plan     |

## Scope

**In scope:**

- Playwright (Chromium) z kontem w `storageState` i seed testem.
- E1: offline, potem online, potem świeży kontekst.
- E2: karta zamknięta offline, ponowne otwarcie online, przeładowanie i świeży kontekst.
- E2E w jobie `smoke` z artefaktem raportu.
- `test-plan.md` (§2, §3, §4, §5, §6.3, §6.6) i CLAUDE.md.

**Out of scope:**

- E3 (dwa telefony).
- Przeładowanie offline i service worker.
- Macierz 4xx/5xx/409 w E2E.
- Zawieszona sieć bez zdarzenia `online`.
- Notatki w E2E, inne przeglądarki.
- Zmiany kodu aplikacji.

## Architecture / Approach

Playwright startuje build i preview (w CI używa preview z kroku smoke). Projekt `setup` rejestruje jedno konto przez API i zapisuje `storageState`. Każdy test tworzy gracza i mecz przez API, jak `scripts/smoke.mjs`, a potem steruje ekranem meczu w Chromium. Sieć wyłącza i włącza `context.setOffline`. Stan serwera odczytuje świeży kontekst bez `localStorage`. Asercje padają dopiero po hydracji, czyli gdy status w regionie „Zapis meczu” przestaje być „Wczytywanie…”.

## Phases at a Glance

| Phase                      | What it delivers                                           | Key risk                                            |
| -------------------------- | ---------------------------------------------------------- | --------------------------------------------------- |
| 1. Konfiguracja Playwright | config, konto w `storageState`, seed test, `test-stack.md` | `astro preview` (workerd) jako webServer na Windows |
| 2. E1                      | offline → online → świeży kontekst z tym samym wynikiem    | asercja przed hydracją daje fałszywie zielony test  |
| 3. E2                      | karta zamknięta offline → otwarcie online pokazuje telefon | flaki przy zamykaniu karty i kolejności kontekstów  |
| 4. Bramka CI               | E2E w jobie `smoke`, raport przy błędzie                   | preview w tle musi żyć do końca kroku; czas joba    |
| 5. Dokumentacja            | §6.3 wzorzec E2E, korekta §2, §4/§5, CLAUDE.md             | kotwice plików w §2 łamią zasadę 3                  |

**Prerequisites:** lokalny Supabase (`npx supabase start`), `.dev.vars` z kluczami lokalnymi, Chromium przez `npx playwright install chromium`. Zmiana CI przez gałąź i PR.
**Estimated effort:** ~3 sesje: setup, dwie specyfikacje, CI z dokumentacją.

## Open Risks & Assumptions

- Nie sprawdzono, czy `astro preview` z adapterem Cloudflare startuje stabilnie jako webServer na Windows. Rozstrzygnie to faza 1.
- Smoke i E2E razem muszą się zmieścić w limicie 30 rejestracji i logowań na 5 minut. Zakładamy jedno konto E2E na przebieg.
- `setOffline` nie odtwarza zawieszonej sieci. Ta ścieżka zostaje przy testach integracyjnych.
- Cicha utrata cofnięcia z drugiego telefonu (`log.ts:151-166`) jest znana i nietestowana tutaj. To osobna decyzja produktowa.

## Success Criteria (Summary)

- Regresja, przez którą punkty offline giną, dublują się albo nie wracają po ponownym otwarciu, daje czerwony E2E lokalnie i w CI.
- Po przeładowaniu ekran i świeże urządzenie zgadzają się co do wyniku i serwującego, co sprawdza test, a nie tylko ręczny krok.
- Nowy test E2E da się dodać według §6.3 bez czytania tego planu.
