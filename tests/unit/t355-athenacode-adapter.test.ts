// covers: file:harness/athenacode/manifest.ts, file:harness/athenacode/hooks/aidlc-athenacode-adapter.ts
// covers: function:resolveAction, file:core/tools/aidlc-json-registry.ts
//
// Athena Code 1.0.15 is wired to its inspected event and field contracts. The
// inert UserPromptSubmit route is present for hosts that dispatch it, but does
// not establish runtime delivery; task_id is never a session identity.

import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveAction } from "../../core/tools/aidlc.ts";
import {
  normalizeAthenaGuardResult,
  normalizeAthenaHookInput,
} from "../../harness/athenacode/hooks/aidlc-athenacode-adapter.ts";
import { harnessByName } from "../harness/harness-matrix.ts";

const ROOT = join(import.meta.dir, "..", "..");
const INIT = join(ROOT, "core", "tools", "aidlc-init.ts");
const ATHENA_DIST = join(ROOT, "dist", "athenacode");
const temporary: string[] = [];

afterAll(() => {
  for (const path of temporary) rmSync(path, { recursive: true, force: true });
});

function temp(prefix: string): string {
  const path = mkdtempSync(join(tmpdir(), prefix));
  temporary.push(path);
  return path;
}



const PROJECT = temp("aidlc-t355-athena-root-");


function projectionSnapshot(root: string): string[] {
  const rows: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(path);
      } else {
        const digest = createHash("sha256").update(readFileSync(path)).digest("hex");
        rows.push(`${path.slice(root.length + 1)} ${digest}`);
      }
    }
  };
  walk(root);
  return rows.sort();
}

