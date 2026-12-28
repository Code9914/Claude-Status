import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

const NOW = Date.parse('2026-12-27T09:00:00Z')
const MIN = 60_000
const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

const bar = (bodyColumns = 120) =>
  ({
    plugin: 'barre-prompt',
    component: 'AbovePrompt',
    requestId: 'above-prompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns, scroll: { offset: 0, bodyRows: 9 }, view: {} },
  }) as const

type Usage = { startedAt: number; context: { window: number; percent?: number }; rateLimits: { kind: string; percentUsed: number; resetsAt?: string }[] }

const KNOWN: Usage = {
  startedAt: NOW,
  context: { window: 200_000, percent: 34 },
  rateLimits: [
    { kind: 'five_hour', percentUsed: 72.4, resetsAt: '2026-12-27T11:00:00Z' },
    { kind: 'seven_day', percentUsed: 8, resetsAt: '2026-12-30T00:00:00Z' },
  ],
}

type Window = { utilization: number; resets_at: string | null }
type Account = { five_hour: Window; seven_day: Window } | null

/** What the second `claude` prints; `null` is a login that was refused. */
const printed = (account: Account) =>
  `{"type":"system"}\n${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'limits', response: { rate_limits_available: account !== null, rate_limits: account } } })}\n`

/** Claude Code beneath the mod: every model call and every reading is counted. */
function engine(on: On, first: Partial<Usage> = {}, start: { draft?: string; reply?: () => unknown; refuses?: boolean; surfaces?: string[]; stored?: Record<string, unknown> } = {}) {
  const world = {
    usage: { ...KNOWN, ...first } as Usage,
    draft: start.draft ?? 'fix the bug in app.ts',
    asked: [] as { prompt: unknown; system: unknown; model: string }[],
    toasts: [] as string[],
    fills: [] as string[],
    sent: 0,
    canFill: true,
    account: null as Account,
    readings: [] as { argv: readonly string[]; init?: { stdin?: string; env?: Record<string, string> } }[],
    whileWaiting: undefined as (() => unknown) | undefined,
    clock: mock.clock(on, { now: NOW }),
  }

  mock.store(on, start.stored)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: (start.surfaces ?? ['terminal']) as never }))
  on('process.run', (_, e) => {
    world.readings.push(e as never)

    return { value: { exitCode: 0, stdout: printed(world.account), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } as never }
  })
  on('session.usage', () => ({ value: world.usage as never }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    world.toasts.push(String((e as { text?: string }).text))

    return { value: undefined }
  })
  on('prompt.read', () => ({ value: { text: world.draft, cursor: world.draft.length } }))
  on('prompt.fill', (_, e) => {
    if (!world.canFill) return { isFilled: false, refusal: 'dialog' }
    world.fills.push(e.text)
    world.draft = e.text

    return { isFilled: true }
  })
  on('prompt.submit', (_, e) => {
    world.draft = ''
    world.sent += 1

    return { text: e.text }
  })
  on('model.complete', async (_, e) => {
    world.asked.push({ prompt: e.prompt, system: e.system, model: e.model })
    await world.whileWaiting?.()
    if (start.refuses) return { deny: 'model not allowed' } as never

    return { value: (start.reply?.() ?? answer('<prompt>Fix the bug in app.ts, then prove it with a test.</prompt>')) as never }
  })

  return world
}

const spent = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const answer = (text: string) => ({ isAnswered: true, text, usage: spent, model: 'claude-opus-5-5' })
/** Looks again until it holds: a press starts the rewrite and does not wait. */
async function until(holds: () => Promise<boolean>): Promise<boolean> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (await holds()) return true
  }

  return false
}
const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const

