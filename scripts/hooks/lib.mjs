// Shared helpers for the Claude Code hooks in .claude/settings.json.
// Claude sees a hook's output only on exit 2 with the text on stderr; exit 1 reaches nobody.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const BLOCK = 2;
const MAX_OUTPUT = 6000;

/** The payload is untrusted input: empty stdin, invalid JSON or missing fields mean "nothing to check". */
export function readPayload() {
  let raw;
  try {
    raw = readFileSync(0, "utf8");
  } catch {
    return {};
  }
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

export function git(cwd, ...args) {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

/** Checkout root, compared through the common git dir so every worktree of this repo counts. */
export function repoOf(dir) {
  const root = git(dir, "rev-parse", "--show-toplevel");
  if (!root) return null;
  const common = git(dir, "rev-parse", "--path-format=absolute", "--git-common-dir");
  return { root: path.resolve(root), common: common && path.resolve(common) };
}

export function sessionDir() {
  return path.join(os.tmpdir(), "claude-hooks");
}

export function sessionId(payload) {
  return typeof payload.session_id === "string" ? payload.session_id.replace(/[^A-Za-z0-9_-]/g, "") : "";
}

const TOOLS = {
  vitest: "node_modules/vitest/vitest.mjs",
  eslint: "node_modules/eslint/bin/eslint.js",
  astro: "node_modules/astro/bin/astro.mjs",
};

/**
 * Runs a dev tool from the checkout with this Node, without a shell (Windows paths, no npx.cmd).
 * Node 26 on Windows sometimes crashes ESLint with a segfault: any exit other than 0/1 is retried
 * once, and a second crash is reported as a crash, never as a pass.
 */
export async function runTool(root, tool, args) {
  const bin = path.join(root, TOOLS[tool]);
  if (!existsSync(bin)) {
    return { ok: false, text: `${tool} is not installed at ${bin}: run npm install.` };
  }
  let result;
  for (let attempt = 0; attempt < 2; attempt++) {
    result = await spawnNode(root, bin, args);
    if (result.status === 0 || result.status === 1) break;
  }
  if (result.status === 0) return { ok: true, text: result.output };
  const header = result.status === 1 ? "" : `${tool} crashed (exit ${result.status ?? result.signal}).\n`;
  return { ok: false, text: header + tail(result.output) };
}

function spawnNode(root, bin, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, ...args], {
      cwd: root,
      env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", (error) => resolve({ status: null, signal: error.message, output: output.trim() }));
    child.on("close", (status, signal) => resolve({ status, signal, output: output.trim() }));
  });
}

function tail(text) {
  return text.length <= MAX_OUTPUT ? text : `…(truncated)\n${text.slice(-MAX_OUTPUT)}`;
}
