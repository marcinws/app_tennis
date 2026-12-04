# Bramki jakości (etap 5) — Plan Brief

> Full plan: `context/changes/testing-quality-gates/plan.md`
> Research: `context/changes/testing-quality-gates/research.md`

## What & Why

Wdrożenie kodu, którego migracji nie ma na produkcyjnej bazie, ma zostać zatrzymane, zanim nowa wersja obsłuży ruch (ryzyko #5). Dziś pilnuje tego tylko ręczna checklista. Trzy razy z rzędu `db push` nie zapisał migracji, a produkcyjny smoke i tak przeszedł. Do tego testy z etapów 1–4 mają działać w pętli agenta, a czerwone CI ma blokować merge.

## Starting Point

- Produkcyjny smoke nie dotyka bazy, a żaden krok CI nie łączy się z produkcyjną bazą.
- `main` nie jest chroniona.
- W pętli agenta nie ma żadnego hooka. Pre-commit uruchamia tylko lint-staged.
- CI na PR i pushu uruchamia wszystkie testy etapów 1–4. Dopiero `deploy` czeka na zielone `ci` i `smoke`.

## Desired End State

- **Bramka przed `wrangler deploy`.** Job `deploy` sprawdza, że każda wersja z `supabase/migrations/` jest na produkcji, a Data API widzi każdą tabelę z migracji. Inaczej nie wdraża.
- **Dowód w jobie `smoke`.** Na każdym PR bramka uruchamia się na lokalnym Supabase: przechodzi na zgodnym stanie i wywraca się na sztucznej migracji.
- **Ochrona `main`.** PR wymaga zielonych `ci` i `smoke`.
- **Hooki agenta.** Agent dostaje wynik testów po edycji i na koniec tury.

## Key Decisions Made

| Decision             | Choice                                                                                                            | Why (1 sentence)                                                                                  | Source             |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------ |
| Mechanizm bramki     | Wersje migracji z bazy + sonda anon tabel przez Data API                                                          | Wersje wykrywają każdy brak, a sonda także brak tabeli w Exposed schemas (PGRST002)               | Plan               |
| Odczyt wersji        | `supabase migration list --db-url` z JSON na stdout, bez `psql`                                                   | Sprawdzone lokalnie: JSON z pustym `remote` dla brakującej wersji; CLI już jest w devDependencies | Plan (weryfikacja) |
| Sekret i uprawnienia | Jeden sekret `SUPABASE_DB_URL` (pooler) z rolą `migrations_reader` tylko do odczytu                               | Rola z samym `select` na `schema_migrations` wystarcza i nie może pisać (sprawdzone lokalnie)     | Plan               |
| Miejsce bramki       | Job `deploy`, przed `wrangler deploy`                                                                             | Czerwona bramka oznacza brak wdrożenia, więc zły kod nie obsłuży ruchu; sekret nie trafia na PR   | Plan               |
| `db push --dry-run`  | Odrzucony                                                                                                         | Kończy się kodem 0 także przy oczekujących migracjach                                             | Plan (weryfikacja) |
| Dowód bramki         | Para przebiegów w jobie `smoke` na lokalnym Supabase                                                              | Wyrocznia to sztuczny plik i tabela z testu, nie mock wyjścia CLI                                 | Plan               |
| Ochrona `main`       | Wymagane `ci` i `smoke`, administrator może pushować                                                              | Czerwone CI na PR przestaje być ignorowalne, commity archiwizacji idą dalej bezpośrednio          | Plan               |
| Hooki                | `/10x-configure-hook`: `vitest related` po edycji, `npm test` + `astro check` + lint na koniec tury, bez pre-push | Gotowy przepis z dowodem na zepsutym pliku; CI i tak blokuje wdrożenie                            | Plan               |

## Scope

**In scope:**

- `scripts/check-migrations.mjs` i `npm run check:migrations`;
- przebieg pozytywny i negatywny w jobie `smoke`;
- krok bramki w jobie `deploy`;
- ochrona `main`;
- hooki Claude Code;
- dokumentacja: plan testów §5, §6.5 i §6.6, `deploy-plan.md` 3.5 oraz `CLAUDE.md`.

**Out of scope:**

- automatyczne `db push`;
- porównywanie treści schematu;
- sprawdzanie uprawnień `authenticated`, RLS i ustawień Auth;
- konto smoke i zapisy na produkcji;
- bramka na PR przeciw produkcji;
- pre-push;
- luka zapisu `events` z etapu 4.

## Architecture / Approach

`check-migrations.mjs` (bez zależności) uruchamia binarkę `supabase` z pakietu bez powłoki i porównuje pola `local` i `remote`. Następnie sonduje `GET /rest/v1/<tabela>?select=*&limit=0` kluczem anon i oczekuje kodu `42501`. Każdy inny stan kończy się wyjściem 1. Ten sam skrypt działa w trzech miejscach:

- w jobie `smoke` przeciw lokalnemu Supabase, raz na zgodnym stanie i raz na kopii ze sztuczną migracją;
- w jobie `deploy` przeciw produkcji, przed `wrangler deploy`;
- lokalnie przez `npm run check:migrations`.

## Phases at a Glance

| Phase                             | What it delivers                                               | Key risk                                                              |
| --------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1. Skrypt bramki z dowodem w CI   | Skrypt, polecenie npm, para przebiegów w `smoke`               | Format JSON CLI zmieni się przy aktualizacji `supabase` (fail closed) |
| 2. Bramka przed `wrangler deploy` | Krok w `deploy`; Twoja rola i sekret                           | Pooler odrzuci rolę spoza `postgres`; bez sekretu wdrożenie stoi      |
| 3. Ochrona `main`                 | Wymagane `ci` i `smoke`                                        | Ustawienie poza repo — trzeba je opisać                               |
| 4. Hooki agenta                   | `.claude/settings.json` i skrypty hooków z dowodem             | Koniec tury dłuższy o testy, `astro check` i lint                     |
| 5. Dokumentacja                   | §5, §6.5 i §6.6, 3.5 i `CLAUDE.md` zgodne ze stanem faktycznym | —                                                                     |

**Prerequisites:**

- lokalny Supabase (Podman) do faz 1 i 4;
- przed merge fazy 2: Twoja rola `migrations_reader` i sekret `SUPABASE_DB_URL` w środowisku `production`;
- Twoja zgoda na `gh api` w fazie 3.

**Estimated effort:** ~2 sesje. Najdłużej trwa faza 2, bo czeka na Twoje kroki w panelach.

## Open Risks & Assumptions

- Pooler (Supavisor) w trybie Session przyjmie rolę `migrations_reader` w formacie `migrations_reader.<project-ref>`. Lokalnie nie da się tego sprawdzić. W razie problemu: ta sama rola przez bezpośredni host nie zadziała (IPv6), więc wtedy rozważymy inny tryb poolera.
- Zakładam, że `SUPABASE_URL` i `SUPABASE_KEY` w repo to produkcyjny URL i klucz anon. Potwierdzasz to w fazie 2; jeśli nie, ustawiasz sekrety środowiska `production`.
- JSON z `migration list` to zachowanie CLI 2.122.0, gdy stdout nie jest terminalem. Aktualizacja `supabase` może je zmienić. Bramka wtedy się wywróci (fail closed), a nie przepuści wdrożenia.

## Success Criteria (Summary)

- Wdrożenie z brakującą migracją kończy się czerwoną bramką przed `wrangler deploy`, a nie 500 na produkcji.
- Każdy PR udowadnia w `smoke`, że bramka wykrywa brakującą migrację i tabelę.
- Agent widzi nieprzechodzący test w tej samej turze, w której go zepsuł, a czerwony PR nie da się zmergować.