describe('the bar', () => {
  for (const surface of SURFACES) {
    test(`shows the three figures on ${surface}`, async ($, on) => {
      const world = engine(on)
      await $.session.start(START)
      const ui = await $.ui.mount({ ...bar(), surface })
      const words = (await ui.findAll({ type: 'Text' })).map(one => one.text).join('|')

      for (const part of ['Context 34%', '5h 72%', '7d 8%']) expect(words).toContain(part)
      expect(words).not.toMatch(/cache|warm|cold/i)
      expect((await ui.findAll({ type: 'Button' })).map(one => one.key)).toEqual(['fresh', 'master'])

      if (surface === 'terminal') {
        expect(words).toContain('◔')
        expect(words).toContain('◕')
      } else {
        const rings = await ui.findAll({ type: 'Svg' })
        expect(rings.map(one => one.props.alt)).toEqual(['Context window: 34% used', '5-hour limit: 72% used', '7-day limit: 8% used'])
      }

      expect(world.asked).toHaveLength(0)
      await ui.unmount()
    })
  }

  test('says when each limit resets, until it has', async ($, on) => {
    const reset = new Date(NOW + 120 * MIN)
    const world = engine(on)
    await $.session.start(START)

    const read = async (surface: (typeof SURFACES)[number], columns?: number) => {
      const ui = await $.ui.mount({ ...bar(columns), surface })
      const words = (await ui.findAll({ type: 'Text' })).map(one => one.text).join('|')
      await ui.unmount()

      return words
    }
    const time = reset.toTimeString().slice(0, 5)

    for (const surface of SURFACES) {
      expect(await read(surface)).toMatch(new RegExp(`5h 72% resets (\\w{3} )?${time}`))
      expect(await read(surface)).toMatch(/7d 8% resets \w{3} \d\d:\d\d/)
      expect(await read(surface, 88)).toMatch(new RegExp(`5h 72% → (\\w{3} )?${time}`))
    }

    await world.clock.advance(120 * MIN)
    expect(await read('desktop')).toMatch(/5h \?(\||$)/)
    expect(await read('desktop')).toContain('7d 8% resets')
    expect(world.asked).toHaveLength(0)
  })

  test('says unknown before the first reply', async ($, on) => {
    engine(on, { context: { window: 200_000 }, rateLimits: [] })
    await $.session.start(START)
    const ui = await $.ui.mount({ ...bar(), surface: 'terminal' })
    const words = (await ui.findAll({ type: 'Text' })).map(one => one.text).join('|')

    for (const part of ['Context ?', '5h ?', '7d ?']) expect(words).toContain(part)
    expect(words).not.toContain('0%')
    expect(words).not.toContain('resets')
    await ui.unmount()
  })

  test('leaves the band to a survey', async ($, on) => {
    engine(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...bar(), props: { ...bar().props, hasSurvey: true }, surface: 'terminal' })

    expect(await ui.find({ key: 'master' })).toBeUndefined()
    await ui.unmount()
  })
})

