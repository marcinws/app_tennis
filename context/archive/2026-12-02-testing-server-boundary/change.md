---
change_id: testing-server-boundary
title: Testy granicy serwera — walidacja wejścia i izolacja kont (rollout faza 4)
status: archived
created: 2026-12-02
updated: 2026-12-04
archived_at: 2026-12-04T10:22:49Z
---

## Notes

Open a change folder for rollout Phase 4 of context/foundation/test-plan.md: "Granica serwera: walidacja i izolacja kont".
Risks covered: #6 (serwer przyjmuje dziennik zdarzeń albo wynik gema, który klient by odrzucił, i zapisuje mecz w niemożliwym stanie), #7 (inne konto odczytuje lub zmienia mecze, notatki albo obserwacje właściciela). Test types planned: unit + smoke.
Risk response intent:

- #6: trasa odrzuca niemożliwe zdarzenia i wyniki gemów niezgodne z formatem odpowiedzią 4xx i niczego nie zapisuje; zakwestionować „klient waliduje, więc serwer nie musi”; unikać testowania walidacji formularza w przeglądarce zamiast trasy.
- #7: cudze konto dostaje 403/404 albo nic nie zmienia na każdej tabeli z danymi meczu, także przez bezpośrednie wywołania Data API; zakwestionować „endpoint sprawdza zalogowanie, więc sprawdza też właściciela”; unikać powielania istniejącego smoke w Vitest.
  After creating the folder, follow the downstream continuation rule.
