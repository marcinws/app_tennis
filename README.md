# Tennis Match Companion

Lets a parent record a child's whole tennis tournament match on a phone, tell the child the score the moment they ask, and keep notes on the child's goals from the same match.

**Live:** https://tennis-match-companion.marcin-wojcik-swidnik.workers.dev (sign up with any email and password; no email confirmation)

## Main flow

1. Sign in with email and password.
2. Pick a player, an optional tournament name, the match format and the first server.
3. Record each point with one tap, undo mistakes, follow the serve hint. Points recorded without network are kept on the phone and synced later.
4. Mark an observation against one of the player's goals with one tap, or write a short note.
5. Open the match summary: score, game list, goals, observations and notes on one screen. Earlier matches stay in the history.

Formats: best of 3 sets with tie-break, 2 sets plus a super tie-break, or short sets; games with or without advantage.

## Project documents

The project was built with Claude Code and the 10xDevs skills, driven by the documents in `context/`:

- `context/foundation/prd.md` — product requirements (scope of the MVP)
- `context/foundation/roadmap.md` — foundation F-01 and slices S-01 to S-09, all done
- `context/foundation/tech-stack.md`, `context/foundation/infrastructure.md` — stack and hosting decisions
- `context/foundation/test-plan.md`, `context/foundation/test-stack.md` — test strategy and tooling
- `context/archive/` — every change with its plan, progress and review
- `context/audits/observability/` — observability audits and their verification
- `CLAUDE.md` — rules for the coding agent
- `context/certification/10xbuilder.md` — 10xDevs 10xBuilder submission summary

