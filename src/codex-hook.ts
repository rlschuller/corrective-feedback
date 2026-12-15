import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { expandHome, loadConfig } from "./config.ts";
import { reviewWithClaudeCli } from "./claude-cli.ts";
import { reviewWithCodexCli, reviewWithOpenAI } from "./codex-reviewer.ts";
import { finishReview } from "./finish-review.ts";
import { CODE_BLOCK_PLACEHOLDER, prepareText } from "./text.ts";

async function main() {
  let input = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 1_000_000) return {};
  }
  const event = JSON.parse(input);
  if (event?.hook_event_name !== "UserPromptSubmit" || typeof event.prompt !== "string" ||
      typeof event.session_id !== "string" || !event.session_id) return {};

  const home = process.env.CODEX_HOME || join(homedir(), ".codex");
  const path = resolve(expandHome(process.env.CODEX_CORRECTIVE_FEEDBACK_CONFIG || join(home, "corrective-feedback.json")));
  const config = await loadConfig(path);
  if (!config.enabled) return {};
  const text = prepareText(event.prompt, config.maxInputChars);
  if (!text) return {};
  const review = config.provider === "openai-codex" || config.provider === "codex-cli" ? reviewWithCodexCli
    : config.provider === "openai" ? reviewWithOpenAI
    : config.provider === "claude-cli" ? reviewWithClaudeCli : undefined;
  if (!review) return { systemMessage: "English feedback: unsupported reviewer provider." };
  if (config.provider === "openai" && !process.env.OPENAI_API_KEY) {
    return { systemMessage: "English feedback: set OPENAI_API_KEY for the openai provider." };
  }
  const signal = AbortSignal.timeout(config.timeoutMs);
  const started = Date.now();
  const response = await review(text, config, signal);
  signal.throwIfAborted();
  const { lines, warning } = finishReview("codex", {
    sessionId: event.session_id,
    sessionPath: typeof event.transcript_path === "string" ? event.transcript_path : null,
    userMessageId: typeof event.turn_id === "string" && event.turn_id ? event.turn_id : randomUUID(),
    characters: [...text.replaceAll(CODE_BLOCK_PLACEHOLDER, "").trim()].length,
    rawCharacters: [...event.prompt].length,
  }, config, text, response, started);
  if (warning) lines.push(warning);
  return lines.length ? { systemMessage: lines.join("\n") } : {};
}

// Never block submission or forward diagnostics containing private prose to the model.
main().catch(() => ({ systemMessage: "English feedback failed. Check the reviewer configuration and login." }))
  .then(output => process.stdout.write(JSON.stringify(output) + "\n"));
