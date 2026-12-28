// Which words fit. The terminal and the app both say how many cells the bar
// has (`bodyColumns`); the fullest wording that fits on one row is used.

import type { Doing } from '../types'
import type { Ring } from './numbers'

type Rings = { context: Ring; fiveHour: Ring; sevenDay: Ring }
/** `next`: what the button beside Master prompt does, where there is one. */
type Buttons = { doing: Doing; spare: 'original' | 'rewrite' | undefined; next: 'fresh' | 'resume' | undefined }

export type Words = {
  context: string
  /** What stands before a limit's reset time; undefined leaves the time out. */
  resets: string | undefined
  busy: string
  swap: string
  next: string
  master: string
  gap: number
  ringGap: number
  wraps: boolean
}

const BUSY = { confirm: 'Clear and restart?', rewrite: 'Rewriting…', summary: 'Summing up…', restart: 'Restarting…' } as const

function wordings({ doing, spare, next }: Buttons): Words[] {
  const compact: Words = {
    context: 'ctx',
    resets: ' → ',
    busy: doing === null ? '' : BUSY[doing],
    swap: spare === 'rewrite' ? 'Use rewrite' : 'Original',
    next: next === 'resume' ? 'Resume' : 'Fresh start',
    master: 'Master prompt',
    gap: 2,
    ringGap: 1,
    wraps: false,
  }
  const short = next === 'resume' ? 'Resume' : 'Fresh'

  return [
    { ...compact, context: 'Context', resets: ' resets ', gap: 3 },
    compact,
    { ...compact, next: short },
    { ...compact, next: short, resets: undefined },
    {
      ...compact,
      resets: undefined,
      busy: doing === 'confirm' ? 'Clear?' : '…',
      swap: spare === 'rewrite' ? 'Rewrite' : 'Undo',
      next: short,
      master: 'Master',
      gap: 1,
      ringGap: 0,
    },
  ]
}

/** What follows a ring's figure: " resets 14:30", or nothing. */
export function resetText(words: Words, { resets }: Ring): string {
  return words.resets === undefined || resets === undefined ? '' : words.resets + resets
}

/** Cells the bar takes on one row; a button is `[ label ]`. */
export function widthOf(words: Words, rings: Rings, { doing, spare, next }: Buttons): number {
  const figures = [
    [words.context, rings.context],
    ['5h', rings.fiveHour],
    ['7d', rings.sevenDay],
  ] as const
  const left =
    figures.reduce(
      (sum, [name, one]) =>
        sum + 1 + words.ringGap + name.length + 1 + one.label.length + resetText(words, one).length,
      0,
    ) +
    2 * words.gap
  const button = (label: string) => label.length + 4
  const beside = { confirm: ['No', 'Yes'], rewrite: ['Cancel'], summary: ['Cancel'], restart: [] }
  const right =
    doing === null
      ? (spare === undefined ? 0 : button(words.swap) + 1) +
        (next === undefined ? 0 : button(words.next) + 1) +
        button(words.master)
      : beside[doing].reduce((sum, label) => sum + 1 + button(label), words.busy.length)

  return left + 2 + right
}

export function layoutFor(columns: number, rings: Rings, buttons: Buttons): Words {
  const all = wordings(buttons)
  const fit = all.find(words => widthOf(words, rings, buttons) <= columns)

  // Narrower than the shortest wording: a second row, rather than a cut one.
  return fit ?? { ...(all[all.length - 1] as Words), wraps: true }
}
