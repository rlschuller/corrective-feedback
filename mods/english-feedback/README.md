# english-feedback

A Claude Code mod that reviews the English of every prompt you type, outside the
main conversation. Each prompt goes to one separate, tool-less model call (Opus
at low effort by default) made through the session's own login; corrections
appear in blue above the prompt, and every review is appended to a JSONL log.
The main agent never sees the corrections and never waits for them.

A variant of the `corrective-feedback` mod at the root of this repository: the
same reviewer prompt, prose filter, reply parser and log schema, without the
Node worker and the Pi runtime. It needs nothing but Claude Code, so it also
installs straight from GitHub:

```sh
claude plugin install english-feedback --marketplace rlschuller/corrective-feedback
```

## Use

| Command | Effect |
|---|---|
| `/english` | Show state, model and log path |
| `/english off` / `/english on` | Disable / enable reviews for this session |
| `/english clear` / `/english last` | Hide / recall the latest corrections |
| `/english toggle` | Hide if shown, recall if hidden |
| `/english model sonnet` | Change the reviewer for this session |

Defaults (model, effort, suggestions, log path) are the mod's options in `/config`.

Only prompts typed in an interactive terminal or desktop session are reviewed.
Slash and shell commands, fenced code, blockquotes, trivial acknowledgments and
prompts over 12,000 characters are skipped before any request is made.

## Log

`~/.claude/english-feedback/feedback.jsonl`, one line per completed review,
including reviews with no corrections. Records use this repository's schema (version 1,
`host: "claude-code"`), so its dashboard can plot them:

```sh
./dashboard.sh --claude-log ~/.claude/english-feedback/feedback.jsonl
```

A review that produced nothing (a timeout, an invalid reply) goes to
`feedback.jsonl.errors` with the reason and the reviewer's raw reply.

## Privacy and cost

Every reviewed prompt is sent a second time to the model and counts toward the
session's usage. The log keeps the corrected excerpts, not the whole prompt.
Run `/english off` before typing something sensitive.

## Optional: Ctrl+N

To hide and recall corrections with Ctrl+N, add to `~/.claude/keybindings.json`:

```json
{
  "bindings": [
    { "context": "Global", "bindings": { "ctrl+n": "confirm:previousField" } },
    { "context": "Footer", "bindings": { "ctrl+n": null } }
  ]
}
```

## Tests

```sh
claude plugin validate .
claude plugin test .
```
