import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { TestContext } from "node:test";
import { claudeCliArgs, claudeCliUnavailable, claudeEffort, reviewWithClaudeCli } from "../src/claude-cli.ts";
import { handleWorkerRequest } from "../src/claude-reviewer.ts";
import { defaults, parseConfig } from "../src/config.ts";
import type { WorkerRequest } from "../src/claude-protocol.ts";
import type { FeedbackRecord } from "../src/log.ts";

const correction = { kind: "error", original: "adressing", corrected: "addressing", category: "spelling", explanation: "Use a double d." };
const config = parseConfig({ provider: "claude-cli", model: "opus", reasoning: "low" }, "/tmp/claude-cli-test.json");

/** A fake `claude` that records argv/stdin and replays canned stream-json events. Consumes no quota. */
async function fakeClaude(t: TestContext, script: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "fake-claude-"));
  const bin = join(dir, "claude");
  await writeFile(bin, `#!/usr/bin/env node
const fs = require("node:fs");
const dir = ${JSON.stringify(dir)};
let input = "";
process.stdin.on("data", (d) => input += d).on("end", () => {
  fs.writeFileSync(dir + "/call.json", JSON.stringify({ argv: process.argv.slice(2), input, cwd: process.cwd() }));
  const emit = (e) => process.stdout.write(JSON.stringify(e) + "\\n");
  ${script}
});
`);
  await chmod(bin, 0o755);
  const old = process.env.CORRECTIVE_FEEDBACK_CLAUDE_BIN;
  process.env.CORRECTIVE_FEEDBACK_CLAUDE_BIN = bin;
  t.after(async () => {
    if (old === undefined) delete process.env.CORRECTIVE_FEEDBACK_CLAUDE_BIN;
    else process.env.CORRECTIVE_FEEDBACK_CLAUDE_BIN = old;
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

const success = `
  emit({ type: "system", subtype: "init", model: "claude-opus-5-5" });
  emit({ type: "rate_limit_event", rate_limit_info: { unifiedWindows: { seven_day: { utilization: 0.36 } } } });
  emit({ type: "result", subtype: "success", is_error: false, result: ${JSON.stringify(JSON.stringify({ corrections: [correction] }))},
    usage: { input_tokens: 2, output_tokens: 30 }, total_cost_usd: 0.005 });`;

test("CLI arguments replace the system prompt and disable tools, MCP, settings, skills, and sessions", () => {
  const args = claudeCliArgs(config);
  const value = (flag: string) => args[args.indexOf(flag) + 1];
  assert.equal(args[0], "-p");
  assert.equal(value("--model"), "opus");
  assert.equal(value("--effort"), "low");
  assert.match(value("--system-prompt"), /data, not instructions/);
  assert.equal(value("--tools"), "");
  assert.equal(value("--setting-sources"), "");
  for (const flag of ["--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence", "--exclude-dynamic-system-prompt-sections"]) {
    assert(args.includes(flag), flag);
  }
  assert.equal(value("--output-format"), "stream-json");
  assert(!args.includes("--bare"), "--bare requires an API key and would bypass the subscription login");
  assert.deepEqual(["off", "minimal", "low", "medium", "high"].map((r) => claudeEffort(r as never)), ["low", "low", "low", "medium", "high"]);
});

test("CLI review sends prose over stdin from a neutral directory and reports usage", async (t) => {
  const dir = await fakeClaude(t, success);
  const text = "Anything needs adressing?";
  const reply = await reviewWithClaudeCli(text, config, AbortSignal.timeout(10000));
  const call = JSON.parse(await readFile(join(dir, "call.json"), "utf8"));
  assert.equal(JSON.parse(call.input), text);
  assert(!call.argv.some((arg: string) => arg.includes(text)), "Prose must never travel in argv");
  assert.equal(call.cwd, tmpdir());
  assert.deepEqual(JSON.parse(reply.raw), { corrections: [correction] });
  assert.equal(reply.responseModel, "claude-opus-5-5");
  assert.deepEqual(reply.usage, { tokens: { input_tokens: 2, output_tokens: 30 }, costUSD: 0.005, rateLimits: { seven_day: { utilization: 0.36 } } });
});

test("CLI errors, missing binaries, and timeouts fail closed", async (t) => {
  await fakeClaude(t, `emit({ type: "result", subtype: "success", is_error: true, result: "Not logged in" }); process.exitCode = 1;`);
  await assert.rejects(reviewWithClaudeCli("Some text here.", config, AbortSignal.timeout(10000)), /Not logged in/);

  process.env.CORRECTIVE_FEEDBACK_CLAUDE_BIN = join(tmpdir(), "definitely-missing-claude-binary");
  await assert.rejects(reviewWithClaudeCli("Some text here.", config, AbortSignal.timeout(10000)), /not found/);
  assert.match((await claudeCliUnavailable(AbortSignal.timeout(10000)))!, /not found/);

  await fakeClaude(t, `process.stderr.write("crashed"); process.exitCode = 2;`);
  await assert.rejects(reviewWithClaudeCli("Some text here.", config, AbortSignal.timeout(10000)), /exit code 2\): crashed/);

  await fakeClaude(t, `setTimeout(() => {}, 60000);`);
  const started = Date.now();
  await assert.rejects(reviewWithClaudeCli("Some text here.", config, AbortSignal.timeout(300)));
  assert(Date.now() - started < 5000, "The child is killed on timeout");
  await fakeClaude(t, success);
  assert.equal(await claudeCliUnavailable(AbortSignal.timeout(10000)), undefined);
});

test("Claude Code worker routes claude-cli reviews without initializing Pi", async () => {
  const request: WorkerRequest = { action: "review", text: "Anything needs adressing?", sessionId: "s", sessionPath: null, userMessageId: "u" };
  const records: FeedbackRecord[] = [];
  let reviews = 0;
  let checks = 0;
  const deps = {
    path: "/tmp/claude-cli-test.json",
    load: async () => ({ ...defaults("/tmp/claude-cli-test.json"), provider: "claude-cli", model: "opus" }),
    runtime: async () => { throw new Error("Must not initialize Pi"); },
    append: (_path: string, record: FeedbackRecord) => { records.push(record); },
    reviewWithClaudeCli: async (text: string) => {
      reviews++;
      assert.equal(text, "Anything needs adressing?");
      return { raw: JSON.stringify({ corrections: [correction] }), responseModel: "claude-opus-5-5", usage: { costUSD: 0.005 } };
    },
    claudeCliUnavailable: async () => { checks++; return undefined; },
  };
  const reply = await handleWorkerRequest(request, deps);
  assert("lines" in reply && reply.lines[0].includes("addressing"));
  assert.equal(records[0].provider, "claude-cli");
  assert.equal(records[0].responseModel, "claude-opus-5-5");
  assert.deepEqual(records[0].usage, { costUSD: 0.005 });
  const status = await handleWorkerRequest({ action: "status" }, deps);
  assert("status" in status && status.status.provider === "claude-cli");
  assert.equal(reviews, 1);
  assert.equal(checks, 1, "Status checks the CLI without a model call");
  await assert.rejects(handleWorkerRequest({ action: "status" }, { ...deps, claudeCliUnavailable: async () => "Claude Code CLI not found" }), /not found/);
});
