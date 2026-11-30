// English feedback: each prompt you type is reviewed by a separate, tool-less
// model call ($.model.complete), outside the main conversation. Corrections are
// drawn above the prompt and every review is appended to a JSONL log.
//
// Capture and display follow the corrective-feedback mod in hooks/register.ts;
// the reviewer here is the session's own API client, so there is no Node
// worker, no Pi runtime and no daemon.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, ModelEffort, Register } from 'claude-code'

import type { Correction } from './review'
import { feedbackLines, parseReview, prepareText, reviewPrompt, safeLine } from './review'

const MAX_INPUT_CHARS = 12000
const MAX_OUTPUT_TOKENS = 1800
const TIMEOUT_MS = 60000
const MAX_WAITING = 16

const shown = atom({ plugin: 'english-feedback', key: 'shown' } as const, [])
const last = atom({ plugin: 'english-feedback', key: 'last' } as const, [])

interface Job { text: string; userMessageId: string }
interface Input { raw: string; isAccepted: boolean; job?: Job }

let includeSuggestions = false
let effort: ModelEffort = 'low'
let model = 'opus'
let logFile = '~/.claude/english-feedback/feedback.jsonl'
let isEnabled = true
let isInteractive = false
let isSettled = true
let epoch = 0
let pending: Input[] = []
let queue: Job[] = []
let isPumping = false
let failure: string | undefined
let stop = new AbortController()

async function logPath($: EngineInterface): Promise<string> {
  const path = logFile
  const home = (await $.env.get('HOME')) ?? ''
  return path === '~' ? home : path.startsWith('~/') ? home + path.slice(1) : path
}

/** Drops queued and running reviews; the band is cleared, the recall kept. */
async function reset($: EngineInterface): Promise<void> {
  epoch++
  pending = []
  queue = []
  isPumping = false
  failure = undefined
  stop.abort()
  stop = new AbortController()
  await update($, shown, () => [])
}

function warn($: EngineInterface): void {
  if (failure && isSettled) {
    $.ui.log('English feedback: ' + safeLine(failure))
    failure = undefined
  }
}

/** One `>>` write of one line: sessions appending at once cannot interleave records. */
async function appendRecord($: EngineInterface, record: unknown, suffix = ''): Promise<void> {
  const result = await $.process.run(
    ['/bin/sh', '-c', 'umask 077 && mkdir -p "$(dirname "$1")" && cat >> "$1"', 'sh', (await logPath($)) + suffix],
    { stdin: JSON.stringify(record) + '\n', timeoutMs: 10000 },
  )
  if (result.exitCode !== 0) throw new Error('log write failed')
}

/**
 * A review that produced nothing is kept in a file of its own, `<log>.errors`,
 * so the main log stays one valid review per line and a miss can be diagnosed.
 */
async function recordFailure($: EngineInterface, job: Job, reason: string, raw?: string): Promise<void> {
  failure = reason
  await appendRecord($, {
    timestamp: new Date(await $.clock.now()).toISOString(),
    sessionId: await $.session.id(),
    userMessageId: job.userMessageId,
    model,
    reason,
    ...(raw === undefined ? {} : { reviewerReply: raw }),
  }, '.errors').catch(() => {})
}

async function review($: EngineInterface, job: Job, generation: number): Promise<void> {
  const startedAt = await $.clock.now()
  const reply = await $.model.complete({
    model,
    system: reviewPrompt(includeSuggestions),
    prompt: JSON.stringify(job.text),
    effort,
    maxTokens: MAX_OUTPUT_TOKENS,
    timeoutMs: TIMEOUT_MS,
  }, { signal: stop.signal })
  if (epoch !== generation) return
  if (!reply.isAnswered) {
    await recordFailure($, job, reply.reason === 'aborted' ? 'Review timed out' : `Reviewer gave no answer (${reply.reason})`)
    return
  }
  let corrections: Correction[]
  try {
    corrections = parseReview(reply.text, job.text, includeSuggestions)
  } catch (error) {
    await recordFailure($, job, error instanceof Error ? error.message : 'Invalid reviewer reply', reply.text)
    return
  }
  const lines = feedbackLines(corrections)
  if (lines.length) {
    await update($, last, () => lines)
    await update($, shown, () => lines)
  }
  const finishedAt = await $.clock.now()
  const info = await $.session.info()
  try {
    // Same record as src/log.ts (version 1), so the dashboard reads this file.
    await appendRecord($, {
      version: 1,
      host: 'claude-code',
      id: crypto.randomUUID(),
      timestamp: new Date(finishedAt).toISOString(),
      sessionPath: info.transcriptPath || null,
      sessionId: await $.session.id(),
      userMessageId: job.userMessageId,
      provider: 'claude-code',
      model,
      corrections,
      reviewerMessages: [{ role: 'assistant', content: reply.text }],
      usage: { tokens: reply.usage },
      durationMs: finishedAt - startedAt,
    })
  } catch {
    // Never lose valid corrections because the log could not be written.
    failure = 'Could not write the feedback log'
  }
}

/** Reviews run one at a time, off the hook that queued them. */
function pump($: EngineInterface): void {
  if (isPumping || !queue.length || !isEnabled) return
  isPumping = true
  const generation = epoch
  const job = queue.shift()!
  $.clock.after(0, async () => {
    if (epoch !== generation) return
    try {
      await review($, job, generation)
    } catch (error) {
      if (epoch === generation) failure = error instanceof Error ? error.message : 'Review failed'
    } finally {
      if (epoch === generation) {
        isPumping = false
        warn($)
        pump($)
      }
    }
  })
}

