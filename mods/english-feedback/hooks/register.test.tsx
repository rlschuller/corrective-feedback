import { expect, mock, test } from 'claude-code/testing'

import { parseReview, prepareText } from './review'

const BAND = {
  plugin: 'english-feedback',
  component: 'AbovePrompt',
  requestId: 'band',
  viewport: { columns: 100, rows: 30, isFullscreen: false },
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 8, bodyColumns: 98, scroll: { offset: 0, bodyRows: 8 }, view: {} },
} as const

const TEXT = 'Please fix the adress parser in backgroud.'
const REPLY = JSON.stringify({
  corrections: [
    { kind: 'error', original: 'adress', corrected: 'address', category: 'spelling', explanation: 'Double d.' },
  ],
})

test('the filter skips commands, code-only and trivial prompts', async () => {
  expect(prepareText('/clear', 12000)).toBeUndefined()
  expect(prepareText('ok', 12000)).toBeUndefined()
  expect(prepareText('`ls -la`', 12000)).toBeUndefined()
  expect(prepareText('push to `dev` now', 12000)).toBe('push to `dev` now')
})

test('the parser rejects an excerpt that is not in the prompt', async () => {
  expect(parseReview(REPLY, TEXT, false)).toHaveLength(1)
  expect(() => parseReview(REPLY, 'something else', false)).toThrow()
})

test('a typed prompt is reviewed, drawn and logged', async ($, on) => {
  const clock = mock.clock(on)
  mock.env(on, { HOME: '/home/me' })
  mock.session(on)
  const asked: unknown[] = []
  const written: { argv: readonly string[]; stdin?: string }[] = []
  on('command.register', () => ({ value: { command: 'english' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'session-1' }))
  on('session.info', () => ({ value: { transcriptPath: '/t/session-1.jsonl' } as never }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('model.complete', (_, e) => {
    asked.push(e)
    return {
      value: {
        isAnswered: true,
        text: REPLY,
        usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    }
  })
  on('process.run', (_, e) => {
    written.push({ argv: e.argv, stdin: e.init?.stdin })
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const origin = { kind: 'composer' } as const
  await $.prompt.submit({ text: TEXT, wait: false, origin })
  await $.session.append({
    door: 'prompt',
    uuid: 'row-1',
    origin,
    message: { type: 'user', role: 'user', content: [{ type: 'text', text: TEXT }] },
  })
  await clock.settle()

  expect(asked).toHaveLength(1)
  expect(asked[0]).toMatchObject({ model: 'opus', effort: 'low', prompt: JSON.stringify(TEXT) })
  expect(written).toHaveLength(1)
  expect(written[0]?.argv.at(-1)).toBe('/home/me/.claude/english-feedback/feedback.jsonl')
  const record = JSON.parse(written[0]?.stdin ?? '{}')
  expect(record).toMatchObject({
    version: 1,
    host: 'claude-code',
    sessionId: 'session-1',
    sessionPath: '/t/session-1.jsonl',
    model: 'opus',
    corrections: [{ original: 'adress', corrected: 'address' }],
  })
  expect(record.userMessageId).toBe('row-1')

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /adress/ }))?.text).toBe('Correction: “adress” → “address”')
  await ui.press({ key: 'feedback-toggle' })
  expect(await ui.find({ type: 'Text', text: /adress/ })).toBeUndefined()
  await ui.press({ key: 'feedback-toggle' })
  expect(await ui.find({ type: 'Text', text: /adress/ })).toBeDefined()
  await ui.unmount()
})

test('a reply that cites text you did not write is discarded and recorded', async ($, on) => {
  const clock = mock.clock(on)
  mock.env(on, { HOME: '/home/me' })
  mock.session(on)
  const written: { path?: string; stdin?: string }[] = []
  on('command.register', () => ({ value: { command: 'english' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'session-1' }))
  on('ui.log', () => ({ value: undefined }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('model.complete', () => ({
    value: {
      isAnswered: true,
      text: REPLY.replace('adress', 'adresss'),
      usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  }))
  on('process.run', (_, e) => {
    written.push({ path: e.argv.at(-1), stdin: e.init?.stdin })
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const origin = { kind: 'composer' } as const
  await $.prompt.submit({ text: TEXT, wait: false, origin })
  await $.session.append({
    door: 'prompt',
    uuid: 'row-2',
    origin,
    message: { type: 'user', role: 'user', content: [{ type: 'text', text: TEXT }] },
  })
  await clock.settle()

  expect(written).toHaveLength(1)
  expect(written[0]?.path).toBe('/home/me/.claude/english-feedback/feedback.jsonl.errors')
  expect(JSON.parse(written[0]?.stdin ?? '{}')).toMatchObject({
    userMessageId: 'row-2',
    reason: 'Reviewer cited an excerpt absent from the input',
  })
})

test('a headless session is never reviewed', async ($, on) => {
  mock.clock(on)
  let asked = 0
  on('command.register', () => ({ value: { command: 'english' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('model.complete', () => {
    asked += 1
    return { value: { isAnswered: false, reason: 'empty-reply' } as never }
  })

  await $.session.start({ cwd: '/', surface: null, isInteractive: false })
  await $.prompt.submit({ text: TEXT, wait: false, origin: { kind: 'composer' } })
  expect(asked).toBe(0)
})
