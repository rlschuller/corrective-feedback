import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { defaults } from "../src/config.ts";
import { reviewWithOpenAI } from "../src/codex-reviewer.ts";
import { reviewPrompt } from "../src/review.ts";

const correction = { kind: "error", original: "adressing", corrected: "addressing", category: "spelling", explanation: "Double the d." };
const raw = JSON.stringify({ corrections: [correction] });
const prose = "Anything needs adressing?";

test("Codex plugin reviews from an isolated checkout without Pi or node_modules", async t => {
  const dir = await mkdtemp(join(tmpdir(), "codex hook "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await cp("src", join(dir, "src"), { recursive: true });
  await cp("package.json", join(dir, "package.json"));
  const manifest = JSON.parse(await readFile(".codex-plugin/plugin.json", "utf8"));
  const { command, async } = JSON.parse(await readFile(manifest.hooks, "utf8")).hooks.UserPromptSubmit[0].hooks[0];
  assert.equal(async, true);
  const bin = join(dir, "codex");
  const config = join(dir, "corrective-feedback.json");
  const log = join(dir, "corrective-feedback", "feedback.jsonl");
  const capture = join(dir, "capture");
  await writeFile(bin, `#!/usr/bin/env node
import fs from "node:fs";
const args = process.argv.slice(2);
const path = JSON.parse(args.find(a => a.startsWith("model_instructions_file=")).split("=")[1]);
fs.writeFileSync(${JSON.stringify(capture)}, JSON.stringify({
  args, input: fs.readFileSync(0,"utf8"), instructions: fs.readFileSync(path,"utf8"), cwd: process.cwd()
}));
if (process.env.MODE === "timeout") setTimeout(() => {}, 10000);
const text = process.env.MODE === "bad" ? "private invalid response" : ${JSON.stringify(raw)};
console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text}}));
console.log(JSON.stringify({type:"turn.completed",usage:{input_tokens:5}}));
`, { mode: 0o700 });
  function submit(prompt: string, mode = "") {
    const result = spawnSync(command, {
      shell: true, cwd: dir, encoding: "utf8", timeout: 5000,
      input: JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "session", turn_id: "turn", prompt }),
      env: { PATH: process.env.PATH, HOME: dir, CODEX_HOME: dir, PLUGIN_ROOT: dir,
        CORRECTIVE_FEEDBACK_CODEX_BIN: bin, MODE: mode },
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  assert.deepEqual(submit("thanks!"), {});
  await writeFile(config, '{"enabled":false}');
  assert.deepEqual(submit(prose), {});
  await assert.rejects(readFile(capture), { code: "ENOENT" });
  await rm(config);
  const output = submit("> quoted text\n" + prose);
  assert.deepEqual(Object.keys(output), ["systemMessage"]);
  assert.match(output.systemMessage, /addressing/);
  const call = JSON.parse(await readFile(capture, "utf8"));
  assert.equal(call.input, JSON.stringify(prose));
  assert.equal(call.instructions, reviewPrompt(defaults()));
  assert(!JSON.stringify(call.args).includes(prose));
  assert(call.args.includes("--ephemeral"));
  assert(call.args.includes("gpt-6.2-sol"));
  assert(call.args.join(" ").includes("--disable hooks"));
  await assert.rejects(readFile(join(call.cwd, "review.md")), { code: "ENOENT" });
  const record = JSON.parse(await readFile(log, "utf8"));
  assert.equal(record.host, "codex");
  assert.equal(record.sessionId, "session");
  assert.equal(record.userMessageId, "turn");
  assert.equal(record.characters, prose.length);
  assert.equal(record.usage.input_tokens, 5);
  assert.deepEqual(record.corrections, [correction]);
  // Claude can also use the same CLI provider with no Pi runtime installed.
  await writeFile(config, '{"provider":"codex-cli"}');
  const worker = spawnSync(process.execPath, ["--experimental-strip-types", "src/claude-worker.ts"], {
    cwd: dir, encoding: "utf8", timeout: 5000,
    input: JSON.stringify({ action: "review", text: prose, sessionId: "s", sessionPath: null, userMessageId: "m" }),
    env: { PATH: process.env.PATH, HOME: dir, CLAUDE_CORRECTIVE_FEEDBACK_CONFIG: config, CORRECTIVE_FEEDBACK_CODEX_BIN: bin },
  });
  assert.equal(worker.status, 0, worker.stdout);
  assert.match(JSON.parse(worker.stdout).lines[0], /addressing/);
  await writeFile(config, '{"timeoutMs":1000}');
  for (const mode of ["bad", "timeout"]) {
    const failed = submit(prose, mode);
    assert.match(failed.systemMessage, /failed/);
    assert(!JSON.stringify(failed).includes("private"));
    assert.deepEqual(JSON.parse(await readFile(log, "utf8")), record);
  }
});

test("direct OpenAI review sends only the shared instructions and one encoded prose message", async t => {
  const key = process.env.OPENAI_API_KEY;
  t.after(() => {
    if (key === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = key;
  });
  process.env.OPENAI_API_KEY = "test";
  const config = { ...defaults(), includeSuggestions: true, provider: "openai" };
  const signal = AbortSignal.timeout(5000);
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(init.signal, signal);
    assert.deepEqual(JSON.parse(String(init.body)), {
      model: config.model, instructions: reviewPrompt(config), tools: [], store: false,
      input: [{ role: "user", content: JSON.stringify(prose) }],
      max_output_tokens: config.maxOutputTokens, reasoning: { effort: "low" },
    });
    return Response.json({ status: "completed", output: [
      { type: "message", role: "assistant", content: [{ type: "output_text", text: raw }] },
    ] });
  });
  assert.equal((await reviewWithOpenAI(prose, config, signal)).raw, raw);
});
