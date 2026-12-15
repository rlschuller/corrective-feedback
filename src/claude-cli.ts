// Reviews through the official Claude Code CLI (`claude -p`), using its own login.
// The reviewer prompt replaces Claude Code's default system prompt; tools, MCP servers,
// settings (and so CLAUDE.md, hooks, and plugins), skills, and session files are all off.
import { runCli } from "./run-cli.ts";
import { tmpdir } from "node:os";
import type { Config } from "./config.ts";
import { reviewPrompt, safeLine } from "./review.ts";

export const CLAUDE_CLI_PROVIDER = "claude-cli";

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

export async function reviewWithClaudeCli(text: string, config: Config, signal: AbortSignal): Promise<ClaudeCliResponse> {
  const { code, stdout, stderr } = await runCli(command(), tmpdir(), claudeCliArgs(config), JSON.stringify(text), signal);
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
    const { code } = await runCli(command(), tmpdir(), ["--version"], "", signal);
    if (code !== 0) return `Claude Code CLI failed to start (exit code ${code ?? "none"})`;
  } catch (error) {
    return error instanceof Error ? error.message : "Claude Code CLI is unavailable";
  }
}
