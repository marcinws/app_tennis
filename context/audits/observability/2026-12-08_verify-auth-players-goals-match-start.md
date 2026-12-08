---
type: observability-audit
date: 2026-12-08 11:40
mode: verify
commit: 71949e4
branch: main
dirty_tree: false
areas: [auth, players-goals, match-start]
area_source: arguments
runtime_proof: partial
error_tracker: none (Cloudflare Workers Logs only)
previous_report: context/audits/observability/2026-12-07_auth-players-goals-match-start.md
findings: { critical: 0, high: 3, medium: 13, low: 13 }
---

# Weryfikacja audytu observability: logowanie, zawodnicy i cele, start meczu (2026-12-08)

## 1. TL;DR

- **Jedyne ustalenie krytyczne (AU1) jest zamknięte.** Przerwa w Supabase Auth i limit 429 przy logowaniu i rejestracji dają teraz `console.error("Supabase Auth unavailable", {step, name, status, code, message})` i `?error=auth_unavailable`. Wcześniej rodzic widział surowe „fetch failed”, a w logach były same 302. Produkcyjny smoke potwierdza nowe zachowanie z prawdziwym Supabase.
- **Zamknięte:** AU1, AU2, AU5, AU10 oraz P6 z audytu 2026-11-26. **Częściowo:** AU4 i P7 (wylogowanie jest logowane, ale komunikatu dla użytkownika nadal brak), PL2 (trasy Auth mają ustrukturyzowane pola) i X8/P8 (wersja widoczna w nagłówku `X-Worker-Version`).
- **Bez zmian:** pozostałe 25 ustaleń. Ich plików nie zmieniono od `2678a6f`, co potwierdza diff.
- **Nowe ustalenie (poza audytem):** job `deploy` nie sprawdzał, która wersja obsługuje ruch, i wycofał poprawne wdrożenie PR #24 (run 48024313359). Naprawione w `deploy-version-wait`.
- **Następny najcenniejszy krok:** PL1 (brak sekretów Supabase niewidoczny w logach i przepuszczany przez produkcyjny smoke) oraz M1 (ekran meczu nie odtwarza logu z serwera).

## 2. Model przechwytywania — zmiany od 2026-12-07

- **Trasy Auth** (`src/pages/api/auth/{signin,signup,signout}.ts`):
  - wołają `authFailureCode` (`src/lib/services/auth.ts`), które opiera się na `classifyAuthError`;
  - logują przez `src/lib/auth-log.ts` z polami `{step, name, status, code, message}`, gdzie `message` jest przycięte do 200 znaków;
  - przekierowują ze stałym kodem z listy `AUTH_ERROR_MESSAGES`.
- **Strony `signin.astro` i `signup.astro`:** pokazują tylko komunikaty z tej listy (`authErrorMessage`).
- **Każda odpowiedź Workera** ma nagłówek `X-Worker-Version`. Pochodzi on z bindingu `version_metadata` w `wrangler.jsonc` i jest dokładany przez `src/middleware.ts` oraz `src/lib/services/worker-version.ts`.
- **Job `deploy`** przed smoke czeka, aż nagłówek pokaże wdrożoną wersję, a po rollbacku czeka, aż wycofywana wersja zniknie z ruchu (`.github/workflows/ci.yml`).
- **Bez zmian:** brak trackera, przeglądarka bez kanału błędów, Astro obsługuje wyjątki, brak wspólnego helpera logowania z user id.

## 3. Przed i po (tylko ustalenia, których pliki się zmieniły)

| Postać awarii                                  | Przed (2026-12-07)                         | Po (2026-12-08)                                                                                   | Dowód                                                             |
| ---------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Przerwa w Auth przy logowaniu                  | 302 `?error=fetch%20failed`, brak logu     | 302 `?error=auth_unavailable`, `console.error("Supabase Auth unavailable", {step: "sign_in", …})` | test trasy (`src/test-support/routes/auth.test.ts`)               |
| Przerwa w Auth lub błąd maila przy rejestracji | 302 z surowym komunikatem, brak logu       | 302 `?error=auth_unavailable`, `console.error` z `step: "sign_up"`                                | test trasy                                                        |
| Złe hasło                                      | 302 `?error=Invalid%20login%20credentials` | 302 `?error=invalid_credentials`, bez logu (oczekiwane)                                           | **produkcja:** smoke „signin reaches Supabase”, run 48028401076   |
| `email_not_confirmed`                          | surowy komunikat, brak logu                | stały kod i `console.warn("Supabase Auth rejected the request", {code})`                          | test trasy                                                        |
| Nieudany `signOut()`                           | wynik odrzucony                            | `console.error("Supabase sign-out failed", …)`; przekierowanie na `/` bez komunikatu              | test trasy                                                        |
| Spreparowany `?error=<tekst>`                  | tekst na stronie                           | brak komunikatu dla nieznanego kodu                                                               | test `authErrorMessage`                                           |
| Która wersja obsługuje ruch                    | nie do ustalenia z zewnątrz                | `X-Worker-Version` na 200 i 302                                                                   | **produkcja:** `X-Worker-Version: be21992e…`, później `f288825c…` |

