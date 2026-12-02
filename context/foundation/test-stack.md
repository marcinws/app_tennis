# Test stack

## E2E

<!-- Written by /10x-e2e-setup. Re-run it to change this section; other skills only read it. -->

- runner: Playwright Test, @playwright/test 1.65.2
- config: playwright.config.ts
- single-spec command: npx playwright test tests/e2e/<name>.spec.ts
- full-suite command: npm run test:e2e (= npx playwright test)
- base URL: http://localhost:4321
- port: 4321 (detected from Astro's default preview port and CI `npm run preview -- --port 4321`; detected default 4321, override with E2E_PORT)
- web server command: npm run build && npm run preview -- --port $E2E_PORT (with ASTRO_PREVIEW_BACKGROUND=1); reuseExistingServer outside CI
- auth setup project: setup (tests/e2e/auth.setup.ts), credentials from E2E_USERNAME / E2E_PASSWORD in .env
- storageState: playwright/.auth/user.json (gitignored)
- seed: tests/e2e/seed.spec.ts — protects #4 (po przeładowaniu trwającego meczu wynik i serwujący są takie same jak przed przeładowaniem; wariant z siecią)
- browser CLI: playwright-cli, command skill at .claude/skills/playwright-cli/SKILL.md
- updated: 2026-12-02

### Uruchomienie od zera (Windows, lokalnie)

1. Podman: `podman machine start` (po restarcie komputera maszyna jest zatrzymana). Pierwszy raz: `podman machine init`; wymaga WSL2.
2. Lokalny Supabase: `npx supabase start` (ten sam zestaw co w CI; `-x studio,imgproxy,...` przyspiesza start).
3. `.env` i `.dev.vars`: `SUPABASE_URL` i `SUPABASE_KEY` z `npx supabase status -o env` (`API_URL`, `ANON_KEY`); URL musi wskazywać `127.0.0.1`. Build czyta `.env`, preview (workerd) czyta `.dev.vars`.
4. Konto testowe tylko w lokalnym Supabase (rejestracja przez `/auth/signup`, potwierdzenie e-mail jest wyłączone lokalnie); dane w `.env` jako `E2E_USERNAME` i `E2E_PASSWORD`. Nigdy na produkcyjnym projekcie.
5. `npx playwright install chromium`, potem `npm run test:e2e`. Przed uruchomieniem nic nie może słuchać na porcie 4321, inaczej Playwright użyje starego serwera.
