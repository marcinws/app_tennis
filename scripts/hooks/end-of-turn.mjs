// Stop: before the agent finishes, run the end-of-turn gates from test-plan §5 (npm test,
// astro check, ESLint on the whole project) on every checkout this session changed. One retry:
// after one block the agent may finish, and the commit hook and CI catch the rest.
// Also catches files rewritten through a shell command, which never reach the per-edit hook.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BLOCK, git, readPayload, repoOf, runTool, sessionDir, sessionId } from "./lib.mjs";

const payload = readPayload();
// loop_count: Cursor imports .claude/settings.json hooks and reports retries this way.
if (payload.stop_hook_active === true || Number(payload.loop_count) > 0) process.exit(0);

const cwd = typeof payload.cwd === "string" && payload.cwd ? payload.cwd : process.cwd();
const sid = sessionId(payload);
const registry = sid ? path.join(sessionDir(), `${sid}.roots`) : null;

const roots = new Set();
const own = repoOf(cwd);
if (own) roots.add(own.root);
if (registry && existsSync(registry)) {
  for (const line of readFileSync(registry, "utf8").split("\n")) {
    if (line.trim() && existsSync(line.trim())) roots.add(path.resolve(line.trim()));
  }
}
if (roots.size === 0) {
  // Not silent: the user sees why nothing was checked.
  console.log(JSON.stringify({ systemMessage: `end-of-turn hook: no git checkout at ${cwd}, nothing checked.` }));
  process.exit(0);
}

/**
 * Fingerprint of the uncommitted state. A turn that changed nothing since the last green run
 * (a question, a review) skips the ~30 s of gates; a clean tree at HEAD is CI's job.
 */
function fingerprint(root) {
  const diff = git(root, "diff", "HEAD", "--binary") ?? "";
  const untracked = (git(root, "ls-files", "-o", "--exclude-standard") ?? "").split("\n").filter(Boolean);
  if (!diff && untracked.length === 0) return null;
  const hash = createHash("sha256")
    .update(git(root, "rev-parse", "HEAD") ?? "")
    .update(diff);
  for (const file of untracked) {
    hash.update(file);
    try {
      hash.update(readFileSync(path.join(root, file)));
    } catch {
      hash.update("<unreadable>");
    }
  }
  return hash.digest("hex");
}

function greenFile(root) {
  return path.join(sessionDir(), `green-${createHash("sha256").update(root).digest("hex").slice(0, 16)}`);
}

const reports = [];
for (const root of roots) {
  const print = fingerprint(root);
  if (!print) continue;
  const green = greenFile(root);
  if (existsSync(green) && readFileSync(green, "utf8") === print) continue;

  const [tests, types, lint] = await Promise.all([
    runTool(root, "vitest", ["run"]),
    runTool(root, "astro", ["check"]),
    runTool(root, "eslint", ["--quiet", "."]),
  ]);
  const failed = [
    !tests.ok && `npm test fails (${root}):\n${tests.text}`,
    !types.ok && `astro check fails (${root}):\n${types.text}`,
    !lint.ok && `ESLint errors (${root}):\n${lint.text}`,
  ].filter(Boolean);
  if (failed.length > 0) {
    reports.push(...failed);
  } else {
    mkdirSync(sessionDir(), { recursive: true });
    writeFileSync(green, print);
  }
}

if (reports.length > 0) {
  process.stderr.write(`Fix these before you finish:\n\n${reports.join("\n\n")}\n`);
  process.exit(BLOCK);
}
if (registry && existsSync(registry)) writeFileSync(registry, "");
process.exit(0);
