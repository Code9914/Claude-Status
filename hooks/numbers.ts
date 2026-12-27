// What the bar says, worked out from Claude Code's own figures and nothing
// else. Pure: no call leaves this file.

import type { Limit } from '../types'

const MINUTE = 60_000
const WORKING_BEAT = 5_000

export type Level = 'unknown' | 'normal' | 'high' | 'full'

/**
 * One ring. `percent` is undefined when Claude Code gave no figure; `resets`
 * is when a usage window starts over, absent where nothing says.
 */
export type Ring = { percent: number | undefined; label: string; level: Level; resets?: string }

/** The part of `$.session.usage()` the bar reads. */
export type Figures = {
  context: { percent?: number }
  rateLimits: readonly Limit[]
}

/** "34%", "<1%", "99%" just under full, "?" when there is no figure. */
export function percentLabel(percent: number | undefined): string {
  if (percent === undefined || !Number.isFinite(percent) || percent < 0) {
    return '?'
  }

  if (percent > 0 && percent < 1) {
    return '<1%'
  }

  return percent < 100 ? `${Math.min(99, Math.round(percent))}%` : `${Math.round(percent)}%`
}

function levelOf(percent: number): Level {
  if (percent >= 90) return 'full'

  return percent >= 70 ? 'high' : 'normal'
}

export function ring(percent: number | undefined): Ring {
  const label = percentLabel(percent)

  if (percent === undefined || label === '?') {
    return { percent: undefined, label, level: 'unknown' }
  }

  return { percent, label, level: levelOf(percent) }
}

/**
 * A usage window's ring. A window that has reset since the last reply holds a
 * figure for a period that is over, so it is unknown until the next reply.
 */
export function limitRing(
  limits: Figures['rateLimits'],
  kind: 'five_hour' | 'seven_day',
  now: number,
): Ring {
  const limit = limits.find(one => one.kind === kind)

  if (limit === undefined) {
    return ring(undefined)
  }

  const resetsAt = resetTime(limit.resetsAt)

  if (resetsAt === undefined) {
    return ring(limit.percentUsed)
  }

  return resetsAt <= now
    ? ring(undefined)
    : { ...ring(limit.percentUsed), resets: resetLabel(resetsAt, now) }
}

/** "14:30" today, "Wed 14:30" on another day, by the computer's own clock. */
export function resetLabel(resetsAt: number, now: number): string {
  // To the nearest minute, so that 13:59:59.9 reads 14:00. Both of Date's
  // strings have a fixed form: "Wed Dec 30 2026" and "14:30:00 GMT+0100".
  const at = new Date(Math.round(resetsAt / MINUTE) * MINUTE)
  const day = at.toDateString()
  const time = at.toTimeString().slice(0, 5)

  return day === new Date(now).toDateString() ? time : `${day.slice(0, 3)} ${time}`
}

/**
 * Each window's latest figure, out of several accounts of it: the last reply's
 * and the last reading's. Use only grows while a window lasts, so the later
 * window wins and, within one, the higher figure.
 */
export function latestLimits(accounts: readonly Limit[], now: number): Limit[] {
  const latest = new Map<string, Limit>()

  for (const one of accounts) {
    const held = latest.get(one.kind)

    if ((resetTime(one.resetsAt) ?? Infinity) > now && (held === undefined || isLater(one, held))) {
      latest.set(one.kind, one)
    }
  }

  return [...latest.values()]
}

function isLater(one: Limit, held: Limit): boolean {
  const gap = (resetTime(one.resetsAt) ?? 0) - (resetTime(held.resetsAt) ?? 0)

  return Math.abs(gap) < MINUTE ? one.percentUsed > held.percentUsed : gap > 0
}

function resetTime(resetsAt: string | undefined): number | undefined {
  const at = resetsAt === undefined ? NaN : Date.parse(resetsAt)

  return Number.isNaN(at) ? undefined : at
}

/**
 * How long until the bar could read differently on its own: a window's reset.
 * Undefined when none is known. While a turn runs each request moves the
 * figures, so it looks again sooner.
 */
export function nextLook(figures: Figures, now: number, isWorking: boolean): number | undefined {
  const waits = isWorking ? [WORKING_BEAT] : []

  for (const limit of figures.rateLimits) {
    const at = resetTime(limit.resetsAt)

    if (at !== undefined && at > now) {
      waits.push(at - now)
    }
  }

  // Never past a minute: a computer that slept wakes to a bar soon corrected.
  return waits.length === 0 ? undefined : Math.max(50, Math.min(MINUTE, ...waits))
}