describe("Athena Code authored harness contract", () => {
  test("the harness matrix describes Athena without requiring an OpenCode project sample", () => {
    const { capabilities, manifest } = harnessByName("athenacode");

    expect(capabilities.harnessDir).toBe(".athena");
    expect(capabilities.skillsRoot).toBe(".athena/skills");
    expect(capabilities.rootFiles).not.toContain(".gitignore");
    expect(capabilities.rootFiles).toContain(".athenamodes");
    expect(manifest.tierFlavor).toBe("athenacode");
    expect(manifest.orchestratorSkillPath).toBe(".athena/skills/aidlc/SKILL.md");
    expect(manifest.rootIntegrations.map(({ path }) => path)).toContain(".athenamodes");
    expect(manifest.rootIntegrations.filter(({ path }) => path === ".athena/hooks.json")).toHaveLength(1);
    expect(manifest.rootIntegrations.find(({ path }) => path === ".athena/hooks.json")).toMatchObject({
      policy: "json-registry",
      registry: { key: "hooks", matcherKey: "matcher", handlersKey: "hooks", identityKey: "command" },
    });
    expect(manifest.harnessFiles).toContainEqual({
      src: "hooks.json",
      dst: ".athena/hooks.json",
      projectRoot: true,
    });
    expect(manifest.harnessFiles.some(({ dst }) => dst === "settings/custom_modes.yaml")).toBe(false);
  });

  test("Athena is declared to have no always-included native memory surface", () => {
    const { capabilities, manifest } = harnessByName("athenacode");

    expect(capabilities.memoryInclude).toBe("athena-no-native-include");
    expect(manifest.harnessFiles.some(({ dst }) => /steering|rules\/aidlc/.test(dst))).toBe(false);
  });

  test("the authored mode roster contains the conductor and each real core persona exactly once", () => {
    const modes = JSON.parse(readFileSync(join(ROOT, "harness", "athenacode", "athenamodes"), "utf8")) as {
      customModes: Array<{ slug: string }>;
    };
    const coreAgentSlugs = [
      "aidlc-architect", "aidlc-architecture-reviewer", "aidlc-aws-platform", "aidlc-compliance",
      "aidlc-composer", "aidlc-delivery", "aidlc-design", "aidlc-developer", "aidlc-devsecops",
      "aidlc-operations", "aidlc-pipeline-deploy", "aidlc-product", "aidlc-product-lead", "aidlc-quality",
    ];
    const slugs = modes.customModes.map(({ slug }) => slug);

    expect(slugs).toHaveLength(coreAgentSlugs.length + 1);
    expect(slugs).toContain("aidlc");
    expect([...slugs].sort()).toEqual(["aidlc", ...coreAgentSlugs].sort());
  });

  test("the persistent root hook registry wires subagent and compact candidate hooks", () => {
    const manifest = harnessByName("athenacode").manifest;
    const rootIntegration = manifest.rootIntegrations.filter(({ path }) => path === ".athena/hooks.json");
    const registry = JSON.parse(readFileSync(join(ROOT, "harness", "athenacode", "hooks.json"), "utf8")) as {
      hooks: Record<string, Array<{ matcher: string; hooks: Array<{ command: string }> }>>;
    };

    expect(rootIntegration).toHaveLength(1);
    expect(rootIntegration[0]).toMatchObject({
      policy: "json-registry",
      registry: { key: "hooks", matcherKey: "matcher", handlersKey: "hooks", identityKey: "command" },
    });
    expect(manifest.harnessFiles).toContainEqual({ src: "hooks.json", dst: ".athena/hooks.json", projectRoot: true });
    expect(Object.keys(registry.hooks).sort()).toEqual([
      "PostToolUse", "PreCompact", "PreToolUse", "SessionStart", "Stop", "SubagentStart", "SubagentStop", "UserPromptSubmit",
    ]);
    expect(registry.hooks.UserPromptSubmit[0]?.matcher).toBe(".*");
    expect(registry.hooks.UserPromptSubmit[0]?.hooks[0]?.command).toContain("record-human-turn");
    for (const [event, target] of [
      ["SubagentStart", "subagent-start"],
      ["SubagentStop", "log-subagent"],
      ["PreCompact", "validate-state"],
    ]) {
      const groups = registry.hooks[event] ?? [];
      expect(groups).toHaveLength(1);
      expect(groups[0]?.matcher).toBe(".*");
      expect(groups[0]?.hooks).toHaveLength(1);
      expect(groups[0]?.hooks[0]?.command).toContain(target);
    }
    expect(registry.hooks.PreToolUse[0]?.matcher).toBe("^(read_file|write_to_file|execute_command)$");
    expect(registry.hooks.PreToolUse[0]?.hooks[0]?.command).toContain("guard-tool-call");
    expect(registry.hooks.PostToolUse[0]?.matcher).toBe("^write_to_file$");
    expect(registry.hooks.PostToolUse[0]?.hooks[0]?.command).toContain("write-audit-log");
  });

  test("Athena mode file and slash command source are packaged as authored surfaces", () => {
    const { manifest } = harnessByName("athenacode");

    expect(manifest.harnessFiles).toContainEqual({
      src: "athenamodes",
      dst: ".athenamodes",
      projectRoot: true,
    });
    expect(manifest.harnessFiles).toContainEqual({
      src: "commands/aidlc.md",
      dst: "commands/aidlc.md",
    });
    expect(manifest.harnessFiles.some(({ dst }) => dst === "settings/custom_modes.yaml")).toBe(false);
    expect(manifest.emit).toBeNull();
  });

  test("Athena question guidance uses its numbered-prose renderer, not a host question tool", () => {
    const skillDir = join(ROOT, "harness", "athenacode", "skills", "aidlc");
    const skill = readFileSync(join(skillDir, "SKILL.md"), "utf8");
    const composer = readFileSync(join(skillDir, "composer.md"), "utf8");
    const renderer = readFileSync(join(skillDir, "question-rendering.md"), "utf8");

    expect(skill).not.toContain("AskUserQuestion");
    expect(skill).toContain("numbered-prose convention in `question-rendering.md`");
    expect(composer).not.toContain("AskUserQuestion");
    expect(composer).not.toContain("same question tool");
    expect(composer).toContain("numbered-prose rendering in `question-rendering.md`");
    expect(renderer).toContain("numbered prose options in chat");
  });

  test("the engine dispatcher resolves Athena adapter routes for session, human-turn, subagent, and compact hooks", () => {
    const action = resolveAction(["engine", "adapter", "athenacode", "session-start"]);
    const humanTurn = resolveAction(["engine", "adapter", "athenacode", "record-human-turn"]);
    const subagentStart = resolveAction(["engine", "adapter", "athenacode", "subagent-start"]);
    const subagentStop = resolveAction(["engine", "adapter", "athenacode", "log-subagent"]);
    const compact = resolveAction(["engine", "adapter", "athenacode", "validate-state"]);

    expect(action).toMatchObject({
      type: "adapter",
      harness: "athenacode",
      target: "session-start",
      extraArgs: [],
    });
    expect(humanTurn).toMatchObject({
      type: "adapter",
      harness: "athenacode",
      target: "record-human-turn",
      extraArgs: [],
    });
    expect(subagentStart).toMatchObject({ type: "adapter", harness: "athenacode", target: "subagent-start" });
    expect(subagentStop).toMatchObject({ type: "adapter", harness: "athenacode", target: "log-subagent" });
    expect(compact).toMatchObject({ type: "adapter", harness: "athenacode", target: "validate-state" });
    if (action.type === "adapter") {
      expect(action.path.endsWith("aidlc-athenacode-adapter.ts")).toBe(true);
    }
  });

  test("Athena onboarding has a native Runtime projection marker", () => {
    const fills = readFileSync(join(ROOT, "harness", "athenacode", "onboarding.fills.ts"), "utf8");
    const nativeOnboarding = readFileSync(join(ROOT, "dist-release", "athenacode", ".athena", "onboarding.md"), "utf8");

    expect(fills).toContain("- **bun**: required for the authored hook adapter");
    expect(nativeOnboarding).toContain("- **Runtime**: Framework commands run through `aidlc`");
    expect(nativeOnboarding).not.toMatch(/^- \*\*Bun\*\*:/m);
  });

  test("the source manifest and native entry surfaces exist without claiming UI verification", () => {
    const manifestPath = join(ROOT, "harness", "athenacode", "manifest.ts");
    const adapterPath = join(ROOT, "harness", "athenacode", "hooks", "aidlc-athenacode-adapter.ts");
    const skillPath = join(ROOT, "harness", "athenacode", "skills", "aidlc", "SKILL.md");
    const fillsPath = join(ROOT, "harness", "athenacode", "onboarding.fills.ts");

    expect(existsSync(manifestPath)).toBe(true);
    expect(existsSync(adapterPath)).toBe(true);
    expect(existsSync(skillPath)).toBe(true);
    expect(existsSync(fillsPath)).toBe(true);

    const onboardingFills = readFileSync(fillsPath, "utf8");
    expect(onboardingFills).toContain("- **bun**: required for the authored hook adapter");
    expect(onboardingFills).not.toContain("- **Bun**:");

    const manifest = readFileSync(manifestPath, "utf8");
    expect(manifest).toContain('name: "athenacode"');
    expect(manifest).toContain('harnessDir: ".athena"');
    expect(existsSync(join(ROOT, "harness", "athenacode", "hooks.json"))).toBe(true);
  });
});

