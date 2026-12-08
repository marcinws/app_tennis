# Trasy logowania klasyfikują i logują błędy Supabase Auth — Implementation Plan

## Overview

`signin.ts`, `signup.ts` i `signout.ts` wołają auth-js bez `classifyAuthError`. Każdy błąd, także przerwa w Auth i 429, wraca jako przekierowanie z surowym `error.message`, bez linii w Workers Logs, a wynik `signOut()` jest odrzucany. Audyt 2026-12-07: AU1 (critical), AU2, AU4, AU5, AU10, P6, P7.

## Desired End State

- **Przerwa w Auth (status 0, 5xx, 429, `AuthRetryableFetchError`) przy logowaniu lub rejestracji:**
  - `console.error("Supabase Auth unavailable", {step, name, status, code, message})`;
  - przekierowanie z `?error=auth_unavailable`;
  - komunikat „spróbuj za chwilę”.
- **Odrzucenie przez Auth:**
  - stały kod w URL: `invalid_credentials`, `email_not_confirmed`, `user_already_exists`, `weak_password`, a dla reszty `sign_in_failed` lub `sign_up_failed`;
  - `console.warn` z kodem dla odrzuceń innych niż zwykły błąd użytkownika (np. `email_not_confirmed`, nieznane kody).
- **Strony `signin.astro` i `signup.astro`:** pokazują tylko komunikaty z listy dozwolonych kodów, więc spreparowany link nie wstawi własnego tekstu.
- **Nieudany `signOut()`:** `console.error("Supabase sign-out failed", {...})`.
- **Smoke:** oczekuje `?error=invalid_credentials` zamiast `Invalid%20login%20credentials`.

## What We're NOT Doing

- Komunikat dla użytkownika po nieudanym wylogowaniu (AU4, część UI).
- Callback potwierdzania maila (AU3).
- Walidacja `z` formularzy auth (AU9).
- Brak konfiguracji Supabase w middleware (PL1).

## Phase 1: Klasyfikacja i log w trasach Auth

### Changes Required

- **`src/lib/services/auth.ts`:**
  - `AUTH_ERROR_MESSAGES`;
  - `authFailureCode(error, step)` oparte na `classifyAuthError`;
  - `authErrorMessage(code)` z listą dozwolonych kodów (wzór: `goalErrorMessage`).
- **`src/pages/api/auth/{signin,signup,signout}.ts`:** kod zamiast `error.message`, log zależny od wyniku klasyfikacji.
- **`src/pages/auth/{signin,signup}.astro`:** `authErrorMessage(error)`.
- **`scripts/smoke.mjs`:** oczekiwany kod w dwóch krokach logowania.
- **Testy:**
  - `src/lib/services/auth.test.ts`: mapowanie kodów i lista dozwolonych;
  - `src/test-support/routes/auth.test.ts`: trasy na fake'u auth-js (przerwa → log i `auth_unavailable`, złe hasło → `invalid_credentials` bez `error`, `signOut` z błędem → log).

### Success Criteria

#### Automated Verification

- Nowe testy nie przechodzą przed poprawką, a po niej przechodzą.
- Break-check: usunięcie logu przerwy w `signin.ts` robi test trasy czerwonym.
- `npm run lint`, `npx astro check` i `npm test` przechodzą.
- `npm run smoke` na lokalnym preview przechodzi.

#### Manual Verification

- Na PR job `smoke` jest zielony.

## Progress

### Phase 1: Klasyfikacja i log w trasach Auth

#### Automated

- [x] 1.1 Nowe testy czerwone przed poprawką, zielone po niej — 0dcb464
- [x] 1.2 Break-check logu przerwy w signin.ts — 0dcb464
- [x] 1.3 Lint, astro check i npm test przechodzą — 0dcb464
- [x] 1.4 Smoke lokalnie przechodzi — 0dcb464

#### Manual

- [x] 1.5 Job smoke na PR zielony — 0dcb464
