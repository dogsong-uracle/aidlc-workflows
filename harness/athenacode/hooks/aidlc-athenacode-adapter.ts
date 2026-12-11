#!/usr/bin/env bun
// Athena Code adapter maps inspected 1.0.15 fields to core contracts; unobserved event delivery stays unverified.

import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_INPUT_BYTES = 128 * 1024;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const HOOKS_DIR = dirname(fileURLToPath(import.meta.url));
const CORE_TARGETS = Object.freeze({
  SessionStart: "session-start",
  UserPromptSubmit: "record-human-turn",
  SubagentStart: "subagent-start",
  SubagentStop: "log-subagent",
  PreCompact: "validate-state",
  Stop: "continue-workflow",
  PreToolUse: "guard-tool-call",
} as const);
const ATHENA_TO_CORE_TOOLS: Readonly<Record<string, string>> = Object.freeze({
  read_file: "Read",
  write_to_file: "Write",
  execute_command: "Bash",
});

type CoreTarget = (typeof CORE_TARGETS)[keyof typeof CORE_TARGETS] | "write-audit-log" | "run-sensors" | "deliver-stage-rules" | "log-subagent";
const SAFE_AGENT_TYPE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const SAFE_AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

type AthenaPayload = {
  task_id: string;
  cwd: string;
  hook_event_name: string;
  source?: string;
  prompt?: unknown;
  agent_type?: unknown;
  agent_id?: unknown;
  stop_hook_active?: boolean;
  last_assistant_message?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: unknown;
};

export type AthenaNormalization =
  | { kind: "ignore" }
  | { kind: "reject"; reason: string }
  | { kind: "dispatch"; target: CoreTarget; input: Record<string, unknown> };

export type AthenaGuardResult = { status: number; stdout: string; stderr: string };

