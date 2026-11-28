// Explicit, opt-in provider test. Uses subscription quota; never runs as part of npm test.
// Usage: npm run smoke [-- model-id | provider/model-id], e.g. gpt-6-luna or claude-cli/opus.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { isClaudeCli, reviewWithClaudeCli } from "../src/claude-cli.ts";
import { defaults } from "../src/config.ts";
import { extractText, parseReview, reviewPrompt } from "../src/review.ts";

const config = defaults();
const arg = process.argv[2];
if (arg?.includes("/")) [config.provider, config.model] = [arg.slice(0, arg.indexOf("/")), arg.slice(arg.indexOf("/") + 1)];
else if (arg) config.model = arg;

async function review(text: string): Promise<{ raw: string; model: string; usage: unknown }> {
  const signal = AbortSignal.timeout(config.timeoutMs);
  if (isClaudeCli(config.provider)) {
    const response = await reviewWithClaudeCli(text, config, signal);
    return { raw: response.raw, model: response.responseModel ?? config.model, usage: response.usage };
  }
  const runtime = await ModelRuntime.create();
  const model = runtime.getModel(config.provider, config.model);
  if (!model) throw new Error("Reviewer model not found");
  const response = await runtime.completeSimple(model, {
    systemPrompt: reviewPrompt(config),
    messages: [{ role: "user", content: JSON.stringify(text), timestamp: Date.now() }],
    tools: [],
  }, { reasoning: "low", maxTokens: config.maxOutputTokens, signal, sessionId: randomUUID(), cacheRetention: "none" });
  assert.equal(response.stopReason, "stop", response.errorMessage);
  return { raw: extractText(response.content), model: model.id, usage: response.usage };
}

for (const [text, expected] of [
  ["Anything that needs adressing before we start?", "addressing"],
  ["The main thread handles user input.", null],
] as const) {
  const started = Date.now();
  const { raw, model, usage } = await review(text);
  const corrections = parseReview(raw, text);
  console.log(JSON.stringify({ model, text, corrections, usage, durationMs: Date.now() - started }));
  if (expected) assert(corrections.some((item) => item.corrected.includes(expected)));
  else assert.equal(corrections.length, 0, "Possible overcorrection: inspect the response above");
}