Bootstrapped from [10x-astro-starter](https://github.com/przeprogramowani/10x-astro-starter).

## Tech Stack

- [Astro](https://astro.build/) v7 - Modern web framework with server-first rendering
- [React](https://react.dev/) v19 - UI library for interactive components
- [TypeScript](https://www.typescriptlang.org/) v6 - Type-safe JavaScript
- [Tailwind CSS](https://tailwindcss.com/) v4 - Utility-first CSS framework
- [Supabase](https://supabase.com/) - Postgres with row-level security, authentication
- [Vitest](https://vitest.dev/) and [Playwright](https://playwright.dev/) - unit, integration and end-to-end tests
- [Cloudflare Workers](https://workers.cloudflare.com/) - Edge deployment runtime

## Prerequisites

- Node.js v26.13.0 (as specified in `.nvmrc`)
- npm (comes with Node.js)

## Getting Started

1. Clone the repository:

```bash
git clone https://github.com/marcinws/app_tennis.git
cd app_tennis
```

2. Install dependencies:

```bash
npm install
```

3. Set up Supabase and configure environment variables — see [Supabase Configuration](#supabase-configuration) below.

4. Create a `.dev.vars` file for local Cloudflare dev secrets:

```bash
cp .env.example .dev.vars
```

5. Run the development server:

```bash
npm run dev
```

## Available Scripts

- `npm run dev` - Start development server (Cloudflare workerd runtime)
- `npm run build` - Build for production
- `npm run preview` - Preview production build
- `npm run lint` - Run ESLint with type-checked rules
- `npm run lint:fix` - Auto-fix ESLint issues
- `npm run format` - Run Prettier
- `npm test` - Run the Vitest unit tests once (`src/**/*.test.ts`)
- `npm run test:watch` - Run Vitest in watch mode
- `npm run smoke` - Smoke test the auth flow against a running server (`BASE_URL`, defaults to `http://localhost:4321`)
- `npm run test:e2e` - Playwright end-to-end tests (needs local Supabase and a test account, see `context/foundation/test-stack.md`)
- `npm run check:migrations` - Check that every migration in `supabase/migrations/` is applied

## Project Structure

```md
.
├── src/
│ ├── layouts/ # Astro layouts
│ ├── pages/ # Astro pages (players, matches, auth)
│ │ └── api/ # API endpoints
│ ├── components/ # UI components (Astro & React), hooks with sync queues
│ ├── lib/services/ # Domain rules: scoring, formats, goals, sync (pure, unit-tested)
│ └── test-support/ # Test harness and route tests
├── supabase/migrations/ # Database schema with RLS policies
├── tests/e2e/ # Playwright specs
├── scripts/ # Smoke test and migration gate
├── context/ # Product, planning and audit documents
├── wrangler.jsonc # Cloudflare Workers config
```

## Supabase Configuration

This project uses [Supabase](https://supabase.com/) for authentication. Environment variables are declared via Astro's `astro:env` schema and are treated as **server-only secrets** — they are never exposed to the client.

### First-time setup (local, no cloud project needed)

Requires [Docker](https://www.docker.com/) and ~7 GB RAM.

1. Create your `.env` file:

```bash
cp .env.example .env
```

2. Initialize the local Supabase project (creates a `supabase/` config folder):

```bash
npx supabase init
```

3. Start the local stack (downloads Docker images on first run):

```bash
npx supabase start
```

4. Copy the credentials printed by the CLI into your `.env` and `.dev.vars`:

```
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_KEY=<anon key from CLI output>
```

5. To stop the stack when done:

```bash
npx supabase stop
```

The local Studio UI is available at `http://localhost:54323`.

No database tables or migrations are required — this project uses Supabase Auth's built-in `auth.users` table only.

### Using a cloud Supabase project instead

If you prefer to use a hosted Supabase project, add these variables to your `.env` and `.dev.vars` files:

| Variable       | Description                                                |
| -------------- | ---------------------------------------------------------- |
| `SUPABASE_URL` | Project URL from Supabase dashboard → Settings → API       |
| `SUPABASE_KEY` | `anon` public key from Supabase dashboard → Settings → API |

```
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_KEY=<anon-key>
```

### Email confirmation in local development

By default Supabase requires email confirmation before a user can sign in. To skip this during local development:

1. Open the Supabase dashboard for your project
2. Go to **Authentication → Email → Confirm email**
3. Toggle it **off**

Users can then sign in immediately after sign-up without clicking a confirmation link.

### Auth routes

| Route                 | Description                                                               |
| --------------------- | ------------------------------------------------------------------------- |
| `/auth/signin`        | Email/password sign-in form                                               |
| `/auth/signup`        | Email/password sign-up form                                               |
| `/auth/confirm-email` | Post-signup "check your inbox" page                                       |
| `/matches`            | Match history (protected: redirects to `/auth/signin` if unauthenticated) |

Route protection is handled in `src/middleware.ts`. Add paths to the `PROTECTED_ROUTES` array there to require authentication.

## Deployment

This project deploys to [Cloudflare Workers](https://workers.cloudflare.com/).

1. Build the project:

```bash
npm run build
```

2. Deploy with Wrangler:

```bash
npx wrangler deploy
```

Set `SUPABASE_URL` and `SUPABASE_KEY` as secrets in your Cloudflare dashboard or via `npx wrangler secret put`.

## Smoke test

`scripts/smoke.mjs` is a dependency-free Node script that walks the whole auth flow (sign-up, sign-in, protected page, sign-out) over HTTP. Run it against the dev server or the production preview after dependency upgrades:

```bash
npm run dev            # or: npm run build && npm run preview
BASE_URL=http://localhost:4321 npm run smoke
```

It needs a reachable Supabase instance (local or cloud) with email confirmation disabled. The default mode creates an account, so against production run only `SMOKE_MODE=production npm run smoke`, which writes no data.

## CI

GitHub Actions runs two jobs on every push and PR to `main`, and a third on pushes to `main`:

- **ci** — lint, `astro check`, unit tests (`npm test`) and build. Configure `SUPABASE_URL` and `SUPABASE_KEY` as repository secrets for the build step.
- **smoke** — starts a local Supabase via the Supabase CLI, builds, serves the production preview on the Cloudflare runtime, runs `npm run smoke` and the Playwright tests against it, and proves the migration gate. No secrets required.
- **deploy** — after green `ci` and `smoke` on `main` only: checks that every migration is in the production database, deploys with `wrangler deploy`, waits until responses carry the new version (`X-Worker-Version`), runs `SMOKE_MODE=production npm run smoke` and rolls back to the pre-deploy version if that fails. Needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets. A manual run with `simulate_check_failure` rehearses the rollback.

## License

MIT
