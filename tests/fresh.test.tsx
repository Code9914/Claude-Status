import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

import { handoffOf, keyOf, KEPT, leftBehind, messageOf, SETTLED } from '../hooks/handoff'
import type { Handoff } from '../types'

const NOW = Date.parse('2026-12-27T09:00:00Z')
const START = { cwd: '/work', surface: 'terminal', isInteractive: true } as const
const SUMMARY = 'Goal: the double jump.\nNever use red.'
const spent = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const answer = (text: string) => ({ isAnswered: true, text, usage: spent, model: 'claude-opus-5-5' })
const bar = {
  plugin: 'barre-prompt',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  surface: 'desktop',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 140, scroll: { offset: 0, bodyRows: 9 }, view: {} },
} as const
const left = (over: Partial<Handoff> = {}): Handoff => ({ from: 'old', cwd: '/work', at: NOW - 5 * 60_000, text: messageOf(SUMMARY, ''), state: 'waiting', ...over })

type Start = { reply?: unknown; percent?: number; held?: Handoff[]; clears?: boolean; submits?: 'ok' | 'drops' | 'throws'; stores?: boolean; draft?: string }

/** Claude Code beneath the mod: what happened, in the order it happened. */
function engine(on: On, start: Start = {}) {
  const world = {
    id: 'one',
    percent: 'percent' in start ? start.percent : 60,
    draft: start.draft ?? '',
    steps: [] as string[],
    sent: [] as { text: string; asUser?: boolean }[],
    toasts: [] as string[],
    store: new Map<string, unknown>((start.held ?? []).map(one => [keyOf(one.from), one])),
    storedAtClear: undefined as unknown,
    whileWaiting: undefined as (() => unknown) | undefined,
    clock: mock.clock(on, { now: NOW }),
  }

  on('store.get', (_, e) => ({ value: world.store.get(e.key) as never }))
  on('store.set', (_, e) => {
    if (start.stores === false && e.key.startsWith('handoff:')) throw new Error('disk full')
    world.store.set(e.key, e.value)

    return { value: undefined as never }
  })
  on('store.delete', (_, e) => {
    world.store.delete(e.key)

    return { value: undefined as never }
  })
  on('store.keys', () => ({ value: [...world.store.keys()] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: ['desktop'] as never }))
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } as never }))
  on('session.usage', () => ({ value: { startedAt: NOW, context: { window: 200_000, percent: world.percent }, rateLimits: [] } as never }))
  on('session.id', () => ({ value: world.id }))
  on('session.cwd', () => ({ value: '/work' }))
  on('session.info', () => ({ value: { transcriptPath: `/log/${world.id}.jsonl` } as never }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    world.toasts.push(String((e as { text?: string }).text))

    return { value: undefined }
  })
  on('prompt.read', () => ({ value: { text: world.draft, cursor: 0 } }))
  on('prompt.fill', (_, e) => {
    world.draft = e.text

    return { isFilled: true }
  })
  on('model.fork', async () => {
    world.steps.push('summary')
    await world.whileWaiting?.()

    return { value: (start.reply ?? answer(`<handoff>${SUMMARY}</handoff>`)) as never }
  })
  on('command.run', (_, e) => {
    world.steps.push(e.command)
    world.storedAtClear = world.store.get(keyOf('one'))
    if (start.clears === false) throw new Error('refused')
    world.id = 'two'
    world.percent = undefined

    return { text: '' }
  })
  on('prompt.submit', (_, e) => {
    if (e.origin.kind !== 'plugin') return { text: e.text }
    world.steps.push('send')
    if (start.submits === 'throws') throw new Error('closed')
    if (start.submits === 'drops') return { drop: 'a hook said no' }
    world.sent.push({ text: e.text })

    return { text: e.text }
  })

  return world
}

const tick = async (holds: () => unknown) => {
  for (let tries = 0; tries < 300 && !(await holds()); tries += 1) await Promise.resolve()

  return Boolean(await holds())
}
const turn = { text: 'x', turnId: 't' } as never
const ended = (reason: string) => ({ text: '', turnId: 't', reason }) as never

