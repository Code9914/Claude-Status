// Which words fit. The terminal and the app both say how many cells the bar
// has (`bodyColumns`); the fullest wording that fits on one row is used.

import type { Ring } from './numbers'

type Rings = { context: Ring; fiveHour: Ring; sevenDay: Ring }
type Buttons = { isBusy: boolean; spare: 'original' | 'rewrite' | undefined }

export type Words = {
  context: string
  /** What stands before a limit's reset time; undefined leaves the time out. */
  resets: string | undefined
  busy: string
  swap: string
  master: string
  gap: number
  ringGap: number
  wraps: boolean
}

function wordings({ spare }: Buttons): Words[] {
  const swap = spare === 'rewrite' ? 'Use rewrite' : 'Original'
  const compact: Words = {
    context: 'ctx',
    resets: ' → ',
    busy: 'Rewriting…',
    swap,
    master: 'Master prompt',
    gap: 2,
    ringGap: 1,
    wraps: false,
  }

  return [
    {
      context: 'Context',
      resets: ' resets ',
      busy: 'Rewriting…',
      swap,
      master: 'Master prompt',
      gap: 3,
      ringGap: 1,
      wraps: false,
    },
    compact,
    { ...compact, resets: undefined },
    {
      ...compact,
      resets: undefined,
      busy: '…',
      swap: spare === 'rewrite' ? 'Rewrite' : 'Undo',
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
export function widthOf(words: Words, rings: Rings, { isBusy, spare }: Buttons): number {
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
  const right = isBusy
    ? words.busy.length + 1 + button('Cancel')
    : (spare === undefined ? 0 : button(words.swap) + 1) + button(words.master)

  return left + 2 + right
}

export function layoutFor(columns: number, rings: Rings, buttons: Buttons): Words {
  const all = wordings(buttons)
  const fit = all.find(words => widthOf(words, rings, buttons) <= columns)

  // Narrower than the shortest wording: a second row, rather than a cut one.
  return fit ?? { ...(all[all.length - 1] as Words), wraps: true }
}