describe("Athena hook payload normalization", () => {
  test("normalizes only SessionStart without inventing session or human-turn fields", () => {
    const result = normalizeAthenaHookInput(JSON.stringify({
      task_id: "task-001",
      cwd: PROJECT,
      hook_event_name: "SessionStart",
      source: "resume",
      model: "model-id",
    }), PROJECT);

    expect(result).toEqual({
      kind: "dispatch",
      target: "session-start",
      input: {
        hook_event_name: "SessionStart",
        cwd: PROJECT,
        source: "resume",
      },
    });
    if (result.kind === "dispatch") {
      expect(result.input).not.toHaveProperty("session_id");
      expect(result.input).not.toHaveProperty("prompt");
    }
  });

  test("normalizes Stop with only the confirmed control fields", () => {
    const result = normalizeAthenaHookInput(JSON.stringify({
      task_id: "task-004",
      cwd: `${PROJECT}/nested/..`,
      hook_event_name: "Stop",
      stop_hook_active: true,
      last_assistant_message: "Response text is forwarded but not logged by the adapter.",
      session_id: "unconfirmed-session-field",
    }), PROJECT);

    expect(result).toEqual({
      kind: "dispatch",
      target: "continue-workflow",
      input: {
        hook_event_name: "Stop",
        cwd: PROJECT,
        stop_hook_active: true,
        last_assistant_message: "Response text is forwarded but not logged by the adapter.",
      },
    });
    if (result.kind === "dispatch") expect(result.input).not.toHaveProperty("session_id");
  });

  test("routes UserPromptSubmit to the human-turn hook without upgrading task_id to a session", () => {
    const result = normalizeAthenaHookInput(JSON.stringify({
      task_id: "task-002",
      cwd: PROJECT,
      hook_event_name: "UserPromptSubmit",
      prompt: "approve",
    }), PROJECT);

    expect(result).toEqual({
      kind: "dispatch",
      target: "record-human-turn",
      input: { hook_event_name: "UserPromptSubmit", cwd: PROJECT, prompt: "approve" },
    });
    if (result.kind === "dispatch") expect(result.input).not.toHaveProperty("session_id");
  });

  test("routes a prompt event without prompt text but does not synthesize fields", () => {
    expect(normalizeAthenaHookInput(JSON.stringify({
      task_id: "task-002b",
      cwd: PROJECT,
      hook_event_name: "UserPromptSubmit",
    }), PROJECT)).toEqual({
      kind: "dispatch",
      target: "record-human-turn",
      input: { hook_event_name: "UserPromptSubmit", cwd: PROJECT },
    });
  });

  test("rejects malformed UserPromptSubmit prompt values", () => {
    expect(normalizeAthenaHookInput(JSON.stringify({
      task_id: "task-002c",
      cwd: PROJECT,
      hook_event_name: "UserPromptSubmit",
      prompt: { text: "not a string" },
    }), PROJECT)).toEqual({ kind: "reject", reason: "UserPromptSubmit prompt must be text" });
  });

  test("rejects missing or invalid common fields and malformed JSON values", () => {
    const valid = { task_id: "task-005", cwd: PROJECT, hook_event_name: "SessionStart", source: "startup" };
    expect(normalizeAthenaHookInput("{", PROJECT).kind).toBe("reject");
    expect(normalizeAthenaHookInput("null", PROJECT).kind).toBe("reject");
    expect(normalizeAthenaHookInput("[]", PROJECT).kind).toBe("reject");
    expect(normalizeAthenaHookInput(JSON.stringify({ ...valid, task_id: undefined }), PROJECT).kind).toBe("reject");
    expect(normalizeAthenaHookInput(JSON.stringify({ ...valid, cwd: undefined }), PROJECT).kind).toBe("reject");
    expect(normalizeAthenaHookInput(JSON.stringify({ ...valid, hook_event_name: undefined }), PROJECT).kind).toBe("reject");
    expect(normalizeAthenaHookInput(JSON.stringify({ ...valid, task_id: "../outside" }), PROJECT).kind).toBe("reject");
    expect(normalizeAthenaHookInput(JSON.stringify({ ...valid, task_id: "" }), PROJECT).kind).toBe("reject");
  });

  test("rejects relative paths, traversal, and sibling-prefix escapes from the project", () => {
    const valid = { task_id: "task-006", hook_event_name: "SessionStart", source: "startup" };
    for (const cwd of ["relative/project", `${PROJECT}-sibling`, `${PROJECT}/../../outside`]) {
      expect(normalizeAthenaHookInput(JSON.stringify({ ...valid, cwd }), PROJECT).kind).toBe("reject");
    }
  });

  test("rejects a cwd symlink that resolves outside the project root", () => {
    const outside = temp("aidlc-t355-athena-outside-");
    const link = join(PROJECT, "linked-outside");
    symlinkSync(outside, link, "dir");

    const result = normalizeAthenaHookInput(JSON.stringify({
      task_id: "task-symlink",
      cwd: link,
      hook_event_name: "SessionStart",
      source: "startup",
    }), PROJECT);

    expect(result).toEqual({ kind: "reject", reason: "cwd resolves outside the project" });
  });

  test("rejects unsupported SessionStart sources and malformed Stop control fields", () => {
    const base = { task_id: "task-007", cwd: PROJECT };
    expect(normalizeAthenaHookInput(JSON.stringify({ ...base, hook_event_name: "SessionStart" }), PROJECT).kind).toBe("reject");
    expect(normalizeAthenaHookInput(JSON.stringify({ ...base, hook_event_name: "SessionStart", source: "clear" }), PROJECT).kind).toBe("reject");
    expect(normalizeAthenaHookInput(JSON.stringify({ ...base, hook_event_name: "Stop" }), PROJECT).kind).toBe("reject");
    expect(normalizeAthenaHookInput(JSON.stringify({ ...base, hook_event_name: "Stop", stop_hook_active: "true" }), PROJECT).kind).toBe("reject");
    expect(normalizeAthenaHookInput(JSON.stringify({
      ...base,
      hook_event_name: "Stop",
      stop_hook_active: false,
      last_assistant_message: { text: "not a string" },
    }), PROJECT).kind).toBe("reject");
  });

  test("normalizes measured tool aliases and preserves the complete original input immutably", () => {
    const athenaInput = { path: "aidlc/example.md", content: "example" };
    const result = normalizeAthenaHookInput(JSON.stringify({
      task_id: "task-009",
      cwd: PROJECT,
      hook_event_name: "PreToolUse",
      tool_name: "write_to_file",
      tool_input: athenaInput,
      session_id: "unconfirmed-session-value",
    }), PROJECT);

    expect(result).toEqual({
      kind: "dispatch",
      target: "guard-tool-call",
      input: {
        hook_event_name: "PreToolUse",
        cwd: PROJECT,
        tool_name: "Write",
        tool_input: { path: "aidlc/example.md", content: "example", file_path: "aidlc/example.md" },
      },
    });
    expect(athenaInput).toEqual({ path: "aidlc/example.md", content: "example" });
    if (result.kind === "dispatch") expect(result.input).not.toHaveProperty("session_id");
  });

  test("maps PostToolUse Write data to audit, forwards the response, and ignores unrelated tools", () => {
    const payload = {
      task_id: "task-010",
      cwd: PROJECT,
      hook_event_name: "PostToolUse",
      tool_name: "write_to_file",
      tool_input: { path: "aidlc/example.md", content: "example" },
      tool_response: "written",
      session_id: "unconfirmed-session-value",
    };
    const after = normalizeAthenaHookInput(JSON.stringify(payload), PROJECT);
    const unknown = normalizeAthenaHookInput(JSON.stringify({ ...payload, tool_name: "unmeasured_tool" }), PROJECT);

    expect(after).toEqual({
      kind: "dispatch",
      target: "write-audit-log",
      input: {
        hook_event_name: "PostToolUse",
        cwd: PROJECT,
        tool_name: "Write",
        tool_input: { path: "aidlc/example.md", content: "example", file_path: "aidlc/example.md" },
        tool_response: "written",
      },
    });
    expect(unknown).toEqual({ kind: "ignore" });
  });

  test("normalizes confirmed Athena Read and Bash tool names", () => {
    const read = normalizeAthenaHookInput(JSON.stringify({
      task_id: "task-011", cwd: PROJECT, hook_event_name: "PreToolUse",
      tool_name: "read_file", tool_input: { path: "README.md" },
    }), PROJECT);
    const command = normalizeAthenaHookInput(JSON.stringify({
      task_id: "task-012", cwd: PROJECT, hook_event_name: "PreToolUse",
      tool_name: "execute_command", tool_input: { command: "echo safe" },
    }), PROJECT);

    expect(read).toMatchObject({ kind: "dispatch", target: "guard-tool-call", input: { tool_name: "Read", tool_input: { file_path: "README.md" } } });
    expect(command).toMatchObject({ kind: "dispatch", target: "guard-tool-call", input: { tool_name: "Bash", tool_input: { command: "echo safe" } } });
  });

  test("preserves exit-2 refusals even when stdout contains a structured JSON deny", () => {
    const structured = normalizeAthenaGuardResult(2, '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Plan approval required"}}\n', "");
    const stderr = normalizeAthenaGuardResult(2, "", "Plan approval required\n");
    const allowed = normalizeAthenaGuardResult(0, "", "");

    expect(structured).toEqual({ status: 2, stdout: '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Plan approval required"}}\n', stderr: "" });
    expect(stderr).toEqual({ status: 2, stdout: "", stderr: "Plan approval required\n" });
    expect(allowed).toEqual({ status: 0, stdout: "", stderr: "" });
  });

  test("maps subagent and compact candidates to core hooks without promoting task_id", () => {
    const start = normalizeAthenaHookInput(JSON.stringify({
      task_id: "task-subagent",
      cwd: PROJECT,
      hook_event_name: "SubagentStart",
      agent_type: "aidlc-developer-agent",
      agent_id: "agent-123",
    }), PROJECT);
    const stop = normalizeAthenaHookInput(JSON.stringify({
      task_id: "task-subagent-stop",
      cwd: PROJECT,
      hook_event_name: "SubagentStop",
      agent_type: "aidlc-developer-agent",
      agent_id: "agent-123",
      last_assistant_message: "ignored without an audited session contract",
    }), PROJECT);
    const compact = normalizeAthenaHookInput(JSON.stringify({
      task_id: "task-compact",
      cwd: PROJECT,
      hook_event_name: "PreCompact",
    }), PROJECT);

    expect(start).toEqual({
      kind: "dispatch", target: "subagent-start",
      input: { hook_event_name: "SubagentStart", cwd: PROJECT, agent_type: "aidlc-developer-agent", agent_id: "agent-123" },
    });
    expect(stop).toEqual({
      kind: "dispatch", target: "log-subagent",
      input: { hook_event_name: "SubagentStop", cwd: PROJECT, agent_type: "aidlc-developer-agent", agent_id: "agent-123" },
    });
    expect(compact).toEqual({
      kind: "dispatch", target: "validate-state",
      input: { hook_event_name: "PreCompact", cwd: PROJECT },
    });
    for (const result of [start, stop, compact]) {
      if (result.kind === "dispatch") expect(result.input).not.toHaveProperty("session_id");
    }
  });

  test("drops malformed subagent identifiers and ignores unhandled events", () => {
    const start = normalizeAthenaHookInput(JSON.stringify({
      task_id: "task-subagent-malformed", cwd: PROJECT, hook_event_name: "SubagentStart",
      agent_type: "bad agent type", agent_id: "../outside",
    }), PROJECT);
    expect(start).toEqual({
      kind: "dispatch", target: "subagent-start",
      input: { hook_event_name: "SubagentStart", cwd: PROJECT },
    });
    const base = { task_id: "task-013", hook_event_name: "PreToolUse", tool_name: "read_file", tool_input: { path: "README.md" } };
    expect(normalizeAthenaHookInput(JSON.stringify({ ...base, cwd: `${PROJECT}-sibling` }), PROJECT)).toEqual({
      kind: "reject", reason: "cwd is outside the project",
    });
    expect(normalizeAthenaHookInput(JSON.stringify({ ...base, cwd: PROJECT, tool_input: [] }), PROJECT).kind).toBe("reject");
    expect(normalizeAthenaHookInput(JSON.stringify({ ...base, cwd: PROJECT, hook_event_name: "PostToolUseFailure" }), PROJECT)).toEqual({ kind: "ignore" });
  });

  test("rejects oversized payloads and ignores unmapped core tool names", () => {
    expect(normalizeAthenaHookInput(" ".repeat(128 * 1024 + 1), PROJECT).kind).toBe("reject");
    expect(normalizeAthenaHookInput(JSON.stringify({
      task_id: "task-008", cwd: PROJECT, hook_event_name: "PreToolUse",
      tool_name: "execute_bash", tool_input: { command: "echo do not guess mappings" },
    }), PROJECT)).toEqual({ kind: "ignore" });
  });
});