describe('Fresh start', () => {
  test('one press: summary, stored, clear, then sent to the empty conversation', async ($, on) => {
    const world = engine(on)
    await $.session.start(START)
    const ui = await $.ui.mount(bar)
    await ui.press({ key: 'fresh' })
    await ui.press({ key: 'yes' })

    expect(await tick(() => world.sent.length === 1)).toBe(true)
    expect(world.steps).toEqual(['summary', 'clear', 'send'])
    expect((world.storedAtClear as Handoff).text).toContain(SUMMARY)
    expect(world.sent[0]?.text).toContain(SUMMARY)
    expect(world.sent[0]?.text).toContain('/log/one.jsonl')
    expect(world.toasts).toEqual([])

    // Kept until the new conversation has answered, then let go.
    expect(await tick(() => (world.store.get(keyOf('one')) as Handoff)?.state === 'sent')).toBe(true)
    expect(await ui.find({ key: 'resume' })).toBeUndefined()
    await $.turn.start(turn)
    await $.turn.complete(ended('answer'))
    expect(world.store.has(keyOf('one'))).toBe(false)
    await ui.unmount()
  })

  const useless = {
    'an API error': { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: spent },
    'a conversation just reopened': { isAnswered: false, reason: 'nothing-to-fork' },
    'a summary cut short': answer('<handoff>Goal: the dou'),
    'an empty summary': answer('<handoff> </handoff>'),
  }

  for (const [name, reply] of Object.entries(useless)) {
    test(`${name} clears nothing`, async ($, on) => {
      const world = engine(on, { reply })
      await $.session.start(START)
      const ui = await $.ui.mount(bar)
      await ui.press({ key: 'fresh' })
      await ui.press({ key: 'yes' })

      expect(await tick(() => world.toasts.length === 1)).toBe(true)
      expect(world.toasts[0]).toContain('Nothing was cleared')
      expect(world.steps).toEqual(['summary'])
      expect(await tick(async () => (await ui.find({ key: 'fresh' })) !== undefined)).toBe(true)
      await ui.unmount()
    })
  }

  test('a summary that cannot be stored clears nothing', async ($, on) => {
    const world = engine(on, { stores: false })
    await $.session.start(START)
    const ui = await $.ui.mount(bar)
    await ui.press({ key: 'fresh' })
    await ui.press({ key: 'yes' })

    expect(await tick(() => world.toasts.length === 1)).toBe(true)
    expect(world.toasts[0]).toContain('Nothing was cleared')
    expect(world.steps).toEqual(['summary'])
    await ui.unmount()
  })

  test('Cancel during the summary clears nothing and says nothing', async ($, on) => {
    const world = engine(on)
    let reply = () => {}
    world.whileWaiting = () => new Promise<void>(done => (reply = done))
    await $.session.start(START)
    const ui = await $.ui.mount(bar)
    await ui.press({ key: 'fresh' })
    await ui.press({ key: 'yes' })
    expect(await tick(async () => (await ui.find({ key: 'cancel' })) !== undefined)).toBe(true)
    await ui.press({ key: 'cancel' })

    // At once, though the summary is still being written.
    expect(await tick(async () => (await ui.find({ key: 'fresh' })) !== undefined)).toBe(true)
    reply()
    await world.clock.settle()
    expect(world.steps).toEqual(['summary'])
    expect(world.store.has(keyOf('one'))).toBe(false)
    expect(world.toasts).toEqual([])
    await ui.unmount()
  })

  test('a message sent during the summary calls it off', async ($, on) => {
    const world = engine(on)
    world.whileWaiting = () => $.prompt.submit({ text: 'wait, one more thing', origin: { kind: 'composer' } } as never)
    await $.session.start(START)
    const ui = await $.ui.mount(bar)
    await ui.press({ key: 'fresh' })
    await ui.press({ key: 'yes' })
    await tick(async () => (await ui.find({ key: 'fresh' })) !== undefined)

    expect(world.steps).toEqual(['summary'])
    await ui.unmount()
  })

  test('while Claude works, it waits for the person to press again', async ($, on) => {
    const world = engine(on)
    await $.session.start(START)
    await $.turn.start(turn)
    const ui = await $.ui.mount(bar)
    await ui.press({ key: 'fresh' })

    expect(await tick(() => world.toasts.length === 1)).toBe(true)
    expect(world.toasts[0]).toContain('still working')
    expect(world.steps).toEqual([])
    await ui.unmount()
  })

  test('two presses on Yes at once clear once', async ($, on) => {
    const world = engine(on)
    await $.session.start(START)
    const ui = await $.ui.mount(bar)
    await ui.press({ key: 'fresh' })
    await Promise.all([ui.press({ key: 'yes' }), ui.press({ key: 'yes' })])
    await tick(() => world.sent.length > 0)
    await world.clock.settle()

    expect(world.steps).toEqual(['summary', 'clear', 'send'])
    await ui.unmount()
  })

  test('a clear that is refused leaves everything as it was', async ($, on) => {
    const world = engine(on, { clears: false })
    await $.session.start(START)
    const ui = await $.ui.mount(bar)
    await ui.press({ key: 'fresh' })
    await ui.press({ key: 'yes' })

    expect(await tick(() => world.toasts.length === 1)).toBe(true)
    expect(world.toasts[0]).toContain('It is as it was')
    expect(world.steps).toEqual(['summary', 'clear'])
    expect(world.store.has(keyOf('one'))).toBe(false)
    await ui.unmount()
  })

  for (const submits of ['drops', 'throws'] as const) {
    test(`a message that ${submits} leaves the summary one press away`, async ($, on) => {
      const world = engine(on, { submits })
      await $.session.start(START)
      const ui = await $.ui.mount(bar)
      await ui.press({ key: 'fresh' })
      await ui.press({ key: 'yes' })

      expect(await tick(() => world.toasts.length === 1)).toBe(true)
      expect(world.toasts[0]).toContain('safe')
      expect(await tick(async () => (await ui.find({ key: 'resume' })) !== undefined)).toBe(true)
      await ui.press({ key: 'resume' })
      expect(world.draft).toContain(SUMMARY)

      await $.prompt.submit({ text: world.draft, origin: { kind: 'composer' } } as never)
      await $.turn.start(turn)
      await $.turn.complete(ended('answer'))
      expect(world.store.has(keyOf('one'))).toBe(false)
      await ui.unmount()
    })
  }

  test('an answer that never comes brings the summary back', async ($, on) => {
    const world = engine(on)
    await $.session.start(START)
    const ui = await $.ui.mount(bar)
    await ui.press({ key: 'fresh' })
    await ui.press({ key: 'yes' })
    await tick(() => (world.store.get(keyOf('one')) as Handoff)?.state === 'sent')
    await $.turn.start(turn)
    await $.turn.complete(ended('error'))

    expect((world.store.get(keyOf('one')) as Handoff).state).toBe('failed')
    expect(await tick(async () => (await ui.find({ key: 'resume' })) !== undefined)).toBe(true)
    await ui.unmount()
  })
})

