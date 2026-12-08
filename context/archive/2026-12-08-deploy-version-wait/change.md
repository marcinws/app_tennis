---
change_id: deploy-version-wait
title: Job deploy czeka na wersję, która faktycznie obsługuje ruch
status: archived
created: 2026-12-08
updated: 2026-12-08
archived_at: 2026-12-08T09:28:24Z
---

## Notes

Wdrożenie PR #24 (run 48024313359) zostało wycofane mimo poprawnego kodu. Krok „Wait for the new version to serve production” sprawdzał tylko `wrangler deployments status` i `/` → 200, co spełnia też poprzednia wersja. Smoke o 09:01:27 trafił w starą wersję (`?error=Invalid%20login%20credentials`), a smoke po rollbacku o 09:01:30 w nową (`?error=invalid_credentials`). Zamyka też X8 z audytu 2026-12-07 w części „wersja widoczna z zewnątrz”.
