import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config } from "./config.ts";
import type { ReviewResponse } from "./finish-review.ts";
import { reviewPrompt } from "./review.ts";
import { runCli } from "./run-cli.ts";

function command(): string {
  return process.env.CORRECTIVE_FEEDBACK_CODEX_BIN || "codex";
}

export async function codexCliUnavailable(signal: AbortSignal): Promise<string | undefined> {
  try {
    const { code } = await runCli(command(), tmpdir(), ["--version"], "", signal);
    if (code !== 0) return "Codex CLI failed to start";
  } catch {
    return "Codex CLI is unavailable";
  }
}

export async function reviewWithCodexCli(text: string, config: Config, signal: AbortSignal): Promise<ReviewResponse> {
  const cwd = await mkdtemp(join(tmpdir(), "corrective-feedback-"));
  try {
    const instructions = join(cwd, "review.md");
    await writeFile(instructions, reviewPrompt(config), { mode: 0o600 });
    const effort = ["off", "minimal"].includes(config.reasoning) ? "low" : config.reasoning;
    const args = [
      "exec", "--json", "--ephemeral", "--ignore-user-config",
      "--sandbox", "read-only", "--skip-git-repo-check", "--model", config.model,
      "--disable", "hooks", "--disable", "apps", "--disable", "shell_tool", "--disable", "multi_agent",
      "-c", "web_search=\"disabled\"", "-c", "project_doc_max_bytes=0",
      "-c", `model_instructions_file=${JSON.stringify(instructions)}`,
      "-c", `model_reasoning_effort="${effort}"`, "-",
    ];
    const { code, stdout } = await runCli(command(), cwd, args, JSON.stringify(text), signal);
    if (code !== 0) throw new Error("Codex reviewer failed");
    const events = stdout.trim().split("\n").map(line => JSON.parse(line));
    const message = events.findLast(e => e.type === "item.completed" && e.item?.type === "agent_message");
    const completed = events.findLast(e => e.type === "turn.completed");
    if (!completed || typeof message?.item.text !== "string") throw new Error("Incomplete Codex review");
    return { raw: message.item.text, usage: completed.usage };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

// For an exact single-message request without Codex's built-in agent context.
export async function reviewWithOpenAI(text: string, config: Config, signal: AbortSignal): Promise<ReviewResponse> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("Missing OPENAI_API_KEY");
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST", signal,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: config.model, instructions: reviewPrompt(config),
      input: [{ role: "user", content: JSON.stringify(text) }],
      tools: [], store: false, max_output_tokens: config.maxOutputTokens,
      ...(config.reasoning === "off" ? {} : { reasoning: { effort: config.reasoning } }),
    }),
  });
  if (!response.ok) throw new Error(`Reviewer HTTP ${response.status}`);
  const result = await response.json();
  if (result.status !== "completed") throw new Error("Incomplete review");
  const raw = result.output.filter((item: any) => item.type === "message" && item.role === "assistant")
    .flatMap((item: any) => item.content).filter((part: any) => part.type === "output_text")
    .map((part: any) => part.text).join("");
  return { raw, usage: result.usage, responseModel: result.model };
}
