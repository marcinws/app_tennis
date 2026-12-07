// Migration gate: proves the database has every migration from supabase/migrations and the Data API sees every
// table they create. Three times `supabase db push` reported nothing and applied nothing, and a missing exposed
// schema broke production while CI stayed green, so this checks the result instead of trusting the push.
// Zero dependencies on purpose and read-only: it lists migrations and sends GETs that anon is refused.
// Run: SUPABASE_DB_URL=... SUPABASE_URL=... SUPABASE_KEY=<anon> node scripts/check-migrations.mjs [--workdir <dir>]
// Never reads .env, so a run cannot pick up another project's values by accident. Values are never printed.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { URL, fileURLToPath } from "node:url";

const REQUIRED_ENV = ["SUPABASE_DB_URL", "SUPABASE_URL", "SUPABASE_KEY"];
// anon has every privilege revoked, so an existing table answers 401 with permission denied (see scripts/smoke.mjs).
// A missing table is a 404 PGRST205 and a schema missing from Data API settings is PGRST002.
const EXPECTED_STATUS = 401;
const PERMISSION_DENIED = "42501";
const MIGRATION_FILE = /^(\d+)_.*\.sql$/;
// Optional schema, each part optionally double-quoted: public.x, "public"."x", x, private.x.
const CREATE_TABLE =
  /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:("?)([a-z_][\w$]*)\1\s*\.\s*)?("?)([a-z_][\w$]*)\3/gi;