/** A prompt is reviewed only once BOTH its acceptance and its stored row are known. */
function enqueue($: EngineInterface, input: Input): void {
  if (!input.isAccepted || !input.job || !isInteractive || !isEnabled) return
  const job = input.job
  input.job = undefined
  if (queue.length >= MAX_WAITING) {
    failure = 'Review queue is full; this message was skipped'
    warn($)
  } else {
    queue.push(job)
    pump($)
  }
}

async function toggle($: EngineInterface): Promise<void> {
  const recall = await read($, last)
  await update($, shown, lines => (lines.length ? [] : recall))
}

export const register: Register = (on, options) => {
  includeSuggestions = options.suggestions === true
  effort = (['low', 'medium', 'high'].includes(String(options.effort)) ? options.effort : 'low') as ModelEffort
  model = String(options.model || 'opus')
  logFile = String(options.log_path || logFile)

  on('session.start', async ($, e, next) => {
    // Headless runs, SDK hosts and the VS Code panel are never reviewed.
    isInteractive = e.isInteractive && (e.surface === 'terminal' || e.surface === 'desktop')
    isSettled = true
    await $.command.register({
      name: 'english',
      description: 'Private English feedback: status | on | off | toggle | clear | last | model <id>',
      immediate: true,
    })
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    await reset($)
    await update($, last, () => [])
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    const isTyped = e.origin.kind === 'composer' || e.origin.kind === 'bridge'
    if (!isInteractive || !isEnabled || !isTyped || !prepareText(e.text, MAX_INPUT_CHARS)) return next(e)
    const generation = epoch
    const input: Input = { raw: e.text, isAccepted: false }
    pending.push(input)
    if (pending.length > 32) pending.shift()
    const result = await next(e)
    if (epoch === generation) {
      if (result.drop || result.text !== input.raw) {
        // Blocked or rewritten by another hook: not what the person wrote.
        pending = pending.filter(item => item !== input)
        input.job = undefined
      } else {
        input.isAccepted = true
        enqueue($, input)
      }
    }
    return result
  })

  on('session.append', { door: 'prompt' }, async ($, e, next) => {
    const generation = epoch
    const textOf = (content: readonly { type: string; text?: string }[]) =>
      content.filter(part => part.type === 'text').map(part => part.text ?? '').join('\n')
    const isTyped = e.origin.kind === 'composer' || e.origin.kind === 'bridge'
    const raw = textOf(e.message.content)
    const input = !e.agentId && !e.message.isMeta && e.message.type === 'user' && isTyped
      ? pending.find(item => item.raw === raw)
      : undefined
    if (input) pending = pending.filter(item => item !== input)
    const result = await next(e)
    if (input && epoch === generation && result.message && result.uuid) {
      // A transformed or unmatched row is skipped, never attributed to another prompt.
      if (textOf(result.message.content) === input.raw) {
        const text = prepareText(input.raw, MAX_INPUT_CHARS)
        if (text) {
          input.job = { text, userMessageId: result.uuid }
          enqueue($, input)
        }
      }
    }
    return result
  })

  on('turn.start', async ($, e, next) => {
    if (!('agentId' in e && e.agentId)) {
      isSettled = false
      await update($, shown, () => [])
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (!e.agentId) {
      isSettled = true
      warn($)
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const lines = await read($, shown)
    const hasKeyboard = isInteractive && e.surface === 'terminal'
    if (e.props.hasSurvey || (!lines.length && !hasKeyboard)) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {await next(e)}
        {/* A mod cannot name its own keybinding action: an optional Ctrl+N binding
            reaches this zero-height button through an otherwise unbound engine action. */}
        {hasKeyboard && (
          <Box height={0}>
            <Button
              key="feedback-toggle"
              label="Toggle English feedback"
              plain
              action="confirm:previousField"
              onPress={() => toggle($)}
            />
          </Box>
        )}
        {lines.map(line => (
          <Text color="#5599ff">{line}</Text>
        ))}
      </Box>
    )
  })

  // Every branch answers {}: a command's text would enter the main conversation.
  on('command.run', { command: 'english' }, async ($, e) => {
    const [command = 'status', value, ...extra] = e.args.trim().split(/\s+/).filter(Boolean)
    if (command === 'toggle') {
      await toggle($)
      return {}
    }
    if (command === 'clear') {
      await update($, shown, () => [])
      return {}
    }
    if (command === 'last') {
      const recall = await read($, last)
      await update($, shown, () => recall)
      if (!recall.length) $.ui.log('No corrections in this session yet')
      return {}
    }
    if (command === 'off') {
      await reset($)
      isEnabled = false
    } else if (command === 'on') {
      isEnabled = true
    } else if (command === 'model') {
      if (!value || extra.length) {
        $.ui.log('Use /english model <alias or id>, for example /english model sonnet')
        return {}
      }
      await reset($)
      model = value
    } else if (command !== 'status') {
      $.ui.log('Usage: /english status|on|off|toggle|clear|last|model <id>')
      return {}
    }
    $.ui.log([
      `English feedback: ${isEnabled ? 'on' : 'off'} · ${model} · effort ${effort}${includeSuggestions ? ' · suggestions' : ''}`,
      'Log: ' + (await logPath($)),
      isInteractive
        ? 'on/off/model last until this session ends; /config holds the defaults.'
        : 'This session is not interactive, so prompts are not reviewed.',
    ].map(safeLine).join('\n'))
    return {}
  })
}