describe("Athena first project config projection", () => {
  test("creates a missing .athena tree and keeps it stable on a repeated config", () => {
    expect(existsSync(ATHENA_DIST), "build dist/athenacode before this integration test").toBe(true);
    const project = temp("aidlc-t355-athena-project-");
    const machine = temp("aidlc-t355-athena-machine-");
    mkdirSync(join(project, ".git"));
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const key of Object.keys(env)) {
      if (/^(?:AIDLC|CLAUDE|KIRO|CODEX|CURSOR|OPENCODE|COPILOT)_/i.test(key)) delete env[key];
    }
    Object.assign(env, {
      HOME: join(machine, "home"),
      USERPROFILE: join(machine, "home"),
      XDG_CONFIG_HOME: join(machine, "home", ".config"),
      AIDLC_INSTALL_ROOT: join(machine, "share", "aidlc"),
      AIDLC_BIN_DIR: join(machine, "bin"),
      AIDLC_RUNTIME_ROOT: join(ROOT, "dist-release"),
    });
    const args = [
      INIT,
      "config",
      "--project-dir",
      project,
      "--from",
      ATHENA_DIST,
      "--harness",
      "athenacode",
      "--mcp",
      "none",
      "--yes",
    ];
    const configure = () => spawnSync(process.execPath, args, {
      cwd: project,
      env,
      encoding: "utf8",
      timeout: 60_000,
    });

    const registryPath = join(project, ".athena", "hooks.json");
    mkdirSync(join(project, ".athena"), { recursive: true });
    writeFileSync(registryPath, JSON.stringify({
      hooks: {
        TeamEvent: [{ matcher: ".*", hooks: [{ type: "command", command: "team-hook" }] }],
      },
    }, null, 2));
    const first = configure();
    expect(first.error, `${first.stdout ?? ""}${first.stderr ?? ""}`).toBeUndefined();
    expect(first.status, `${first.stdout ?? ""}${first.stderr ?? ""}`).toBe(0);
    const harnessRoot = join(project, ".athena");
    expect(existsSync(join(harnessRoot, "tools", "data", "harness.json"))).toBe(true);
    expect(existsSync(join(harnessRoot, "hooks", "aidlc-athenacode-adapter.ts"))).toBe(true);
    expect(existsSync(join(project, ".athena", "hooks.json"))).toBe(true);
    const rootRegistry = JSON.parse(readFileSync(registryPath, "utf8")) as {
      hooks: Record<string, Array<{ matcher?: string; hooks: Array<Record<string, unknown>> }>>;
    };
    expect(rootRegistry.hooks.TeamEvent?.[0]?.hooks ?? []).toContainEqual({ type: "command", command: "team-hook" });
    expect(rootRegistry.hooks).toHaveProperty("SessionStart");
    expect(rootRegistry.hooks).toHaveProperty("PreToolUse");
    expect(rootRegistry.hooks).toHaveProperty("PostToolUse");
    expect(rootRegistry.hooks).toHaveProperty("Stop");
    expect(rootRegistry.hooks).toHaveProperty("UserPromptSubmit");
    expect(rootRegistry.hooks.UserPromptSubmit?.some((group) =>
      group.matcher === ".*" && group.hooks.some((hook) => String(hook.command).includes("record-human-turn")),
    )).toBe(true);
    for (const [event, target] of [
      ["SubagentStart", "subagent-start"],
      ["SubagentStop", "log-subagent"],
      ["PreCompact", "validate-state"],
    ]) {
      const handlers = (rootRegistry.hooks[event] ?? []).flatMap((group) => group.hooks)
        .filter((hook) => String(hook.command).includes(target));
      expect(handlers).toHaveLength(1);
      expect(rootRegistry.hooks[event]?.some((group) => group.matcher === ".*")).toBe(true);
    }
    const baseline = JSON.parse(readFileSync(join(harnessRoot, "tools", "data", "aidlc-manifest.json"), "utf8")) as {
      files: Record<string, string>;
      rootContributions: Record<string, unknown>;
    };
    expect(baseline.files[".athena/hooks.json"]).toBeUndefined();
    expect(baseline.rootContributions[".athena/hooks.json"]).toBeDefined();
    expect(existsSync(join(harnessRoot, "skills", "aidlc", "SKILL.md"))).toBe(true);
    expect(existsSync(join(project, ".athenamodes"))).toBe(true);
    const beforeRefresh = projectionSnapshot(harnessRoot);
    const registryBeforeRefresh = readFileSync(registryPath, "utf8");

    const refreshed = configure();
    expect(refreshed.error, `${refreshed.stdout ?? ""}${refreshed.stderr ?? ""}`).toBeUndefined();
    expect(refreshed.status, `${refreshed.stdout ?? ""}${refreshed.stderr ?? ""}`).toBe(0);
    expect(projectionSnapshot(harnessRoot)).toEqual(beforeRefresh);
    expect(readFileSync(registryPath, "utf8")).toBe(registryBeforeRefresh);
  });
});
