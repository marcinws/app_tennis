---
change_id: testing-sync-queue-offline
title: Testy kolejki synchronizacji bez sieci (rollout faza 2)
status: archived
created: 2026-12-01
updated: 2026-12-02
archived_at: 2026-12-02T10:25:17Z
---

## Notes

Open a change folder for rollout Phase 2 of context/foundation/test-plan.md: "Kolejka synchronizacji bez sieci".
Risks covered: #2 (punkty zapisane bez sieci przepadają albo dublują się po powrocie sieci, po przeładowaniu w trybie offline albo przy odpowiedzi 4xx/5xx/503 auth_unavailable). Test types planned: integration.
Risk response intent: #2 — prove that every point recorded offline reaches the server exactly once; a transient error never removes the entry from the queue, and a permanent rejection leaves a trace; challenge "a final 200 status means nothing was lost"; avoid mocking the queue itself, happy-path-only tests, and not checking the server-side write count.
Carried over from rollout Phase 1 (context/archive/2026-12-01-testing-score-and-undo/): the deferred test that useMatchLog undo() removes exactly the last action, including while a sync request is in flight.
After creating the folder, follow the downstream continuation rule.
