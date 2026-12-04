---
change_id: testing-quality-gates
title: Bramki jakości — wdrożenie bez migracji zatrzymane, etapy 1–4 w hookach i CI (rollout faza 5)
status: archived
created: 2026-12-04
updated: 2026-12-04
archived_at: 2026-12-04T12:46:13Z
---

## Notes

Rollout Phase 5 of context/foundation/test-plan.md: "Bramki jakości".
Risks covered: #5 (wdrożenie przechodzi produkcyjny smoke, choć migracja nie trafiła na produkcję, więc nowa funkcja zwraca 500) and cross-cutting (utrwalenie etapów 1–4 w hookach agenta i CI). Test types planned: gates + post-edit hook.
Risk response intent: #5 — prove that a deploy of code needing an unpushed migration is stopped before production or rolled back; challenge "zielony produkcyjny smoke znaczy, że produkcja działa"; avoid a manual checklist in place of an automatic gate. Cross-cutting — prove that the tests from stages 1–4 (unit, sync-queue integration, E2E, route tests, Data API smoke) run automatically where a regression would otherwise slip through (agent post-edit hook, pre-commit, CI).
