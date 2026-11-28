// Reviews through the official Claude Code CLI (`claude -p`), using its own login.
// The reviewer prompt replaces Claude Code's default system prompt; tools, MCP servers,
// settings (and so CLAUDE.md, hooks, and plugins), skills, and session files are all off.
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import type { Config } from "./config.ts";
import { reviewPrompt, safeLine } from "./review.ts";

export const CLAUDE_CLI_PROVIDER = "claude-cli";
const MAX_OUTPUT = 1_000_000;

export function isClaudeCli(provider: string): boolean {
  return provider === CLAUDE_CLI_PROVIDER;
}

/** The CLI binary: `claude` on PATH unless overridden (used by tests). */
function command(): string {
  return process.env.CORRECTIVE_FEEDBACK_CLAUDE_BIN || "claude";
}

/** Claude 5.5 models cannot turn thinking off, so the lowest levels all map to low effort. */
export function claudeEffort(reasoning: Config["reasoning"]): "low" | "medium" | "high" {
  return reasoning === "medium" || reasoning === "high" ? reasoning : "low";
}

export function claudeCliArgs(config: Pick<Config, "model" | "reasoning" | "includeSuggestions">): string[] {
  return [
    "-p", "--model", config.model, "--effort", claudeEffort(config.reasoning),
    "--system-prompt", reviewPrompt(config),
    "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands",
    "--no-session-persistence", "--exclude-dynamic-system-prompt-sections",
    "--output-format", "stream-json", "--verbose",
  ];
}

export interface ClaudeCliResponse {
  raw: string;
  responseModel?: string;
  /** Token usage, API-equivalent cost, and subscription utilization as the CLI reports them. */
  usage: { tokens?: unknown; costUSD?: number; rateLimits?: unknown };
}

function run(args: string[], input: string, signal: AbortSignal): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    // An empty working directory keeps the CLI's environment block short and skips git status.
    const child = spawn(command(), args, { cwd: tmpdir(), stdio: ["pipe", "pipe", "pipe"], signal });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
      if (stdout.length > MAX_OUTPUT) child.kill();
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { if (stderr.length < 4000) stderr += chunk; });
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (signal.aborted) reject(signal.reason ?? new Error("Review cancelled"));
      else if (error.code === "ENOENT") reject(new Error("Claude Code CLI not found; install it or put `claude` on PATH"));
      else reject(error);
    });
    child.on("close", (code) => {
      if (signal.aborted) reject(signal.reason ?? new Error("Review cancelled"));
      else if (stdout.length > MAX_OUTPUT) reject(new Error("Claude CLI output is too large"));
      else resolve({ code, stdout, stderr });
    });
    // Prose travels over stdin, never argv.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

export async function reviewWithClaudeCli(text: string, config: Config, signal: AbortSignal): Promise<ClaudeCliResponse> {
  const { code, stdout, stderr } = await run(claudeCliArgs(config), JSON.stringify(text), signal);
  const events: Record<string, any>[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    try { events.push(JSON.parse(line)); } catch { /* ignore non-JSON diagnostics */ }
  }
  const result = events.find((e) => e.type === "result");
  if (!result) {
    const detail = safeLine(stderr.trim() || stdout.trim()).slice(0, 300);
    throw new Error(`Claude CLI failed (exit code ${code ?? "none"})` + (detail ? ": " + detail : ""));
  }
  if (result.is_error || result.subtype !== "success" || typeof result.result !== "string") {
    throw new Error("Claude CLI review failed: " + safeLine(String(result.result ?? result.subtype ?? "unknown error")).slice(0, 300));
  }
  const init = events.find((e) => e.type === "system" && e.subtype === "init");
  const limits = events.findLast((e) => e.type === "rate_limit_event")?.rate_limit_info;
  return {
    raw: result.result,
    ...(typeof init?.model === "string" && init.model !== config.model ? { responseModel: init.model } : {}),
    usage: {
      tokens: result.usage,
      ...(typeof result.total_cost_usd === "number" ? { costUSD: result.total_cost_usd } : {}),
      ...(limits?.unifiedWindows ? { rateLimits: limits.unifiedWindows } : {}),
    },
  };
}

/** Why the CLI reviewer cannot run, checked without a model call; undefined when it can. */
export async function claudeCliUnavailable(signal: AbortSignal): Promise<string | undefined> {
  try {
    const { code } = await run(["--version"], "", signal);
    if (code !== 0) return `Claude Code CLI failed to start (exit code ${code ?? "none"})`;
  } catch (error) {
    return error instanceof Error ? error.message : "Claude Code CLI is unavailable";
  }
}
