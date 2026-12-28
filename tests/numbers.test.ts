import { describe, expect, test } from 'claude-code/testing'

import { layoutFor, resetText, widthOf } from '../hooks/layout'
import { latestLimits, limitRing, nextLook, percentLabel, resetLabel, ring } from '../hooks/numbers'
import { limitsIn } from '../hooks/reading'
import { droppedNames, jobOf, MAX_DRAFT, rewriteOf } from '../hooks/rewrite'
import { ringGlyph, ringSvg } from '../hooks/ring'

const MIN = 60_000
const NOW = Date.parse('2026-12-27T09:00:00Z')

describe('percentages', () => {
  test('rounds, and never says empty or full before it is', async () => {
    expect(percentLabel(0)).toBe('0%')
    expect(percentLabel(0.4)).toBe('<1%')
    expect(percentLabel(23.5)).toBe('24%')
    expect(percentLabel(99.6)).toBe('99%')
    expect(percentLabel(100)).toBe('100%')
    expect(percentLabel(112)).toBe('112%')
  })

  test('a missing figure is unknown, never 0%', async () => {
    for (const none of [undefined, NaN, -1]) {
      expect(ring(none)).toEqual({ percent: undefined, label: '?', level: 'unknown' })
    }

    expect(ring(0)).toEqual({ percent: 0, label: '0%', level: 'normal' })
  })

  test('color changes at 70 and 90', async () => {
    expect([69.9, 70, 89.9, 90, 100].map(one => ring(one).level)).toEqual(['normal', 'high', 'high', 'full', 'full'])
  })

  test('each limit is read by its own name', async () => {
    const limits = [
      { kind: 'seven_day', percentUsed: 8, resetsAt: '2026-12-30T00:00:00Z' },
      { kind: 'five_hour', percentUsed: 52, resetsAt: '2026-12-27T11:00:00Z' },
      { kind: 'spend_limit', percentUsed: 77 },
    ]

    expect(limitRing(limits, 'five_hour', NOW).label).toBe('52%')
    expect(limitRing(limits, 'seven_day', NOW).label).toBe('8%')
    expect(limitRing([], 'five_hour', NOW).label).toBe('?')
    expect(limitRing([limits[2]!], 'seven_day', NOW).label).toBe('?')
  })

  test('a window that has reset since is unknown', async () => {
    const limits = [{ kind: 'five_hour', percentUsed: 80, resetsAt: '2026-12-27T09:00:00Z' }]

    expect(limitRing(limits, 'five_hour', NOW - 1).label).toBe('80%')
    expect(limitRing(limits, 'five_hour', NOW).label).toBe('?')
  })
})

describe('the reset time', () => {
  // Built from local parts, so these hold in any time zone.
  const at = (day: number, hours: number, minutes = 0, seconds = 0) => new Date(2026, 11, day, hours, minutes, seconds).getTime()

  test('the time alone today, with its day otherwise', async () => {
    expect(resetLabel(at(27, 14, 30), at(27, 13))).toBe('14:30')
    expect(resetLabel(at(27, 9, 5), at(27, 8))).toBe('09:05')
    expect(resetLabel(at(28, 0), at(27, 23, 59))).toBe('Mon 00:00')
    expect(resetLabel(at(28, 0, 30), at(28, 0))).toBe('00:30')
    expect(resetLabel(at(30, 14, 30), at(27, 13))).toBe('Wed 14:30')
    // Seven days on is the same weekday: the day tells it from today.
    expect(resetLabel(at(34, 13), at(27, 13))).toBe('Sun 13:00')
  })

  test('to the nearest minute', async () => {
    expect(resetLabel(at(27, 13, 59, 59) + 900, at(27, 13))).toBe('14:00')
    expect(resetLabel(at(27, 14) + 400, at(27, 13))).toBe('14:00')
    expect(resetLabel(at(27, 23, 59, 59) + 900, at(27, 23))).toBe('Mon 00:00')
  })

  test('only for a window that is still open and says when it ends', async () => {
    const limit = { kind: 'five_hour', percentUsed: 80 }
    const ending = { ...limit, resetsAt: new Date(at(27, 14, 30)).toISOString() }

    expect(limitRing([ending], 'five_hour', at(27, 13)).resets).toBe('14:30')
    expect(limitRing([ending], 'five_hour', at(27, 14, 30)).resets).toBeUndefined()
    expect(limitRing([limit], 'five_hour', at(27, 13))).toEqual(ring(80))
    expect(limitRing([{ ...limit, resetsAt: 'soon' }], 'five_hour', at(27, 13))).toEqual(ring(80))
    expect(limitRing([], 'five_hour', at(27, 13)).resets).toBeUndefined()
  })
})

