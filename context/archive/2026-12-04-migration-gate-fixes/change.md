---
change_id: migration-gate-fixes
title: Bramka migracji — wersje tylko w bazie jako ostrzeżenie, tabele bez public. jako błąd
status: archived
created: 2026-12-04
updated: 2026-12-07
archived_at: 2026-12-07T13:23:55Z
---

## Notes

F1: wersje migracji obecne w bazie, a nieznane repo (remote bez local) blokują deploy — commit cofający PR z migracją oraz push na main między `db push` a merge; zmienić na ostrzeżenie, bo baza przed kodem jest bezpieczna (3.5, migracje addytywne), i dostosować przebiegi w jobie smoke. F2: `create table` bez prefiksu `public.` jest po cichu pomijany przez sondę Data API (lokalnie: `create table matches_x` → nadal „5 tables”); ma kończyć się błędem zamiast pomijania. Źródło: przegląd PR #22 etapu 5 (context/archive/2026-12-04-testing-quality-gates/).
