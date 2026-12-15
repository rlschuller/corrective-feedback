# Corrective feedback: full guide

[← Quick start](../README.md)

The Pi extension, Claude Code mod, and Codex hook share the reviewer instructions,
prose filter, correction validation, and private JSONL writer.

To revise the reviewer instructions, edit [`src/prompts/review.md`](../src/prompts/review.md).
`{{codeBlock}}` expands to the fenced-code placeholder. The `{{#if includeSuggestions}}`,
`{{else}}`, and `{{/if}}` lines select the instructions for the two suggestion modes;
keep each directive on its own line. Reload the Pi extension after editing the template.

## Use in Codex

Use a recent local Codex CLI with [asynchronous command hooks](https://developers.openai.com/codex/hooks/),
Node.js 22.19+ on PATH, and a Codex login. No npm install or Pi setup is needed.
The hook was tested with Codex CLI 0.177.4.

1. Keep this checkout in a stable location. Run `pwd` at its root to get the absolute path.
2. Add the following to `~/.codex/config.toml` (or `$CODEX_HOME/config.toml`), replacing
   the example path. To limit reviews to one trusted project, use its `.codex/config.toml`.
3. Restart Codex, open `/hooks`, and review and trust the command. Try a prompt like
   “Is there anything that needs adressing?”

```toml
[[hooks.UserPromptSubmit]]
[[hooks.UserPromptSubmit.hooks]]
type = "command"
command = 'node --experimental-strip-types "/absolute/path/to/corrective-feedback/src/codex-hook.ts"'
async = true
timeout = 310
```

If you distribute Codex plugins, [the manifest](../.codex-plugin/plugin.json) registers
the same hook. Choose one installation method to avoid duplicate reviews.

Each eligible prompt starts a separate review in the background. The hook returns a
UI warning. Some clients defer or hide these warnings. The hook never sends
feedback to the main model or blocks submission. Codex has no `/feedback` command.

### Blue feedback in the Codex terminal

To show corrections while you type, use the experimental custom status line in Codex
CLI 0.177.4 with Python 3.10+. Add the following settings to the existing sections of
`~/.codex/config.toml`, creating sections only where needed. Replace the absolute path.

```toml
[features]
tui_extensions_statusline = true

[tui]
status_line_provider = { server = "corrective-feedback", tool = "statusline" }

[mcp_servers.corrective-feedback]
command = "python3"
args = ["-u", "/absolute/path/to/corrective-feedback/scripts/codex_statusline.py"]
```

Restart the CLI and resume your conversation. If needed, open `/statusline`, choose
**Choose a status line provider**, and select **Corrective feedback**. Choose the
default provider to return to the built-in footer.

The footer reads the local review log for the displayed thread. It shows the latest
correction in blue below the draft, followed by the explanation and available status
fields. Multiple corrections rotate every eight seconds. A clean review clears them.
Long text can be clipped. This provider supports model, reasoning with model, current
directory, context used, used tokens and total input/output tokens. The terminal needs
color enabled.

#### Optional Ctrl+N binding

The [Codex 0.177.4 keymap](https://github.com/openai/codex/blob/rust-v0.177.4/codex-rs/config/src/tui_keymap.rs)
supports built-in actions only. To hide feedback along with transcript formatting,
append `"--hide-in-raw"` to the provider's `args` array above. Restart Codex. **Alt+R**
now hides the correction and switches the conversation to raw Markdown. Press again
to restore the formatted conversation and the current correction. Reviews and logging
continue in either mode.

To use **Ctrl+N** for the same action, merge these settings into `config.toml`.
This takes Ctrl+N away from moving down in drafts and lists. Down Arrow still works.

```toml
[tui.keymap.global]
toggle_raw_output = ["alt-r", "ctrl-n"]

[tui.keymap.editor]
move_down = "down"

[tui.keymap.list]
move_down = "down"
```

### Codex settings and requests

The hook reads `$CODEX_HOME/corrective-feedback.json` on each prompt, defaulting to
`~/.codex/corrective-feedback.json`. Override the path with `CODEX_CORRECTIVE_FEEDBACK_CONFIG`.
Copy [config.example.json](../config.example.json) to customize all settings, or just
write `{"enabled": false}` to pause reviews before sending sensitive information.
The default log is `corrective-feedback/feedback.jsonl` beside the config. It contains
reviewer replies, corrections, usage, source identifiers and character counts. Excerpts
can include sensitive text. Each review consumes tokens.

- **Codex login** (default). In this hook, `openai-codex` and `codex-cli` both run
  `codex exec` with the shared reviewer instructions and JSON-encoded prose on stdin.
  The default model is `gpt-6.2-sol`. The CLI runs in an ephemeral read-only session in a
  temporary directory with hooks, shell, web search, and apps disabled. It ignores user
  config and adds its own agent context. It has no output-token flag. Reasoning levels
  `off` and `minimal` map to `low`. Set `CORRECTIVE_FEEDBACK_CODEX_BIN` to override the binary.
- **Direct Responses API**. Set `"provider": "openai"` and provide `OPENAI_API_KEY` in the
  environment that launches Codex. This uses API billing and sends the shared instructions,
  one JSON-encoded user message, no tools, and the configured output token limit.
- **Claude login**. Use `{"provider":"claude-cli","model":"opus"}` to run the
  [Claude CLI reviewer](#claude-as-the-reviewer-claude-cli).

You can also use `"provider": "codex-cli"` in Pi or Claude Code to run the same Codex
reviewer. The Claude worker loads Pi only when a Pi-backed provider is selected.
In those two hosts, `openai-codex` continues to use Pi.

## Install in Pi

Requires Node.js 22.19+ and a current Pi with `agent_settled` and `modelRegistry.streamSimple`
(type-checked against `@earendil-works/pi-coding-agent` 0.87.1, the pinned dev dependency).

```sh
pi install git:github.com/rlschuller/corrective-feedback
# Or, from a local checkout:
pi install /absolute/path/to/corrective-feedback
```

Run `/reload` in an existing Pi session, or start a new one. Pi loads the root `index.ts`
entry point, displaying the extension as `corrective-feedback` rather than `src`.
The package has no additional runtime dependencies; Pi loads the TypeScript directly. Log into your chosen provider using
Pi's `/login`. The default reviewer is **openai-codex/gpt-6.2-sol**; no separate API key is needed
when that model is available through your Codex subscription.

To try without installing:

```sh
pi -e /absolute/path/to/corrective-feedback/index.ts
```

Credentials, logs, and machine-specific configuration are intentionally not in the project.

Remove with `pi remove` and the same source you installed from, followed by `/reload`.
Removal does not delete your configuration or logs.

## Use in Claude Code

Requires **Claude Code 2.1.295+**, **Node.js 22.19+**, and either Pi's existing provider
login or, with the `claude-cli` provider, the Claude CLI's own login. The mod automatically
uses Pi's managed Node at `${XDG_DATA_HOME:-$HOME/.local/share}/pi-node/current/bin/node`
when present, otherwise `node` on `PATH`. An explicit `CLAUDE_CORRECTIVE_FEEDBACK_NODE`
overrides both. No separate Node installation or shell-profile change is needed when Pi's
managed runtime is available.
The worker runs the Pi runtime from this checkout's `node_modules` (the pinned
`@earendil-works/pi-coding-agent` 0.87.1), which reads and refreshes the same credentials as
your installed Pi. The default Claude reviewer is **openai-codex/gpt-6.2-sol**.
By default the Claude subscription is not used for reviews; Pi handles the selected provider's
credentials, OAuth refresh, and quota. If Sol 6.2 works in Pi, no separate API key is needed here.
To review with Claude instead, see [Claude as the reviewer](#claude-as-the-reviewer-claude-cli).

Install the local worker's dependencies once, then load this checkout as a plugin. Without
them, the mod disables itself and asks you to run `npm ci --ignore-scripts`:

```sh
cd /absolute/path/to/corrective-feedback
npm ci --ignore-scripts
claude --plugin-dir "$PWD"
```

To use it while working in another project, run
`claude --plugin-dir /absolute/path/to/corrective-feedback` from that project. Accept Claude's
workspace trust prompt when appropriate. Check `/plugin` for the active `corrective-feedback`
mod, then use `/feedback status`. This does not install the mod globally or change Claude's
settings. To stop loading this session-only copy, omit `--plugin-dir` on your next invocation.

For permanent **user-scope installation in every project**, use the bundled local marketplace:

```sh
claude plugin install corrective-feedback --marketplace /absolute/path/to/corrective-feedback --scope user
```

Then start Claude normally with `claude`, without `--plugin-dir`. In an already-open session,
run `/reload-plugins` or restart. `claude plugin list` should show
`corrective-feedback@corrective-feedback` enabled at user scope. The local marketplace
loads this checkout in place, using its existing `node_modules`; keep the checkout at the same
path. Source edits take effect on reload/restart, without copying or reinstalling the plugin.
Install from a local checkout, not from the GitHub repository as a marketplace: a copy Claude
fetches itself has no `node_modules`, so the worker cannot start.

To disable or uninstall the user-scope installation:

```sh
claude plugin disable corrective-feedback@corrective-feedback --scope user
claude plugin uninstall corrective-feedback@corrective-feedback --scope user
```

### Claude behavior and commands

The mod captures only interactive composer/Remote Control input, then waits for **both prompt
acceptance and its persisted user row**. Blocked, unmatched, fully transformed, headless,
subagent, and injected prompts are skipped. Each review runs in a separate local Node worker
using Pi's `ModelRuntime.completeSimple`: one reviewer system prompt, one JSON-encoded prose
message, no tools, coding-agent session, project instructions, or conversation history.
With the `claude-cli` provider, the worker runs `claude -p` instead; see
[Claude as the reviewer](#claude-as-the-reviewer-claude-cli).

Reviews run asynchronously and serially, with at most 16 waiting. Corrections appear in blue
above the prompt even while Claude works, without replacing the spinner or another mod's
band. Empty results stay silent but are logged. The band clears on the next main turn; the
latest correction-bearing result remains available through `/feedback last`. Warnings wait
until Claude's main turn ends. Reload, disable, session replacement, and shutdown invalidate
pending work and close worker processes; deadlines release the queue even if cancellation is
slow. A worker is also killed if the mod unloads.

| Command | Effect |
|---|---|
| `/feedback` or `/feedback status` | Show state, model, config and log paths |
| `/feedback on` / `/feedback off` | Enable/disable for this runtime; off cancels pending reviews |
| `/feedback toggle` | Hide/show the latest corrections, like Ctrl+N |
| `/feedback clear` | Hide corrections without deleting logs or cancelling work |
| `/feedback last` | Redisplay the latest corrections in this runtime |
| `/feedback model openai-codex/gpt-6.2-sol` | Validate/select a model from Pi's catalog (or `claude-cli/opus`) |
| `/feedback reload` | Cancel pending work and reload configuration |

Reviews and automatic correction display are **on by default**. In the terminal, **Ctrl+N**
hides the current feedback; press it again to recall the latest corrections. It preserves your
prompt draft, does not cancel reviews or delete logs, and works while Claude is answering.
New correction-bearing reviews appear automatically, even after you hide an earlier result.
With no previous corrections, the shortcut is a silent no-op. `/feedback toggle`, `clear`, and
`last` also work; command changes are temporary.

To enable Ctrl+N, merge `claude-keybindings.example.json` into
**`~/.claude/keybindings.json`** (or the `CLAUDE_CONFIG_DIR` directory). If you have no existing
keybindings file, copy the example there. Claude applies keybinding changes automatically;
after updating this mod, run `/reload-plugins` or restart to load its toggle handler.
The example binds Ctrl+N in `Global` and unbinds its competing `Footer` binding. Footer navigation
still works with Down; menu/list bindings are unchanged. Keep your other bindings when merging.

Claude's current mod API cannot register custom keybinding action names. The shortcut routes
through an invisible, zero-height band button using the documented, otherwise unbound/no-op
`confirm:previousField` action. It adds no status row and consumes no model turn. If another
mod uses that same action, choose a different shortcut integration rather than sharing it.
Both hosts use Ctrl+N, avoiding Ctrl+H's [reserved Backspace behavior in Claude](https://code.claude.com/docs/en/keybindings#reserved-shortcuts).
To undo the shortcut on removal, delete the example's two `ctrl+n` entries from your keybindings.
In Desktop, use `/feedback toggle`, `clear`, or `last` instead of the terminal keybinding.

Feedback, warnings, and command status never become Claude messages: drawing uses `ui.render`,
not prompt submission; command handlers return `{}`, not context-bearing text. History is
not replayed on resume/reload. Automatic review requires an interactive terminal or Desktop
surface; the VS Code chat panel and headless jobs are not reviewed, and headless sessions never
start the worker. Interactive sessions check the configuration in the background at startup,
so a prompt sent before that check finishes is not reviewed.

### Claude configuration and privacy

Optional configuration: **`~/.pi/agent/claude-corrective-feedback.json`**. Copy
`claude-config.example.json` there to customize it. Its schema is the same as the Pi config
below, including the shared default model `gpt-6.2-sol`, but its default log is
**`~/.pi/agent/corrective-feedback/claude-feedback.jsonl`**. Claude's configuration remains
separate from Pi's; neither changes the main assistant's model.

- `PI_CODING_AGENT_DIR` selects Pi's credentials/catalog directory and the default config directory.
- `CLAUDE_CORRECTIVE_FEEDBACK_CONFIG` selects a different Claude feedback config file.
- `CLAUDE_CORRECTIVE_FEEDBACK_NODE` explicitly selects the worker's Node executable,
  overriding automatic discovery. Prefer a stable path rather than a versioned directory.

If an existing Claude session stopped reviewing after a Pi/Node update, its inherited `PATH`
may still name a deleted Node version. Run `/reload-plugins` to load the discovery fix, then
`/feedback status` (or restart Claude). `/feedback reload` rereads the worker configuration
and runtime selection, but does not reload this plugin's source code.

Node runs the reviewer worker: Pi's model runtime and provider authentication, or, with
the `claude-cli` provider, the `claude -p` call. Claude's UI hooks and the independent
Python dashboard do not need it. The worker loads Pi's package at startup for every
provider, so `npm ci` is still needed with `claude-cli`.

Workers reread configuration for each request. `/feedback reload` also resets command overrides
and refreshes the mod's cached input limit, deadline, and displayed status. Invalid config,
unavailable models, or missing Pi authentication fail closed; the main Claude session still
works, and there is no silent fallback to another model.

Claude JSONL records use the schema below with `host: "claude-code"`, Claude's session ID,
transcript path, and the actual user-row UUID. Prompts travel over worker stdin, not command
arguments. The full original prompt is not duplicated in feedback logs. Logs are created with
the same 0700 directory/0600 file permissions as Pi's logs. The same privacy caveats apply:
your prose is sent separately to the reviewer provider, consumes its quota, and corrections
can contain sensitive excerpts. Use `/feedback off` before submitting sensitive prose.

Under organization-managed Claude Code, the `classic.*` hooks that supply the transcript path
do not run in user-installed plugins. Reviews are then logged with a null `sessionPath`, and the
dashboard excludes them.

Claude Code's [mods documentation](https://code.claude.com/docs/en/plugins/mods/overview)
describes plugin loading and supported surfaces.

## Behavior (Pi)

1. Capture only original interactive user input, not assistant replies, tool results, images,
   extension-injected prompts, project instructions, or conversation history.
2. Match the input to its persisted user-message entry. Unmatched/fully transformed inputs
   are skipped rather than attributed to the wrong session message.
3. Make an independent, tool-free model request containing a small reviewer system prompt and
   a JSON-encoded copy of the submitted prose. This is **not** a child coding-agent session:
   no default coding prompt, AGENTS.md, skills, tools, or Pi-subagents dependency. With the
   `claude-cli` provider, the request is a stripped-down `claude -p` run whose system prompt
   is the reviewer prompt; the CLI adds a short environment block
   ([details](#claude-as-the-reviewer-claude-cli)).
4. Run reviews asynchronously, one at a time, while the main agent works. Pending reviews
   stay silent: no “English: reviewing…” status row or replacement of Pi's footer.
5. Show corrections as soon as the review finishes, even while the main answer is running,
   in a bright-blue widget above the editor (including `/feedback last` recalls). It never
   makes the main agent wait or starts another turn. Warnings wait until the main run settles.
6. Append one JSONL record per successfully completed, valid review, including token usage
   and estimated costs. No-correction results are logged with `corrections: []` but stay silent
   in the UI.

The reviewer is instructed to preserve domain terminology (including "main thread"), meaning,
register, dialect, and valid stylistic choices. Optional suggestions are off by default and,
when enabled, explicitly labeled separately from errors. Feedback is probabilistic: it can
miss a mistake or make an unnecessary suggestion. Nothing changes your original message.

Fenced code is replaced with `[code block]` in the reviewer input, preserving grammatical
context without sending the contents. Markdown blockquotes are removed, and common
acknowledgments, shell/slash commands, and overly long inputs are skipped. Inputs containing
only code and/or URLs are also skipped; inline code and URLs within prose are preserved as
grammatical context and sent to the reviewer, including adjacent punctuation.
The model is instructed not to change that code or those URLs and to ignore non-English text, quoted
examples, pasted documents, and logs. These latter exclusions are best-effort—not a reliable
language detector or sensitive-data filter.

The widget shows only blue corrections and explanations, without a header or message ID.
It clears on the next main run. For multiple inputs in one run, it shows the newest
correction-bearing review; all reviews and their message IDs remain available in the JSONL.
Press **Ctrl+N** to toggle feedback: hide it, then press again to show the latest corrections.
`/feedback clear` hides it too. Neither deletes logs nor cancels reviews. Hidden feedback
stays hidden when the main run finishes; new corrections still appear automatically.
`/feedback last` recalls the latest correction-bearing review from this extension runtime.
History is not replayed/re-reviewed on resume or reload.

Pi also binds Ctrl+N to the session picker's named-only filter. To avoid a shortcut-conflict
warning, merge this remapping into **`~/.pi/agent/keybindings.json`** (or the
`PI_CODING_AGENT_DIR` directory), preserving any other bindings:

```json
{
  "app.session.toggleNamedFilter": "alt+n"
}
```

Run `/reload` after updating the extension and keybindings. Feedback then uses Ctrl+N in the
main editor; the session picker uses Alt+N for its named-only filter. Other extensions or custom bindings using Ctrl+N can still
conflict; `/feedback clear` and `/feedback last` remain available. To undo the filter remapping
on removal, delete the `app.session.toggleNamedFilter` entry.

Automatic review is **TUI-only**, not print/JSON/RPC/SDK runs, to avoid unexpected costs from
headless jobs and subagents. Both regular and fullscreen TUI use Pi's standard widget API.
Outstanding work is cancelled on shutdown, reload, session replacement, tree navigation,
or disabling/changing the reviewer. A maximum of 16 waiting reviews bounds rapid input;
additional messages are skipped with a warning. Reviews have a configurable timeout.

## Commands

| Command | Effect |
|---|---|
| `/feedback` or `/feedback status` | Show enabled state, model, config and log paths |
| `/feedback on` / `/feedback off` | Enable/disable for this runtime; off cancels pending work |
| `/feedback model provider/model-id` | Select another model from Pi's catalog, or `claude-cli/<model>` |
| `/feedback clear` | Clear the widget; does not delete logs or cancel pending work |
| `/feedback last` | Redisplay the most recent corrections in this runtime |
| `/feedback reload` | Reload configuration and cancel pending reviews |

Command changes are temporary: edit the config for persistence across sessions and reloads.
`pi --feedback-disabled` overrides automatic review for the invocation, including `/feedback on`.
A configuration error disables reviews until fixed and reloaded. If the reviewer model is not
in Pi's catalog or has no login, feedback turns off with one warning at startup; after `/login`,
run `/feedback on`. With `claude-cli`, startup only checks that `claude` runs; a missing Claude
login surfaces as a warning after the first review.

## Configuration

Optional file: `~/.pi/agent/corrective-feedback.json`.
Uses `PI_CODING_AGENT_DIR` if set. Set `PI_CORRECTIVE_FEEDBACK_CONFIG` to use a different file.
Missing files use the defaults below; malformed files/unknown keys fail closed.

Copy `config.example.json` to the configuration path and edit it:

```json
{
  "enabled": true,
  "provider": "openai-codex",
  "model": "gpt-6.2-sol",
  "reasoning": "low",
  "includeSuggestions": false,
  "maxInputChars": 12000,
  "maxOutputTokens": 1800,
  "timeoutMs": 60000,
  "logPath": "corrective-feedback/feedback.jsonl"
}
```

Relative log paths resolve beside the config file, not against the working project.
`~` is supported. Model IDs depend on what your Pi/provider account exposes; no silent
fallback occurs. `reasoning` accepts off/minimal/low/medium/high (provider support varies).

### Claude as the reviewer (`claude-cli`)

Set `"provider": "claude-cli"` to review through the official Claude Code CLI with its own
login (your Claude subscription or API key), in both Pi and Claude Code:

```json
{ "provider": "claude-cli", "model": "opus", "reasoning": "low" }
```

Each review runs `claude -p` once, from the system temporary directory, with the prose on stdin.
The reviewer prompt replaces Claude Code's default system prompt; tools, MCP servers, settings
sources (so CLAUDE.md, hooks, and plugins), skills, and session persistence are disabled. The CLI
still adds a short environment block, about 600 input tokens per review. `--bare` is not used
because it accepts only `ANTHROPIC_API_KEY` authentication.

- `model` is passed to `--model`: an alias (`opus`, `sonnet`) or a full model ID.
- `reasoning` maps to `--effort`: off/minimal/low run at `low` (Claude 5.5 models cannot
  disable thinking), medium and high run as named.
- `timeoutMs` and cancellation kill the CLI process. `maxOutputTokens` is not applied.
- `/feedback status` and `/feedback on` only check that `claude --version` runs; a missing
  login surfaces on the first review.
- Logged `usage` holds the CLI's token counts (`tokens`), its API-equivalent cost estimate
  (`costUSD`), and the subscription utilization it reports (`rateLimits`).

`claude` must be on `PATH`; `CORRECTIVE_FEEDBACK_CLAUDE_BIN` overrides the binary. In a
comparison on 75 reviews labeled by `gpt-6.1-sol`, Opus at low effort agreed on 95% of
messages and cost about $0.0055 per review; Sonnet agreed on 92% but missed more errors.

## JSONL and privacy

Default log: `~/.pi/agent/corrective-feedback/feedback.jsonl`.
One line per successfully completed, valid review (including those with no corrections), with a schema version:

```json
{"version":1,"id":"uuid","timestamp":"2026-09-28T00:00:00.000Z","sessionPath":"/path/to/session.jsonl","sessionId":"session-id","userMessageId":"entry-id","provider":"openai-codex","model":"gpt-6.2-sol","corrections":[{"kind":"error","original":"adressing","corrected":"addressing","category":"spelling","explanation":"Use a double d."}],"reviewerMessages":[{"role":"assistant","content":"{\"corrections\":[...]}"}],"usage":{},"durationMs":2000}
```

`reviewerMessages` contains the reviewer's full visible textual response, not reasoning,
provider signatures, or the main agent's response. `responseModel` is included when supplied.
Only relevant excerpts are stored; the full original prompt is not duplicated. The session
path + message ID locate it in Pi's existing session file. In-memory sessions have a null path.
Session files can subsequently be moved/deleted, making that reference unavailable.

New log directories/files use permissions 0700/0600; existing permissions are not changed.
Each record uses one append write to avoid interleaving between local Pi processes. Prefer a
local filesystem: network filesystems may not provide equivalent append semantics. The log
has no automatic rotation or retention policy; back it up or remove records as desired.

**Privacy:** submitted prose is sent to the selected provider separately from the main agent
request. Logs contain your excerpts and corrections, possibly sensitive ones. The reviewer
has no tools but still sees the prose. Use `/feedback off` before sending sensitive text.
There is no secret-detection guarantee. No log data is uploaded for analytics by this extension.

Calls consume provider/subscription quota even when no corrections result. This version does
not add reviewer usage to Pi's main-session totals; JSONL records include the returned token
usage and estimated costs even when no corrections result. Failed, cancelled, or invalid-output
reviews are not logged, so the log is not a complete billing ledger. Provider dollar estimates
are not necessarily additional subscription charges.

## Live statistics dashboard

From this checkout, run:

```sh
./dashboard.sh
# Or: npm run dashboard
```

Then open <http://localhost:8765/> (or pass `--open`). Requires only **Python 3.9+**:
the server and page use the standard library and no third-party packages, and Node.js is
not needed when running `./dashboard.sh` directly.

The page shows **errors per page**, where a page is 1,500 reviewed characters by default,
next to the number of reviewed pages, totals, a table, and a CSV export of the current view.
By default the chart draws two lines: all errors (solid) and errors excluding spelling
(dashed). The chips above the two headline figures show or hide those lines, and the rows of
**Errors by type** beside the chart add or remove a line per error type. Reviewers name
categories freely, so the dashboard folds them into
spelling, grammar, prepositions, articles, punctuation & capitalization, idiom & word choice,
word order, and other; a name that mentions several types counts as the first one it names.
The page opens in dark mode; the sun button in the header switches to light mode.

Controls above the chart set:

- **Range:** the last 7, 30, or 90 days, the last 12 months, or all time.
- **Group by:** day, week (starting on Monday), or month.
- **Source:** All hosts together, or Pi, Claude Code, or Codex alone.
- **Page size:** the number of characters per page.

Settings, including the plotted lines, are kept in the address bar (for example
`?range=30&group=week&page=1000&lines=all,grammar`), so a
view can be bookmarked, and the browser also remembers your last choice. **Reset** restores
the defaults.

The page updates live: the server checks file metadata once per second (`--interval`), parses
only rows appended since the last check, and pushes new aggregate counts to open pages over
Server-Sent Events. Reviews are counted as soon as their transcript row appears. Replaced or
truncated logs are reread from the start.

After upgrading a running dashboard, restart its Python process and refresh the page
to see new sources. The dashboard uses the character counts saved by the Codex hook even in ephemeral sessions.
For Pi and Claude Code, it reads the configured feedback logs, finds each persisted user
message by its ID, and applies a Python equivalent of the extension's prose filter. It makes
no model calls and serves only daily counts (never prompt text). It listens on `127.0.0.1`
by default and refuses requests addressed to other host names. Keep the linked session
transcripts: reviews with missing/unrecoverable text are excluded from both the error count
and character denominator, and the page lists exclusions by reason.

Errors per page = `errors × page size / reviewed characters`, counting Unicode code points
(including spaces/newlines but not the `[code block]` placeholder), including zero-error reviews
and excluding suggestions. The latest period may be incomplete. Dates use the system's local timezone unless you pass `--timezone`.

Optional overrides:

```sh
./dashboard.sh --port 9000 --timezone UTC --open
./dashboard.sh --pi-log /path/to/pi.jsonl --claude-log /path/to/claude.jsonl --codex-log /path/to/codex.jsonl
```

You can also run `/path/to/corrective-feedback/dashboard.sh` from any directory.

## Development and verification

Run commands from the repository root.

```sh
npm ci --ignore-scripts
python3 -m unittest discover -s test -p 'test_dashboard*.py'  # Node-free dashboard tests
npm run check                 # Pi + worker tests and Node type checking
npm run claude:check          # Claude's native validator/test kit; no model calls
python3 test/claude-tui-smoke.py # real Unix Claude TUI, both model paths stubbed
python3 test/claude-tui-smoke.py --real-worker-status # real startup without Node on PATH; no model calls
```

After loading the mod once in an interactive `claude --plugin-dir` session, Claude writes its
version-specific type declarations into ignored `.claude-plugin/types/`. Run
`npm run claude:typecheck` to check the mod against those exact declarations.
`claude:check` stages only the Claude test files, because Claude's recursive test runner cannot
run this repository's existing Node/Pi tests. The TUI smoke uses a generated temporary workspace
and trusts only that workspace; it submits one synthetic prompt, removes its transcript, and
makes no model calls. Real worker status/authentication can be checked without model quota:

```sh
printf '%s' '{"action":"status"}' | node --experimental-strip-types src/claude-worker.ts
```

Tests cover parsing, filtering, private JSONL, source attribution, non-blocking lifecycle,
immediate display, shortcut dismissal/recall, settlement ordering, queued/steering input,
cancellation, timeouts, model selection, errors, exclusion of headless/extension input, and the
`claude-cli` provider (arguments, stdin-only prose, parsing, failures, and routing in both
hosts, using a fake `claude` binary). Tests mock model calls and consume no quota.

Optional live checks (consume a small amount of provider quota):

```sh
npm run smoke                 # Sol: spelling error and preservation of “main thread”
npm run smoke -- gpt-6-luna   # same checks with Luna
npm run smoke -- claude-cli/opus # same checks through the Claude CLI
python3 test/tui-smoke.py     # real Pi regular-mode TUI, widget + JSONL (Unix)
```

The TUI smoke check uses a temporary config/log and an in-memory main session. It runs Pi
with no tools, skills, context files, or other extensions. No test artifacts enter your normal
feedback log. Feedback does not use `sendMessage`, `sendUserMessage`, or `appendEntry`, so
neither correction instructions nor correction text enters the main model's history.

### README animation

The README GIF is a scripted illustration, not a recording of either host. It uses only
synthetic text and makes no model calls or reads of local sessions, credentials, or logs.
It plays the same steps once in Pi and once in Claude Code: a correction appears after the
answer, then Ctrl+N hides and recalls it without changing the draft.

To regenerate it, install Pillow in your Python environment, then run:

```sh
python3 scripts/generate-demo.py
```

The generator uses DejaVu Sans Mono fonts from `/usr/share/fonts/truetype/dejavu` by default;
pass `--font-dir /path/to/fonts` if they are installed elsewhere. The output is `docs/assets/demo.gif`.