Dowód uruchomieniowy jest częściowy. Ścieżki awarii Auth pokazują testy tras na podstawionym auth-js. Prawdziwego wyłączenia Supabase nie wywoływano. Na produkcji sprawdzono ścieżkę złego hasła i nagłówek wersji.

## 4. Zmiany od ostatniego audytu

| Poprzedni id            | Status                  | Dowód                                                                                                                                  |
| ----------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| AU1                     | fixed                   | `signin.ts:17-22`: `authFailureCode` → `logAuthFailure` → `?error=<code>`; run 48028401076.                                            |
| AU2                     | fixed                   | `signup.ts:17-22`, ten sam mechanizm z `step: "sign_up"`.                                                                              |
| AU3                     | still open              | Brak `emailRedirectTo`, `exchangeCodeForSession` i trasy callback w `src/`.                                                            |
| AU4                     | changed (high → medium) | `signout.ts`: błąd jest logowany (`auth-log.ts:34-37`), ale użytkownik nadal trafia na `/` bez informacji, że ciasteczka mogły zostać. |
| AU5                     | fixed                   | `auth-log.ts:28-31`: `warn` dla `email_not_confirmed` i nieznanych kodów.                                                              |
| AU6                     | still open              | `middleware.ts:44-50`: log przerwy nadal bez `message` i `cf-ray`. Trasy Auth mają `message`, middleware nie.                          |
| AU7                     | still open              | `signup.ts` nie sprawdza `data.user.identities`.                                                                                       |
| AU8                     | still open              | `confirm-email.astro:5` i `Topbar.astro:4` nie znają wyniku `unavailable`.                                                             |
| AU9                     | still open              | `signin.ts:8-9`: `form.get() as string`, bez `z`.                                                                                      |
| AU10                    | fixed                   | `signin.astro` i `signup.astro`: `authErrorMessage` z listą dozwolonych kodów.                                                         |
| AU11                    | still open              | `middleware.ts:53-61` bez zmian.                                                                                                       |
| PL1                     | still open              | `supabase.ts:6-8` bez zmian.                                                                                                           |
| PL2                     | changed (częściowo)     | Trasy Auth logują ustrukturyzowane pola. Reszta tras bez zmian. Nigdzie nie ma user id ani wersji.                                     |
| PG1–PG9, M1–M9, PL3–PL7 | still open              | Pliki niezmienione od `2678a6f` (`git diff --stat 2678a6f HEAD`).                                                                      |
| P6 (2026-11-26)         | fixed                   | Jak AU1 i AU2.                                                                                                                         |
| P7 (2026-11-26)         | changed                 | Jak AU4.                                                                                                                               |
| P8 / X8                 | changed (częściowo)     | `X-Worker-Version` w odpowiedziach. Linie logów nadal bez wersji.                                                                      |

**Nowe ustalenie spoza audytu:** krok `Wait for the new version to serve production` sprawdzał `wrangler deployments status` i `/` → 200, co spełnia też poprzednia wersja. Smoke po wdrożeniu PR #24 trafił w starą wersję i wywołał rollback poprawnego kodu, a smoke po rollbacku trafił w nową. Naprawione w `context/archive/2026-12-08-deploy-version-wait/` (PR #25). Wdrożenia `be21992e` i `f288825c` przeszły z nowym krokiem.

## 5. Rekomendowana kolejność dalszych poprawek

Bez zmian względem §6 raportu 2026-12-07, z punktem 1 wykonanym:

1. ~~Trasy Auth klasyfikują i logują błędy~~ (zrobione; zostaje komunikat dla AU4).
2. **PL1:** brak konfiguracji jest głośny (log i 503), a produkcyjny smoke go łapie.
3. Wspólny helper `src/lib/log.ts` (PL2) z user id i wersją, `warn` na gałęziach „brak danych”.
4. Odtworzenie logu przy wczytaniu `[id].astro` (M1, M5, M6, M8) i `500.astro`.
5. Kanał błędów klienta.

## 6. Metoda i ograniczenia

- **Tryb weryfikacji, bez subagentów.** Wyznaczyłem pliki zmienione od `2678a6f` (`git diff --stat`) i ponownie przeczytałem kod dla każdego ustalenia, którego dotyczą: `signin.ts`, `signup.ts`, `signout.ts`, `auth-log.ts`, `middleware.ts:36-62`, `supabase.ts:1-10`, `confirm-email.astro`, `Topbar.astro`. Ustalenia w niezmienionych plikach oznaczyłem jako `still open` na podstawie diffu, bez ponownego czytania.
- **Dowody uruchomieniowe:**
  - testy tras i jednostek (`src/test-support/routes/auth.test.ts`, `src/lib/services/auth.test.ts`, `src/lib/services/worker-version.test.ts`), które nie przechodziły przed poprawką i z kontrolą celowego zepsucia;
  - produkcyjny smoke w runach 48028401076 i 48029835178;
  - nagłówek odczytany z produkcji.
- **Nie zweryfikowano:** zachowania przy prawdziwej przerwie Supabase Auth na produkcji ani tego, jak Workers Logs pokazują nowe linie `Supabase Auth unavailable` ze `step`.