describe('the question', () => {
  const asked = async ($: Parameters<TestBody>[0]) => {
    await $.session.start(START)
    const ui = await $.ui.mount(bar)
    await ui.press({ key: 'fresh' })
    const keys = async () => (await ui.findAll({ type: 'Button' })).map(one => one.key)

    return { ui, keys }
  }

  test('a press on Fresh start does nothing yet; Yes is last, away from it', async ($, on) => {
    const world = engine(on)
    const { ui, keys } = await asked($)
    await world.clock.settle()

    expect(await keys()).toEqual(['no', 'yes'])
    expect((await ui.findAll({ type: 'Text' })).map(one => one.text)).toContain('Clear and restart?')
    expect(world.steps).toEqual([])
    await ui.unmount()
  })

  test('No, or no answer, puts the bar back and costs nothing', async ($, on) => {
    const world = engine(on)
    const { ui, keys } = await asked($)
    await ui.press({ key: 'no' })
    expect(await keys()).toEqual(['fresh', 'master'])

    await ui.press({ key: 'fresh' })
    expect(await keys()).toEqual(['no', 'yes'])
    await world.clock.advance(15_000)
    expect(await tick(async () => (await keys()).includes('fresh'))).toBe(true)
    expect(world.steps).toEqual([])
    await ui.unmount()
  })

  test('a message sent instead takes the question away', async ($, on) => {
    const world = engine(on)
    const { ui, keys } = await asked($)
    await $.prompt.submit({ text: 'go on', origin: { kind: 'composer' } } as never)

    expect(await keys()).toEqual(['fresh', 'master'])
    expect(world.steps).toEqual([])
    await ui.unmount()
  })

  test('work that starts under the question is left alone', async ($, on) => {
    const world = engine(on)
    const { ui, keys } = await asked($)
    await $.turn.start(turn)
    await ui.press({ key: 'yes' })

    expect(await tick(() => world.toasts.length === 1)).toBe(true)
    expect(world.steps).toEqual([])
    expect(await keys()).toEqual(['fresh', 'master'])
    await ui.unmount()
  })

  test('the time out of the question does not stop a summary under way', async ($, on) => {
    const world = engine(on)
    let reply = () => {}
    world.whileWaiting = () => new Promise<void>(done => (reply = done))
    const { ui, keys } = await asked($)
    await ui.press({ key: 'yes' })
    await tick(() => world.steps.length === 1)
    await world.clock.advance(20_000)
    expect(await keys()).toEqual(['cancel'])
    reply()

    expect(await tick(() => world.sent.length === 1)).toBe(true)
    expect(world.steps).toEqual(['summary', 'clear', 'send'])
    await ui.unmount()
  })
})