describe('the reading, with no message sent', () => {
  const account = (five: number, seven: number, reset: string | null = '2026-12-27T11:00:00+00:00'): Account => ({
    five_hour: { utilization: five, resets_at: reset },
    seven_day: { utilization: seven, resets_at: '2026-12-30T00:00:00+00:00' },
  })
  const NONE = { rateLimits: [] }

  const shown = async ($: Parameters<TestBody>[0]) => {
    const ui = await $.ui.mount({ ...bar(), surface: 'desktop' })
    const words = (await ui.findAll({ type: 'Text' })).map(one => one.text).join('|')
    await ui.unmount()

    return words
  }

  test('the limits come at the start, then move every minute, with no model call', async ($, on) => {
    const world = engine(on, NONE)
    world.account = account(12, 40)
    await $.session.start(START)
    await world.clock.settle()
    expect(await shown($)).toMatch(/5h 12% resets .*7d 40% resets/)

    world.account = account(15, 41)
    await world.clock.advance(MIN)
    expect(await shown($)).toMatch(/5h 15% resets .*7d 41% resets/)

    expect(world.readings).toHaveLength(2)
    expect(world.asked).toHaveLength(0)
    expect(world.sent).toBe(0)
  })

  test('a bar already on screen is redrawn', async ($, on) => {
    const world = engine(on, NONE)
    world.account = account(12, 40)
    await $.session.start(START)
    await world.clock.settle()
    const ui = await $.ui.mount({ ...bar(), surface: 'desktop' })
    world.account = account(15, 41)
    await world.clock.advance(MIN)

    expect(await until(async () => (await ui.find({ type: 'Text', text: /^5h 15%/ })) !== undefined)).toBe(true)
    await ui.unmount()
  })

  test('a window that starts over goes to its new figure', async ($, on) => {
    const world = engine(on)
    world.account = account(90, 8, '2026-12-27T09:00:30+00:00')
    await $.session.start(START)
    await world.clock.settle()
    world.account = account(0, 9, '2026-12-27T14:00:30+00:00')
    world.usage = { ...world.usage, rateLimits: [{ kind: 'five_hour', percentUsed: 90, resetsAt: '2026-12-27T09:00:30Z' }] }
    await world.clock.advance(MIN)

    expect(await shown($)).toMatch(/5h 0% resets/)
  })

  test('a reading that fails leaves the figures of the last reply', async ($, on) => {
    const world = engine(on)
    await $.session.start(START)
    await world.clock.advance(3 * MIN)

    expect(world.readings).toHaveLength(4)
    expect(await shown($)).toMatch(/5h 72% resets .*7d 8% resets/)
    expect(world.toasts).toEqual([])
  })

  test('nothing is asked where nothing draws the bar', async ($, on) => {
    const world = engine(on, NONE, { surfaces: [] })
    await $.session.start(START)
    await world.clock.advance(3 * MIN)

    expect(world.readings).toHaveLength(0)
  })

  test("another conversation's reading is used while it is fresh", async ($, on) => {
    const stored = { reading: { at: NOW - 20_000, limits: [{ kind: 'five_hour', percentUsed: 33, resetsAt: '2026-12-27T11:00:00Z' }] } }
    const world = engine(on, NONE, { stored })
    world.account = account(34, 40)
    await $.session.start(START)
    await world.clock.settle()
    expect(world.readings).toHaveLength(0)
    expect(await shown($)).toContain('5h 33%')

    await world.clock.advance(MIN)
    expect(world.readings).toHaveLength(1)
    expect(await shown($)).toContain('5h 34%')
  })

  test('the reader loads no mod, asks no model, and uses its own login', async ($, on) => {
    const world = engine(on)
    await $.session.start(START)
    await world.clock.settle()
    const { argv, init } = world.readings[0]!

    expect(argv).toContain('--safe-mode')
    expect(JSON.parse(init?.stdin ?? '').request).toEqual({ subtype: 'get_usage', skip_behaviors: true })
    expect(init?.env).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: '', CLAUDE_CODE_SDK_HAS_OAUTH_REFRESH: '' })
  })
})

