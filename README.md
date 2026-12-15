# Corrective feedback

Since we are deep into the sci-fi journey of talking to computers in natural
language, why not learn a few tricks along the way? This plugin spawns a
subagent to correct your English without polluting the main conversation:

![A spelling correction appears in Pi and Claude Code after the agent answers; Ctrl+N hides and recalls it.](docs/assets/demo.gif)

It also logs every review to JSONL files, so you can plot your mistakes and
train your own flashy neural network.

## Quick start

Just send `https://github.com/rlschuller/corrective-feedback` to your agent and
ask it to adapt the project to your setup.

**[Use Codex without Pi](docs/guide.md#use-in-codex)** with Node.js 22.19+ and your
Codex login. Add the [blue footer](docs/guide.md#blue-feedback-in-the-codex-terminal)
to see corrections while you type. Set
`"enabled": false` in `~/.codex/corrective-feedback.json` to pause reviews.

You can also use Pi or the Claude CLI to review your English. If you are using OpenAI models via Pi, I
recommend using GPT Sol 6.2 or better. In my tests, Luna is not good enough
yet. On the Anthropic side, I recommend Opus 5.5 or better.

## Use in Pi and Claude Code

Reviews are on by default; suggestions are off. When the reviewer spots an
error, the correction appears above the input field as blue text. If no
corrections appear, either your setup is broken or you made no mistakes.

| Command | Action |
|---|---|
| `/feedback` | Show status and configuration paths |
| `/feedback off` / `/feedback on` | Disable / enable reviews |
| `/feedback clear` / `/feedback last` | Hide / recall corrections |
| `/feedback model provider/id` | Change the reviewer for this session |
| `/feedback reload` | Reload configuration |

**Ctrl+N** hides or recalls feedback without changing your draft (needs a one-time setup).

## Privacy and cost

Obligatory warning, since my agents are **very** worried about it:

Please turn off feedback (`/feedback off` in Pi or Claude Code, or the setting above in Codex) before sending messages with
sensitive information. Your messages are sent to whichever service you chose
for corrections. Naturally, these subagent corrections will consume tokens.
Additionally, the log feature stores every review locally.

PS: Now even the humans will understand how the log feature works, right, Claude?

## More

- [Full guide](docs/guide.md): installation, configuration, and commands.
- [Development and tests](docs/guide.md#development-and-verification).
- [Live local statistics dashboard](docs/guide.md#live-statistics-dashboard).