describe('a summary left behind', () => {
  const offered = async ($: Parameters<TestBody>[0]) => {
    await $.session.start(START)
    const ui = await $.ui.mount(bar)
    const isOffered = await tick(async () => (await ui.find({ key: 'resume' })) !== undefined)

    return { ui, isOffered }
  }

  test('is offered after a crash, and keeps what is typed', async ($, on) => {
    const world = engine(on, { percent: undefined, held: [left()], draft: 'my own words' })
    const { ui, isOffered } = await offered($)
    expect(isOffered).toBe(true)
    await ui.press({ key: 'resume' })
    await ui.press({ key: 'resume' })

    expect(world.draft).toBe(`${messageOf(SUMMARY, '')}\n\nmy own words`)
    expect(world.steps).toEqual([])
    await ui.unmount()
  })

  test('is not offered in a conversation under way', async ($, on) => {
    engine(on, { held: [left()] })
    const { ui, isOffered } = await offered($)
    expect(isOffered).toBe(false)
    expect(await ui.find({ key: 'fresh' })).toBeDefined()
    await ui.unmount()
  })

  test('is not used twice', async ($, on) => {
    const world = engine(on, { percent: undefined, held: [left()] })
    const { ui } = await offered($)
    world.store.set(keyOf('old'), left({ state: 'sent' }))
    await ui.press({ key: 'resume' })

    expect(world.draft).toBe('')
    expect(world.toasts[0]).toContain('already')
    await ui.unmount()
  })

  test('which one, and for how long', async () => {
    expect(leftBehind([left({ at: NOW - 3 * SETTLED }), left({ from: 'later', at: NOW - 2 * SETTLED })], '/work', NOW)?.from).toBe('later')
    for (const other of [left({ cwd: '/other' }), left({ state: 'sent' }), left({ at: NOW - 1_000 }), left({ at: NOW - KEPT - 1 })]) {
      expect(leftBehind([other], '/work', NOW)).toBeUndefined()
    }
  })

  test('an old one is thrown away', async ($, on) => {
    const world = engine(on, { percent: undefined, held: [left({ at: NOW - KEPT - 1 })] })
    const { ui, isOffered } = await offered($)
    expect(isOffered).toBe(false)
    expect(world.store.size).toBe(0)
    await ui.unmount()
  })
})

test('the message says where to look for what the summary left out', async () => {
  expect(messageOf(SUMMARY, '/log/one.jsonl')).toMatch(/\/log\/one\.jsonl[\s\S]*before you tell me that something was not said/)
  expect(messageOf(SUMMARY, '')).not.toContain('JSON lines')
})

test('only a whole summary counts', async () => {
  expect(handoffOf('Sure.\n<handoff>\nDo it.\n</handoff>')).toBe('Do it.')
  for (const reply of ['', 'Do it.', '<handoff>Do', '<handoff>\n</handoff>']) expect(handoffOf(reply)).toBeUndefined()
})