describe('Master prompt', () => {
  for (const surface of ['terminal', 'desktop'] as const) {
    test(`on ${surface}: one press, one call; the rewrite is in the box and nothing is sent`, async ($, on) => {
      const world = engine(on)
      await $.session.start(START)
      const ui = await $.ui.mount({ ...bar(), surface })
      await ui.press({ key: 'master' })

      expect(world.asked).toHaveLength(1)
      expect(world.asked[0]?.model).toBe('claude-opus-5-5')
      expect(String(world.asked[0]?.prompt)).toContain('fix the bug in app.ts')
      expect(world.draft).toBe('Fix the bug in app.ts, then prove it with a test.')
      expect(world.sent).toBe(0)

      await ui.press({ key: 'swap' })
      expect(world.draft).toBe('fix the bug in app.ts')
      await ui.press({ key: 'swap' })
      expect(world.draft).toBe('Fix the bug in app.ts, then prove it with a test.')
      expect(world.asked).toHaveLength(1)
      await ui.unmount()
    })
  }

  test('Cancel during the wait leaves the draft as it was, with no message', async ($, on) => {
    const world = engine(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...bar(), surface: 'desktop' })
    let reply = () => {}
    world.whileWaiting = () => new Promise<void>(done => (reply = done))
    const pressed = ui.press({ key: 'master' })

    await until(async () => (await ui.find({ key: 'cancel' })) !== undefined)
    expect(await ui.find({ key: 'master' })).toBeUndefined()
    const cancelled = ui.press({ key: 'cancel' })
    reply()
    await Promise.all([pressed, cancelled])

    expect(world.asked).toHaveLength(1)
    expect(world.draft).toBe('fix the bug in app.ts')
    expect(world.fills).toEqual([])
    expect(world.toasts).toEqual([])
    expect(await until(async () => (await ui.find({ key: 'master' })) !== undefined)).toBe(true)
    await ui.unmount()
  })

  test('an empty draft asks nothing', async ($, on) => {
    const world = engine(on, {}, { draft: '  \n' })
    await $.session.start(START)
    const ui = await $.ui.mount({ ...bar(), surface: 'desktop' })
    await ui.press({ key: 'master' })

    expect(world.asked).toHaveLength(0)
    expect(world.fills).toEqual([])
    expect(world.toasts[0]).toContain('No draft')
    await ui.unmount()
  })

  test('two presses at once make one call', async ($, on) => {
    const world = engine(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...bar(), surface: 'terminal' })
    await Promise.all([ui.press({ key: 'master' }), ui.press({ key: 'master' })])

    expect(world.asked).toHaveLength(1)
    expect(world.fills).toHaveLength(1)
    await ui.unmount()
  })

  const failures = {
    'an API error': { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: spent },
    'a time out': { isAnswered: false, reason: 'aborted', usage: spent },
    'an empty reply': { isAnswered: false, reason: 'empty-reply', usage: spent },
    'a reply cut short': answer('<prompt>Fix the b'),
  }

  for (const [name, reply] of Object.entries(failures)) {
    test(`${name} leaves the draft as it was`, async ($, on) => {
      const world = engine(on, {}, { reply: () => reply })
      await $.session.start(START)
      const ui = await $.ui.mount({ ...bar(), surface: 'desktop' })
      await ui.press({ key: 'master' })

      expect(world.draft).toBe('fix the bug in app.ts')
      expect(world.fills).toEqual([])
      expect(world.toasts[0]).toContain('unchanged')
      expect(await ui.find({ key: 'master' })).toBeDefined()
      expect(await ui.find({ key: 'swap' })).toBeUndefined()
      await ui.unmount()
    })
  }

  test('a refused call leaves the draft as it was', async ($, on) => {
    const world = engine(on, {}, { refuses: true })
    await $.session.start(START)
    const ui = await $.ui.mount({ ...bar(), surface: 'desktop' })
    await ui.press({ key: 'master' })

    expect(world.fills).toEqual([])
    expect(world.toasts[0]).toContain('unchanged')
    expect(await ui.find({ key: 'master' })).toBeDefined()
    await ui.unmount()
  })

  test('typing during the wait is never written over', async ($, on) => {
    const world = engine(on)
    world.whileWaiting = () => (world.draft = 'fix the bug in app.ts and the typo')
    await $.session.start(START)
    const ui = await $.ui.mount({ ...bar(), surface: 'desktop' })
    await ui.press({ key: 'master' })

    expect(world.fills).toEqual([])
    expect(world.draft).toBe('fix the bug in app.ts and the typo')
    expect((await ui.find({ key: 'swap' }))?.text).toBe('Use rewrite')

    await ui.press({ key: 'swap' })
    expect(world.draft).toBe('Fix the bug in app.ts, then prove it with a test.')
    await ui.press({ key: 'swap' })
    expect(world.draft).toBe('fix the bug in app.ts and the typo')
    await ui.unmount()
  })

  test('a box that takes nothing keeps the draft and offers the rewrite', async ($, on) => {
    const world = engine(on)
    world.canFill = false
    await $.session.start(START)
    const ui = await $.ui.mount({ ...bar(), surface: 'terminal' })
    await ui.press({ key: 'master' })

    expect(world.draft).toBe('fix the bug in app.ts')
    expect(await ui.find({ key: 'swap' })).toBeDefined()
    await ui.unmount()
  })

  test('sending the prompt puts the kept draft away', async ($, on) => {
    engine(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...bar(), surface: 'terminal' })
    await ui.press({ key: 'master' })
    expect(await ui.find({ key: 'swap' })).toBeDefined()
    await $.prompt.submit({ text: 'x', origin: { kind: 'composer' } } as never)

    expect(await ui.find({ key: 'swap' })).toBeUndefined()
    await ui.unmount()
  })

  test('a second rewrite still leads back to the first draft', async ($, on) => {
    const world = engine(on)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...bar(), surface: 'terminal' })
    await ui.press({ key: 'master' })
    await ui.press({ key: 'master' })
    await ui.press({ key: 'swap' })

    expect(world.asked).toHaveLength(2)
    expect(world.draft).toBe('fix the bug in app.ts')
    await ui.unmount()
  })
})
