// Proof for the Claude Code hooks in .claude/settings.json (scripts/hooks/*.mjs): each case pipes a
// hook payload into the real script inside a throwaway git repo. Only the dev tools are fakes
// (node_modules/{vitest,astro,eslint} in the temp repo) that fail on a marker in the source;
// git, Node and the scripts are real. Claude sees hook output only on exit 2 with stderr.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const HOOKS = path.resolve(import.meta.dirname, "../../scripts/hooks");
const SETTINGS = path.resolve(import.meta.dirname, "../../.claude/settings.json");

// Each case spawns git and Node; under the end-of-turn hook they share the CPU with astro check and ESLint.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

// A fake tool fails when a file it checks contains its marker, logs every run to FAKE_LOG,
// and exits 3 (a crash, not a finding) on CRASH_<TOOL>.
function fakeTool(name: string, marker: string, failure: string) {
  return `
import { appendFileSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
appendFileSync(process.env.FAKE_LOG, "${name} " + process.argv.slice(2).join(" ") + "\\n");
const args = process.argv.slice(2);
const files = [];
const walk = (dir) => { for (const e of readdirSync(dir)) { const p = path.join(dir, e); statSync(p).isDirectory() ? walk(p) : files.push(p); } };
if (args[0] === "related") files.push(args[1]); else walk("src");
const text = files.map((f) => readFileSync(f, "utf8")).join("\\n");
if (text.includes("CRASH_${name.toUpperCase()}")) process.exit(3);
if (text.includes("${marker}")) { console.log("${failure}"); process.exit(1); }
console.log("${name} ok");
`;
}

let base: string;
let repo: string;
let log: string;

function sh(cwd: string, ...args: string[]) {
  const result = spawnSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function makeRepo(dir: string) {
  mkdirSync(dir, { recursive: true });
  cpSync(HOOKS, path.join(dir, "scripts/hooks"), { recursive: true });
  const tools: [string, string, string, string][] = [
    ["vitest", "node_modules/vitest/vitest.mjs", "BROKEN_RULE", "FAIL src/lib/rule.test.ts > rule holds"],
    ["astro", "node_modules/astro/bin/astro.mjs", "BROKEN_TYPE", "error ts(2322): Type 'string' is not assignable"],
    ["eslint", "node_modules/eslint/bin/eslint.js", "BROKEN_LINT", "error 'unused' is assigned a value but never used"],
  ];
  for (const [name, bin, marker, failure] of tools) {
    mkdirSync(path.dirname(path.join(dir, bin)), { recursive: true });
    writeFileSync(path.join(dir, bin), fakeTool(name, marker, failure));
  }
  mkdirSync(path.join(dir, "src/lib"), { recursive: true });
  writeFileSync(path.join(dir, "src/lib/rule.ts"), "export const rule = 1;\n");
  writeFileSync(path.join(dir, "README.md"), "# temp\n");
  writeFileSync(path.join(dir, ".gitignore"), "node_modules/\n");
  sh(dir, "init", "-q", "-b", "main");
  sh(dir, "add", ".");
  sh(dir, "commit", "-q", "-m", "base");
  return dir;
}

function run(script: string, payload: unknown, opts: { cwd?: string; env?: Record<string, string> } = {}) {
  const input = typeof payload === "string" ? payload : JSON.stringify(payload);
  const result = spawnSync(process.execPath, [path.join(repo, "scripts/hooks", script)], {
    cwd: opts.cwd ?? repo,
    input,
    encoding: "utf8",
    env: { ...process.env, TMP: base, TEMP: base, TMPDIR: base, FAKE_LOG: log, ...opts.env },
  });
  return { code: result.status, stderr: result.stderr, stdout: result.stdout };
}

const edit = (file: string, extra: Record<string, unknown> = {}) => ({
  hook_event_name: "PostToolUse",
  tool_name: "Edit",
  cwd: repo,
  session_id: "s1",
  tool_input: { file_path: file },
  ...extra,
});
const stop = (extra: Record<string, unknown> = {}) => ({
  hook_event_name: "Stop",
  cwd: repo,
  session_id: "s1",
  stop_hook_active: false,
  ...extra,
});
const write = (file: string, text: string) => {
  writeFileSync(path.join(repo, file), text);
};
const toolRuns = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);

beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "agent-hooks-"));
  log = path.join(base, "tools.log");
  repo = makeRepo(path.join(base, "repo"));
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

describe("related-tests.mjs (PostToolUse Write|Edit)", () => {
  it("blocks with the failing test when the edited file breaks a rule", () => {
    write("src/lib/rule.ts", "export const rule = 'BROKEN_RULE';\n");
    const result = run("related-tests.mjs", edit(path.join(repo, "src/lib/rule.ts")));
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("Tests related to src/lib/rule.ts fail");
    expect(result.stderr).toContain("FAIL src/lib/rule.test.ts > rule holds");
  });

  it("passes silently on a clean file", () => {
    const result = run("related-tests.mjs", edit(path.join(repo, "src/lib/rule.ts")));
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(toolRuns()).toEqual(["vitest related src/lib/rule.ts --run"]);
  });

  it("skips files it does not cover, missing files and payloads without a path", () => {
    for (const payload of [
      edit(path.join(repo, "README.md")),
      edit(path.join(repo, "src/lib/gone.ts")),
      {},
      "not json",
      "",
      { tool_name: "Edit", cwd: repo, tool_input: {} },
    ]) {
      expect(run("related-tests.mjs", payload).code).toBe(0);
    }
    expect(toolRuns()).toEqual([]);
  });

  it("resolves a relative path against the payload cwd", () => {
    write("src/lib/rule.ts", "export const rule = 'BROKEN_RULE';\n");
    expect(run("related-tests.mjs", edit("src/lib/rule.ts")).code).toBe(2);
  });

  it("skips a broken file in another repository", () => {
    const other = makeRepo(path.join(base, "other"));
    writeFileSync(path.join(other, "src/lib/rule.ts"), "export const rule = 'BROKEN_RULE';\n");
    expect(run("related-tests.mjs", edit(path.join(other, "src/lib/rule.ts"))).code).toBe(0);
  });

  it("checks the session checkout, not a stale CLAUDE_PROJECT_DIR", () => {
    const other = makeRepo(path.join(base, "other"));
    writeFileSync(path.join(other, "src/lib/rule.ts"), "export const rule = 'BROKEN_RULE';\n");
    const result = run("related-tests.mjs", edit(path.join(repo, "src/lib/rule.ts")), {
      env: { CLAUDE_PROJECT_DIR: other },
    });
    expect(result.code).toBe(0);
  });

  it("fails visibly when Vitest is not installed", () => {
    rmSync(path.join(repo, "node_modules/vitest"), { recursive: true });
    const result = run("related-tests.mjs", edit(path.join(repo, "src/lib/rule.ts")));
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("vitest is not installed");
  });
});

