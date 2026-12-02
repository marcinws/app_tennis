---
change_id: testing-e2e-offline-reload
title: Testy E2E offline i przeładowania w trakcie meczu (rollout faza 3)
status: archived
created: 2026-12-02
updated: 2026-12-02
archived_at: 2026-12-02T12:31:55Z
---

## Notes

Open a change folder for rollout Phase 3 of context/foundation/test-plan.md: "E2E: offline i przeładowanie w trakcie meczu".
Risks covered: #2 (punkty zapisane bez sieci przepadają albo dublują się po powrocie sieci, po przeładowaniu w trybie offline albo przy odpowiedzi 4xx/5xx/503 auth_unavailable), #4 (po przeładowaniu lub ponownym otwarciu trwającego meczu stan różni się od stanu sprzed przeładowania). Test types planned: e2e.
Risk response intent:

- #4: prove that reloading the page mid-match, with and without network, shows the same score, server and point count; challenge "the data is on the server, so the screen after reload will match"; ground where the screen takes its state from after reload and what wins when the phone and the server disagree.
- #2: prove in a real browser that points recorded offline survive a reload while offline and reach the server exactly once after the network returns; do not duplicate in E2E what the Phase 2 queue integration tests (src/components/hooks/*-store.test.ts) already catch.
  Playwright is not set up yet (no playwright.config, no context/foundation/test-stack.md) — /10x-e2e-setup is a prerequisite before /10x-e2e.