function fail(message) {
  console.log(`FAIL  ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  let workdir = fileURLToPath(new URL("..", import.meta.url));
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--workdir" && argv[i + 1]) workdir = argv[++i];
    else if (arg.startsWith("--workdir=") && arg.length > "--workdir=".length) workdir = arg.slice("--workdir=".length);
    else fail(`Unknown or incomplete argument "${arg}"; usage: check-migrations.mjs [--workdir <dir>]`);
  }
  return path.resolve(workdir);
}

// The DB URL carries the password, so anything from the CLI is scrubbed before it reaches the CI log.
function redact(text, dbUrl) {
  let result = text.split(dbUrl).join("<SUPABASE_DB_URL>");
  // An unparseable URL has no password to pick out; the generic pattern below still hides any user:password@ part.
  const password = URL.canParse(dbUrl) ? new URL(dbUrl).password : "";
  if (password) {
    result = result.split(password).join("***");
    result = result.split(decodeURIComponent(password)).join("***");
  }
  return result.replace(/(postgres(?:ql)?:\/\/[^:/@\s]+:)[^@\s]+@/gi, "$1***@");
}

// The npm package's bin is a Node launcher that runs the native binary from an optional dependency; no install
// script is involved, so it works after `npm ci`. Run without a shell, because on Windows npx is npx.cmd.
function runMigrationList(dbUrl, workdir) {
  const require = createRequire(import.meta.url);
  let cliPath;
  try {
    const pkgDir = path.dirname(require.resolve("supabase/package.json"));
    cliPath = path.join(pkgDir, "dist", "supabase.js");
  } catch (error) {
    fail(`Supabase CLI package not found (${error.message}); run npm install`);
  }
  if (!existsSync(cliPath)) fail(`Supabase CLI launcher missing at ${cliPath}`);
  // --output-format json is required: without it the CLI prints a text table and switches to JSON
  // only when it detects an AI agent in the environment (AI_AGENT, CLAUDECODE), never in CI.
  const args = [cliPath, "migration", "list", "--db-url", dbUrl, "--workdir", workdir, "--output-format", "json"];
  return spawnSync(process.execPath, args, {
    encoding: "utf8",
    // JSON (also for errors) goes to stdout; progress and notices go to stderr.
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
  });
}

function checkVersions(dbUrl, workdir, fileVersions) {
  const result = runMigrationList(dbUrl, workdir);
  // With --output-format json the CLI prints its errors as JSON on stdout, sometimes with exit code 0
  // (e.g. DbConnectError), so a failure shows both streams, scrubbed.
  const showOutput = () => {
    for (const stream of [result.stderr, result.stdout]) {
      const text = redact(stream ?? "", dbUrl)
        .trim()
        .slice(0, 4000);
      if (text) console.log(text.replace(/^/gm, "      "));
    }
  };
  if (result.error) {
    console.log(`FAIL  supabase migration list could not run: ${redact(result.error.message, dbUrl)}`);
    showOutput();
    return false;
  }
  if (result.status !== 0) {
    console.log(`FAIL  supabase migration list exited with ${result.status ?? `signal ${result.signal}`}`);
    showOutput();
    return false;
  }
  let migrations;
  try {
    ({ migrations } = JSON.parse(result.stdout));
  } catch (error) {
    console.log(`FAIL  supabase migration list did not print JSON on stdout (${redact(error.message, dbUrl)})`);
    showOutput();
    return false;
  }
  if (!Array.isArray(migrations)) {
    console.log("FAIL  supabase migration list printed JSON without a migrations array");
    showOutput();
    return false;
  }

  const notApplied = migrations.filter((m) => m.local && !m.remote).map((m) => m.local);
  const unknownToRepo = migrations.filter((m) => m.remote && !m.local).map((m) => m.remote);
  // The CLI read the same folder; a different list means it looked somewhere else (wrong --workdir).
  const cliLocal = new Set(migrations.map((m) => m.local).filter(Boolean));
  const unseen = fileVersions.filter((v) => !cliLocal.has(v));

  let ok = true;
  if (notApplied.length > 0) {
    ok = false;
    console.log(`FAIL  migrations missing in the database: ${notApplied.join(", ")}`);
    console.log("      apply them with `npx supabase db push`, then re-run this job");
  }
  // The database ahead of the code is safe because migrations stay additive (deploy-plan.md 3.5): a revert commit
  // or a push to main between `db push` and the PR merge must still deploy. Say so in the log, do not block.
  if (unknownToRepo.length > 0) {
    console.log(
      `WARN  the database has migrations unknown to the repo (database ahead of code): ${unknownToRepo.join(", ")}`,
    );
    console.log("      expected after reverting a migration or before its PR is merged; migrations must stay additive");
  }
  if (unseen.length > 0) {
    ok = false;
    console.log(`FAIL  supabase migration list did not report repo migrations: ${unseen.join(", ")}`);
  }
  if (ok) console.log(`PASS  all ${fileVersions.length} migrations are in the database`);
  return ok;
}

async function checkTable(baseUrl, key, table) {
  let status;
  let code;
  try {
    const response = await fetch(`${baseUrl}/rest/v1/${table}?select=*&limit=0`, { headers: { apikey: key } });
    status = response.status;
    const body = await response.text();
    try {
      code = JSON.parse(body)?.code ?? "";
    } catch {
      code = "<no JSON>";
    }
  } catch (error) {
    console.log(`FAIL  Data API table ${table}: request failed (${error.cause?.code ?? error.message})`);
    return false;
  }
  const ok = status === EXPECTED_STATUS && code === PERMISSION_DENIED;
  console.log(`${ok ? "PASS" : "FAIL"}  Data API sees table ${table}  -> ${status} ${code}`);
  if (!ok) console.log(`      expected ${EXPECTED_STATUS} with code ${PERMISSION_DENIED}`);
  return ok;
}

const workdir = parseArgs(process.argv.slice(2));
// Names only: the values are secrets.
const missingEnv = REQUIRED_ENV.filter((name) => !process.env[name]);
if (missingEnv.length > 0) fail(`missing environment variable(s): ${missingEnv.join(", ")}`);
const dbUrl = process.env.SUPABASE_DB_URL;
const baseUrl = process.env.SUPABASE_URL.replace(/\/$/, "");
const key = process.env.SUPABASE_KEY;

const migrationsDir = path.join(workdir, "supabase", "migrations");
if (!existsSync(migrationsDir)) fail(`no migrations folder at ${migrationsDir}`);
const files = readdirSync(migrationsDir)
  .filter((name) => MIGRATION_FILE.test(name))
  .sort();
if (files.length === 0) fail(`no migration files in ${migrationsDir}`);
const fileVersions = files.map((name) => MIGRATION_FILE.exec(name)[1]);
// Unquoted identifiers fold to lower case in Postgres; quoted ones keep their case.
const identifier = (quote, name) => (quote ? name : name.toLowerCase());
const tables = new Set();
const unqualified = [];
const skipped = [];
for (const name of files) {
  const sql = readFileSync(path.join(migrationsDir, name), "utf8");
  for (const [, schemaQuote, schema, tableQuote, table] of sql.matchAll(CREATE_TABLE)) {
    const tableName = identifier(tableQuote, table);
    if (schema === undefined) unqualified.push({ file: name, table: tableName });
    else if (identifier(schemaQuote, schema) === "public") tables.add(tableName);
    else skipped.push(`${identifier(schemaQuote, schema)}.${tableName}`);
  }
}
// Every migration set of this app creates tables; none found means the pattern or the folder is wrong.
if (tables.size === 0) fail(`no "create table public.<name>" found in ${migrationsDir}`);

console.log(`Migration gate: ${files.length} migrations, ${tables.size} tables from ${migrationsDir}`);

let failed = 0;
// Without a schema the table may land outside the Data API probe, so this fails instead of a silent skip.
// It counts like any failed check, so the version comparison and the probes still run and report.
for (const { file, table } of unqualified) {
  failed++;
  console.log(`FAIL  create table without a schema in ${file}: ${table}`);
  console.log(`      write public.${table}`);
}
// Only public is exposed through the Data API; other schemas have nothing to probe.
for (const table of skipped) console.log(`INFO  skipped table ${table} (not in the public schema)`);
if (!checkVersions(dbUrl, workdir, fileVersions)) failed++;
for (const table of tables) {
  if (!(await checkTable(baseUrl, key, table))) failed++;
}

console.log(failed ? `\n${failed} check(s) failed` : "\nMigration gate passed");
process.exit(failed ? 1 : 0);