describe('several accounts of the limits', () => {
  const five = (percentUsed: number, resetsAt?: string) => ({ kind: 'five_hour', percentUsed, ...(resetsAt && { resetsAt }) })
  const [OVER, SOON, LATER] = ['2026-12-27T08:59:00Z', '2026-12-27T11:00:00Z', '2026-12-27T16:00:00Z']

  test('the higher figure of one window, whichever came first', async () => {
    expect(latestLimits([five(40, SOON), five(42, SOON)], NOW)).toEqual([five(42, SOON)])
    expect(latestLimits([five(42, SOON), five(40, SOON)], NOW)).toEqual([five(42, SOON)])
    // The same moment, written to another fraction of a second.
    expect(latestLimits([five(42, SOON), five(40, '2026-12-27T11:00:00.400+00:00')], NOW)).toEqual([five(42, SOON)])
  })

  test('the later window, and never one that is over', async () => {
    expect(latestLimits([five(90, SOON), five(3, LATER)], NOW)).toEqual([five(3, LATER)])
    expect(latestLimits([five(90, OVER), five(0)], NOW)).toEqual([five(0)])
    expect(latestLimits([five(90, OVER)], NOW)).toEqual([])
    expect(latestLimits([], NOW)).toEqual([])
  })

  test('each window by itself', async () => {
    const seven = { kind: 'seven_day', percentUsed: 8, resetsAt: LATER }

    expect(latestLimits([five(40, SOON), seven, five(41, SOON)], NOW)).toEqual([five(41, SOON), seven])
  })
})

describe("the reader's answer", () => {
  const line = (rate_limits: unknown) => `{"type":"system"}\n${JSON.stringify({ type: 'control_response', response: { response: { rate_limits } } })}\n`

  test('takes the two windows and nothing else', async () => {
    const told = {
      five_hour: { utilization: 67, resets_at: '2026-12-27T12:30:00+00:00' },
      seven_day: { utilization: 0, resets_at: null },
      seven_day_opus: null,
      extra_usage: { utilization: 5 },
    }

    expect(limitsIn(line(told))).toEqual([
      { kind: 'five_hour', percentUsed: 67, resetsAt: '2026-12-27T12:30:00+00:00' },
      { kind: 'seven_day', percentUsed: 0 },
    ])
  })

  test('no figure is no answer, never 0%', async () => {
    for (const none of ['', 'command not found', '{"type":"control_response"', line(null), line({}), line({ five_hour: { utilization: null } })]) {
      expect(limitsIn(none)).toBeUndefined()
    }
  })
})

describe('the next look', () => {
  test('at a reset, within a minute, and not at all when none is known', async () => {
    const reset = (resetsAt: string) => ({ context: {}, rateLimits: [{ kind: 'five_hour', percentUsed: 1, resetsAt }] })

    expect(nextLook(reset('2026-12-27T09:00:20Z'), NOW, false)).toBe(20_000)
    expect(nextLook(reset('2026-12-27T11:00:00Z'), NOW, false)).toBe(MIN)
    expect(nextLook(reset('2026-12-27T11:00:00Z'), NOW, true)).toBe(5_000)
    expect(nextLook({ context: {}, rateLimits: [] }, NOW, false)).toBeUndefined()
  })
})

describe('the rings', () => {
  test('one character for the terminal', async () => {
    const glyphs = [undefined, 0, 0.5, 25, 34, 50, 75, 99, 100].map(one => ringGlyph(ring(one)))

    expect(glyphs.join('')).toBe('◌○◔◔◔◑◕◕●')
  })

  test('a drawn arc for the app, none when unknown or empty', async () => {
    expect(ringSvg(ring(50))).toContain('stroke-dasharray="23.56 47.12"')
    expect(ringSvg(ring(100))).toContain('stroke-dasharray="47.12 47.12"')
    expect(ringSvg(ring(0))).not.toContain('dasharray')
    expect(ringSvg(ring(undefined))).toContain('stroke-dasharray="2.2 3.69"')
  })
})

