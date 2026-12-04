// PostToolUse (Write|Edit): run the Vitest tests related to the file the agent just edited,
// so a broken rule in src/lib/services/ or a sync store comes back in the same turn.
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { BLOCK, readPayload, repoOf, runTool, sessionDir, sessionId } from "./lib.mjs";

const payload = readPayload();
const input = payload.tool_input ?? {};
const raw = typeof input.file_path === "string" ? input.file_path : "";
if (!raw) process.exit(0);

const cwd = typeof payload.cwd === "string" && payload.cwd ? payload.cwd : process.cwd();
const file = path.resolve(cwd, raw);
if (!/\.(ts|tsx)$/.test(file) || !existsSync(file)) process.exit(0);

// Checkout of the edited file; files of other repositories (~/.claude, other projects) are skipped.
const repo = repoOf(path.dirname(file));
const session = repoOf(cwd);
if (!repo || !session || repo.common !== session.common) process.exit(0);

const rel = path.relative(repo.root, file).split(path.sep).join("/");
if (!rel.startsWith("src/")) process.exit(0);

// Register the checkout so the Stop hook sweeps it even when it is not the session cwd.
const sid = sessionId(payload);
if (sid) {
  mkdirSync(sessionDir(), { recursive: true });
  appendFileSync(path.join(sessionDir(), `${sid}.roots`), `${repo.root}\n`);
}

const result = await runTool(repo.root, "vitest", ["related", rel, "--run"]);
if (!result.ok) {
  process.stderr.write(`Tests related to ${rel} fail:\n${result.text}\n`);
  process.exit(BLOCK);
}
process.exit(0);