export function normalizeAthenaGuardResult(status: number | null, stdout: string, stderr: string): AthenaGuardResult {
  return { status: status ?? 1, stdout, stderr };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function withinProject(projectDir: string, candidate: string): boolean {
  const path = relative(projectDir, candidate);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

function normalizedToolInput(toolName: string, input: Record<string, unknown>): Record<string, unknown> {
  if (toolName === "Read") {
    const filePath = input.file_path ?? input.path;
    return typeof filePath === "string" ? { ...input, file_path: filePath } : input;
  }
  if (toolName === "Write") {
    const filePath = input.file_path ?? input.path;
    return typeof filePath === "string" ? { ...input, file_path: filePath } : input;
  }
  return input;
}

export function normalizeAthenaHookInput(raw: string, projectDir: string): AthenaNormalization {
  if (Buffer.byteLength(raw, "utf8") > MAX_INPUT_BYTES) {
    return { kind: "reject", reason: "hook input exceeds the supported size" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: "reject", reason: "hook input is not valid JSON" };
  }
  if (!isRecord(parsed)) return { kind: "reject", reason: "hook input must be a JSON object" };
  const payload = parsed as Partial<AthenaPayload>;
  if (typeof payload.task_id !== "string" || !TASK_ID.test(payload.task_id)) {
    return { kind: "reject", reason: "task_id is missing or invalid" };
  }
  if (typeof payload.cwd !== "string" || !isAbsolute(payload.cwd)) {
    return { kind: "reject", reason: "cwd must be an absolute project path" };
  }
  const root = resolve(projectDir);
  const cwd = resolve(payload.cwd);
  const containmentRoot = isAbsolute(projectDir) ? resolve(projectDir) : resolve(process.cwd(), projectDir);
  if (!withinProject(containmentRoot, cwd)) {
    return { kind: "reject", reason: "cwd is outside the project" };
  }
  let realRoot: string;
  let realCwd: string;
  try {
    realRoot = realpathSync(root);
    realCwd = realpathSync(cwd);
  } catch {
    return { kind: "reject", reason: "cwd or project directory is not available" };
  }
  if (!withinProject(realRoot, realCwd)) return { kind: "reject", reason: "cwd resolves outside the project" };
  if (typeof payload.hook_event_name !== "string") {
    return { kind: "reject", reason: "hook_event_name is missing" };
  }
  if (payload.hook_event_name === "UserPromptSubmit") {
    if (payload.prompt !== undefined && typeof payload.prompt !== "string") {
      return { kind: "reject", reason: "UserPromptSubmit prompt must be text" };
    }
    return {
      kind: "dispatch",
      target: "record-human-turn",
      input: {
        hook_event_name: "UserPromptSubmit",
        cwd,
        ...(typeof payload.prompt === "string" ? { prompt: payload.prompt } : {}),
      },
    };
  }

  if (payload.hook_event_name === "SessionStart") {
    if (payload.source !== "startup" && payload.source !== "resume") {
      return { kind: "reject", reason: "SessionStart source is missing or unsupported" };
    }
    return {
      kind: "dispatch",
      target: "session-start",
      input: { hook_event_name: "SessionStart", cwd, source: payload.source },
    };
  }

  if (payload.hook_event_name === "Stop") {
    if (typeof payload.stop_hook_active !== "boolean") {
      return { kind: "reject", reason: "Stop stop_hook_active must be boolean" };
    }
    if (payload.last_assistant_message !== undefined && typeof payload.last_assistant_message !== "string") {
      return { kind: "reject", reason: "Stop last_assistant_message must be text" };
    }
    return {
      kind: "dispatch",
      target: "continue-workflow",
      input: {
        hook_event_name: "Stop",
        cwd,
        stop_hook_active: payload.stop_hook_active,
        ...(typeof payload.last_assistant_message === "string"
          ? { last_assistant_message: payload.last_assistant_message }
          : {}),
      },
    };
  }

  if (payload.hook_event_name === "SubagentStart" || payload.hook_event_name === "SubagentStop") {
    const agentType = typeof payload.agent_type === "string" && SAFE_AGENT_TYPE.test(payload.agent_type)
      ? payload.agent_type
      : undefined;
    const agentId = typeof payload.agent_id === "string" && SAFE_AGENT_ID.test(payload.agent_id)
      ? payload.agent_id
      : undefined;
    return {
      kind: "dispatch",
      target: payload.hook_event_name === "SubagentStart" ? "subagent-start" : "log-subagent",
      input: {
        hook_event_name: payload.hook_event_name,
        cwd,
        ...(agentType ? { agent_type: agentType } : {}),
        ...(agentId ? { agent_id: agentId } : {}),
      },
    };
  }

  if (payload.hook_event_name === "PreCompact") {
    return {
      kind: "dispatch",
      target: "validate-state",
      input: { hook_event_name: "PreCompact", cwd },
    };
  }

  if (payload.hook_event_name !== "PreToolUse" && payload.hook_event_name !== "PostToolUse") {
    return { kind: "ignore" };
  }
  const athenaTool = payload.tool_name;
  if (typeof athenaTool !== "string") return { kind: "reject", reason: "tool_name is missing" };
  const coreTool = ATHENA_TO_CORE_TOOLS[athenaTool];
  if (!coreTool) return { kind: "ignore" };
  if (!isRecord(payload.tool_input)) return { kind: "reject", reason: "tool_input is missing or invalid" };
  const hookEvent = payload.hook_event_name;
  const coreInput = {
    hook_event_name: hookEvent,
    cwd,
    tool_name: coreTool,
    tool_input: normalizedToolInput(coreTool, payload.tool_input),
    ...(hookEvent === "PostToolUse" && payload.tool_response !== undefined
      ? { tool_response: payload.tool_response }
      : {}),
  };
  if (hookEvent === "PreToolUse") {
    return { kind: "dispatch", target: "guard-tool-call", input: coreInput };
  }
  if (coreTool !== "Write") return { kind: "ignore" };
  return { kind: "dispatch", target: "write-audit-log", input: coreInput };
}

function realProjectDir(): string | null {
  const raw = process.env.AIDLC_PROJECT_DIR ?? process.cwd();
  try {
    return realpathSync(resolve(raw));
  } catch {
    return null;
  }
}

function runCore(target: CoreTarget, input: Record<string, unknown>, projectDir: string): number {
  const executable = process.env.AIDLC_COMPILED_EXECUTABLE;
  const command = executable
    ? [executable, "engine", "hook", target]
    : [process.execPath, join(HOOKS_DIR, "..", "tools", "aidlc.ts"), "engine", "hook", target];
  const result = spawnSync(command[0], command.slice(1), {
    cwd: projectDir,
    env: {
      ...process.env,
      AIDLC_PROJECT_DIR: projectDir,
      AIDLC_HARNESS_DIR: ".athena",
      AIDLC_HARNESS_NAME: "athenacode",
    },
    input: `${JSON.stringify(input)}\n`,
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: MAX_INPUT_BYTES,
    shell: false,
  });
  if (result.error || result.signal) {
    process.stderr.write(`AIDLC Athena adapter could not complete ${target}\n`);
    return 1;
  }
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.status !== 0) return result.status ?? 1;

  if (target === "session-start") {
    try {
      const context = JSON.parse(result.stdout) as { additionalContext?: unknown };
      if (typeof context.additionalContext === "string" && context.additionalContext.length > 0) {
        process.stdout.write(`${context.additionalContext}\n`);
      }
    } catch {
      // SessionStart context has no usable value; no host-specific field is made up.
    }
    return 0;
  }
  if (result.stdout) process.stdout.write(result.stdout);
  return 0;
}

export async function run(target: string, input: string, _extraArgs: string[] = []): Promise<number> {
  const projectDir = realProjectDir();
  if (!projectDir || !existsSync(projectDir)) {
    process.stderr.write("AIDLC Athena adapter requires an existing project directory\n");
    return 1;
  }
  const normalized = normalizeAthenaHookInput(input, projectDir);
  if (normalized.kind === "ignore") return 0;
  if (normalized.kind === "reject") {
    process.stderr.write(`AIDLC Athena adapter rejected hook input: ${normalized.reason}\n`);
    return 1;
  }
  if (target !== normalized.target) {
    process.stderr.write("AIDLC Athena adapter target does not match hook event\n");
    return 1;
  }
  if (normalized.target === "guard-tool-call") return runGuardGroup(normalized.input, projectDir);
  if (normalized.target === "subagent-start") {
    const delivered = runCore("deliver-stage-rules", normalized.input, projectDir);
    const recorded = runCore("log-subagent", normalized.input, projectDir);
    return delivered !== 0 ? delivered : recorded;
  }
  if (normalized.target === "write-audit-log") {
    const audit = runCore("write-audit-log", normalized.input, projectDir);
    if (audit !== 0) return audit;
    return runCore("run-sensors", normalized.input, projectDir);
  }
  return runCore(normalized.target, normalized.input, projectDir);
}

function runGuardGroup(input: Record<string, unknown>, projectDir: string): number {
  const executable = process.env.AIDLC_COMPILED_EXECUTABLE;
  const command = executable
    ? [executable, "engine", "hook", "guard-tool-call"]
    : [process.execPath, join(HOOKS_DIR, "..", "tools", "aidlc.ts"), "engine", "hook", "guard-tool-call"];
  const result = spawnSync(command[0], command.slice(1), {
    cwd: projectDir,
    env: {
      ...process.env,
      AIDLC_PROJECT_DIR: projectDir,
      AIDLC_HARNESS_DIR: ".athena",
      AIDLC_HARNESS_NAME: "athenacode",
    },
    input: `${JSON.stringify(input)}\n`,
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: MAX_INPUT_BYTES,
    shell: false,
  });
  if (result.error || result.signal) {
    process.stderr.write("AIDLC Athena adapter could not complete guard-tool-call\n");
    return 1;
  }
  const normalized = normalizeAthenaGuardResult(result.status, result.stdout, result.stderr);
  if (normalized.stderr) process.stderr.write(normalized.stderr);
  if (normalized.stdout) process.stdout.write(normalized.stdout);
  return normalized.status;
}

if (import.meta.main) {
  process.exit(await run(process.argv[2] ?? "", await Bun.stdin.text(), process.argv.slice(3)));
}