describe("end-of-turn.mjs (Stop)", () => {
  it("blocks and names each failing gate for a file changed without the per-edit hook", () => {
    write("src/lib/rule.ts", "export const rule = 'BROKEN_RULE BROKEN_TYPE BROKEN_LINT';\n");
    const result = run("end-of-turn.mjs", stop());
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("npm test fails");
    expect(result.stderr).toContain("FAIL src/lib/rule.test.ts > rule holds");
    expect(result.stderr).toContain("astro check fails");
    expect(result.stderr).toContain("ESLint errors");
  });

  it("covers new untracked files", () => {
    write("src/lib/new.ts", "export const x = 'BROKEN_LINT';\n");
    const result = run("end-of-turn.mjs", stop());
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("ESLint errors");
    expect(result.stderr).not.toContain("npm test fails");
  });

  it("lets the agent finish on the retry even when the error remains", () => {
    write("src/lib/rule.ts", "export const rule = 'BROKEN_RULE';\n");
    expect(run("end-of-turn.mjs", stop({ stop_hook_active: true })).code).toBe(0);
    expect(run("end-of-turn.mjs", stop({ loop_count: 1 })).code).toBe(0);
    expect(toolRuns()).toEqual([]);
  });

  it("runs no gate when nothing is changed", () => {
    expect(run("end-of-turn.mjs", stop()).code).toBe(0);
    expect(toolRuns()).toEqual([]);
  });

  it("runs the gates once per changed state and skips a turn that changed nothing since", () => {
    write("src/lib/rule.ts", "export const rule = 2;\n");
    expect(run("end-of-turn.mjs", stop()).code).toBe(0);
    expect(toolRuns()).toHaveLength(3);
    expect(run("end-of-turn.mjs", stop()).code).toBe(0);
    expect(toolRuns()).toHaveLength(3);
    write("src/lib/rule.ts", "export const rule = 3;\n");
    expect(run("end-of-turn.mjs", stop()).code).toBe(0);
    expect(toolRuns()).toHaveLength(6);
  });

  it("sweeps a sibling worktree the per-edit hook registered for this session", () => {
    const sibling = path.join(base, "sibling");
    sh(repo, "worktree", "add", "-q", "-b", "side", sibling);
    writeFileSync(path.join(sibling, "src/lib/rule.ts"), "export const rule = 'BROKEN_RULE';\n");
    expect(run("related-tests.mjs", edit(path.join(sibling, "src/lib/rule.ts"))).code).toBe(2);
    const result = run("end-of-turn.mjs", stop());
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(path.resolve(sibling));
  });

  it("reports a tool that crashes twice instead of passing", () => {
    write("src/lib/rule.ts", "export const rule = 'CRASH_ASTRO';\n");
    const result = run("end-of-turn.mjs", stop());
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("astro crashed (exit 3)");
    expect(toolRuns().filter((line) => line.startsWith("astro"))).toHaveLength(2);
  });

  it("fails visibly when a gate tool is not installed", () => {
    rmSync(path.join(repo, "node_modules/eslint"), { recursive: true });
    write("src/lib/rule.ts", "export const rule = 2;\n");
    const result = run("end-of-turn.mjs", stop());
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("eslint is not installed");
  });

  it("prints a message instead of passing silently outside a git checkout", () => {
    const outside = mkdtempSync(path.join(base, "plain-"));
    const result = run("end-of-turn.mjs", stop({ cwd: outside, session_id: "none" }), { cwd: outside });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("nothing checked");
  });
});

describe(".claude/settings.json commands", () => {
  const settings = JSON.parse(readFileSync(SETTINGS, "utf8")) as {
    hooks: Record<string, { hooks: { command: string }[] }[]>;
  };
  const commands = Object.values(settings.hooks).flatMap((groups) =>
    groups.flatMap((group) => group.hooks.map((hook) => hook.command)),
  );

  it("reach the scripts from a worktree even when CLAUDE_PROJECT_DIR does not exist", () => {
    const sibling = path.join(base, "sibling");
    sh(repo, "worktree", "add", "-q", "-b", "side", sibling);
    expect(commands).toHaveLength(2);
    for (const command of commands) {
      const result = spawnSync("bash", ["-c", command], {
        cwd: sibling,
        input: "{}",
        encoding: "utf8",
        env: { ...process.env, CLAUDE_PROJECT_DIR: path.join(base, "missing"), TMP: base, TEMP: base, TMPDIR: base },
      });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    }
  });
});