describe('the wording fits the width', () => {
  const rings = {
    context: ring(100),
    fiveHour: { ...ring(100), resets: 'Mon 00:30' },
    sevenDay: { ...ring(100), resets: 'Wed 14:30' },
  }

  test('never wider than the bar, down to the shortest wording', async () => {
    for (const buttons of [
      { doing: null, spare: undefined, next: undefined },
      { doing: null, spare: undefined, next: 'fresh' },
      { doing: null, spare: 'original', next: 'fresh' },
      { doing: null, spare: 'rewrite', next: 'resume' },
      { doing: 'confirm', spare: undefined, next: 'fresh' },
      { doing: 'rewrite', spare: undefined, next: 'fresh' },
      { doing: 'summary', spare: 'original', next: 'fresh' },
      { doing: 'restart', spare: undefined, next: undefined },
    ] as const) {
      for (let columns = 20; columns <= 200; columns += 1) {
        const words = layoutFor(columns, rings, buttons)

        expect(words.wraps || widthOf(words, rings, buttons) <= columns).toBe(true)
      }
    }
  })

  test('the reset time shortens, then goes, before any figure does', async () => {
    const usual = {
      context: ring(34),
      fiveHour: { ...ring(72), resets: '14:30' },
      sevenDay: { ...ring(8), resets: 'Wed 01:00' },
    }
    const shown = (columns: number) => {
      const words = layoutFor(columns, usual, { doing: null, spare: undefined, next: 'fresh' })

      return [resetText(words, usual.fiveHour), resetText(words, usual.sevenDay), words.wraps]
    }

    expect(shown(120)).toEqual([' resets 14:30', ' resets Wed 01:00', false])
    expect(shown(80)).toEqual([' → 14:30', ' → Wed 01:00', false])
    expect(shown(60)).toEqual(['', '', false])
  })
})

describe('the draft', () => {
  test('nothing to rewrite', async () => {
    for (const draft of ['', '  \n ', '/compact', '/compact  ', '! ls', 'x'.repeat(MAX_DRAFT + 1)]) {
      expect('refusal' in jobOf(draft)).toBe(true)
    }
  })

  test('a leading command is set aside and comes back as typed', async () => {
    const job = jobOf('/loop 5m check the deploy')

    expect(job).toEqual({ command: '/loop ', body: '5m check the deploy' })
    expect(rewriteOf(job as { command: string; body: string }, '<prompt>5m check it well</prompt>')).toBe('/loop 5m check it well')
    expect(jobOf('/etc/hosts looks wrong')).toEqual({ command: '', body: '/etc/hosts looks wrong' })
  })

  test('only a whole reply counts', async () => {
    const job = { command: '', body: 'fix it' }

    expect(rewriteOf(job, 'Here you go:\n<prompt>\nFix it well.\n</prompt>')).toBe('Fix it well.')
    expect(rewriteOf(job, '<prompt>Fix it w')).toBeUndefined()
    expect(rewriteOf(job, '<prompt> </prompt>')).toBeUndefined()
    expect(rewriteOf(job, 'Fix it well.')).toBeUndefined()
  })

  test('an attachment the model forgot is put back', async () => {
    const job = { command: '', body: 'look at [Image #1] and [Pasted text #2 +30 lines]' }

    expect(rewriteOf(job, '<prompt>Study [Image #1].</prompt>')).toBe('Study [Image #1].\n[Pasted text #2 +30 lines]')
  })

  test('names a file, command or link the rewrite lost', async () => {
    const draft = 'corrige Assets/Scripts/Joueur.cs et `npm test`, puis --watch, @notes.md et/ou https://a.b/c.'

    expect(droppedNames(draft, draft)).toEqual([])
    expect(droppedNames(draft, 'corrige `npm test` avec --watch').sort()).toEqual(['@notes.md', 'Assets/Scripts/Joueur.cs', 'https://a.b/c'])
    expect(droppedNames('fini et/ou non. Ensuite, etc.', 'x')).toEqual([])
  })
})
