import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Spare } from '../types'
import { latestLimits, limitRing, nextLook, ring } from './numbers'
import type { Figures, Ring } from './numbers'
import { EVERY, readLimits } from './reading'
import { droppedNames, jobOf, requestFor, rewriteOf, SYSTEM, tokensFor } from './rewrite'
import { ringGlyph, ringSvg } from './ring'
import { layoutFor, resetText } from './layout'

const isBusy = atom({ plugin: 'barre-prompt', key: 'isBusy' } as const, false)
const spare = atom({ plugin: 'barre-prompt', key: 'spare' } as const, null)
const reading = atom({ plugin: 'barre-prompt', key: 'reading' } as const, null)

const INK = { unknown: 'inactive', normal: 'success', high: 'warning', full: 'error' } as const
const REWRITE_TIMEOUT = 120_000
const SENT_FROM_THIS_BOX = new Set(['composer', 'sdk', 'unclassified'])

// The call in flight. Set before anything is awaited, so a second press
// while the first is still reading the box finds it.
let running: AbortController | undefined
let isWorking = false
let timer: Timer | undefined
let looks = 0
let reader: Timer | undefined
let isAsking = false

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    // A reload may have cut a rewrite short: its button must come back.
    await update($, isBusy, () => false)
    await look($)
    reader?.cancel()
    reader = $.clock.every(EVERY, () => void refresh($))
    void refresh($)

    return started
  })

  // The app joins once the session has started: its bar need not wait a minute.
  on('session.attach', async ($, e, next) => {
    const attached = await next(e)
    void refresh($)

    return attached
  })

  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      await update($, spare, () => null)
      await look($)
    }

    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await look($)

    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      isWorking = true
      await look($)
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      isWorking = false
      await look($)
    }

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    // The draft has left the box: a rewrite of it has nowhere to go.
    if (SENT_FROM_THIS_BOX.has(e.origin.kind)) {
      running?.abort()
      await update($, spare, () => null)
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    const [figures, now, busy, held] = await Promise.all([
      figuresOf($),
      $.clock.now(),
      read($, isBusy),
      read($, spare),
    ])
    const { Box, Button, Text } = $.ui.resolve(e)
    const rings = {
      context: ring(figures.context.percent),
      fiveHour: limitRing(figures.rateLimits, 'five_hour', now),
      sevenDay: limitRing(figures.rateLimits, 'seven_day', now),
    }
    const words = layoutFor(e.props.bodyColumns, rings, { isBusy: busy, spare: held?.kind })

    const drawn = (one: Ring, name: string, alt: string) => (
      <Box gap={words.ringGap} alignItems="center" flexShrink={0}>
        {picture(one, alt)}
        <Text wrap="truncate-end">
          <Text dimColor>{name} </Text>
          <Text tabular color={one.level === 'normal' ? undefined : INK[one.level]}>
            {one.label}
          </Text>
          <Text dimColor>{resetText(words, one)}</Text>
        </Text>
      </Box>
    )

    function picture(one: Ring, alt: string) {
      if (e.surface === 'terminal') {
        return <Text color={INK[one.level]}>{ringGlyph(one)}</Text>
      }

      const { Svg } = $.ui.resolve(e)

      return <Svg source={ringSvg(one)} alt={`${alt}: ${one.label === '?' ? 'unknown' : `${one.label} used`}`} width={16} height={16} />
    }

    return (
      <Box
        width="100%"
        flexWrap={words.wraps ? 'wrap' : 'nowrap'}
        columnGap={2}
        justifyContent="space-between"
        alignItems="center"
      >
        <Box columnGap={words.gap} flexWrap={words.wraps ? 'wrap' : 'nowrap'} alignItems="center">
          {drawn(rings.context, words.context, 'Context window')}
          {drawn(rings.fiveHour, '5h', '5-hour limit')}
          {drawn(rings.sevenDay, '7d', '7-day limit')}
        </Box>
        <Box gap={1} alignItems="center" flexShrink={0}>
          {busy && <Text dimColor>{words.busy}</Text>}
          {busy && <Button key="cancel" label="Cancel" hotkey="c" onPress={() => running?.abort()} />}
          {!busy && held !== null && (
            <Button key="swap" label={words.swap} hotkey="o" onPress={() => swap($)} />
          )}
          {!busy && <Button key="master" label={words.master} hotkey="m" autoFocus onPress={() => void master($)} />}
        </Box>
      </Box>
    )
  })
}

/** This conversation's own figures, with the account's limits as last known. */
async function figuresOf($: EngineInterface): Promise<Figures> {
  const [{ context, rateLimits }, last, now] = await Promise.all([
    $.session.usage(),
    read($, reading),
    $.clock.now(),
  ])

  return { context, rateLimits: latestLimits([...rateLimits, ...(last?.limits ?? [])], now) }
}

/**
 * Asks for the account's limits and shows them, conversation or not. Where
 * nothing draws the bar, as in a script's `claude -p`, there is nobody to ask
 * for. A question that fails leaves the bar as it was, until the next one.
 */
async function refresh($: EngineInterface): Promise<void> {
  if (isAsking) {
    return
  }

  isAsking = true

  try {
    if ((await $.session.surfaces()).length > 0) {
      const latest = await readLimits($)

      if (latest !== undefined) {
        await update($, reading, () => latest)
        await look($)
      }
    }
  } catch {
  } finally {
    isAsking = false
  }
}

/** Redraws the bar, then sleeps until its figures could next change. */
async function look($: EngineInterface): Promise<void> {
  const turn = ++looks
  timer?.cancel()
  $.ui.invalidate('ui.render')

  const [figures, now] = await Promise.all([figuresOf($), $.clock.now()])
  const wait = nextLook(figures, now, isWorking)

  if (turn === looks && wait !== undefined) {
    timer = $.clock.after(wait, () => look($))
  }
}

/**
 * Reads the draft, asks once, puts the rewrite in the box. The press starts it
 * and does not wait: a press may take ten seconds, a rewrite often takes more.
 * It answers for its own failures, so nothing is left to the press.
 */
async function master($: EngineInterface): Promise<void> {
  if (running !== undefined) {
    return
  }

  const stop = new AbortController()
  running = stop

  try {
    const { text: draft } = await $.prompt.read()
    const job = jobOf(draft)

    if ('refusal' in job) {
      $.ui.toast(job.refusal)

      return
    }

    await update($, isBusy, () => true)

    const reply = await $.model.complete(
      {
        model: await $.session.model(),
        system: SYSTEM,
        prompt: requestFor(job.body),
        maxTokens: tokensFor(job.body),
        effort: 'medium',
        timeoutMs: REWRITE_TIMEOUT,
      },
      { signal: stop.signal },
    )

    if (stop.signal.aborted) {
      return
    }

    const rewrite = reply.isAnswered ? rewriteOf(job, reply.text) : undefined

    if (rewrite === undefined) {
      $.ui.toast(`Master prompt didn't get a rewrite (${whyNot(reply)}). Your draft is unchanged.`, {
        timeoutMs: 8_000,
      })

      return
    }

    await deliver($, draft, rewrite)
  } catch {
    if (!stop.signal.aborted) {
      $.ui.toast("Master prompt didn't work this time. Your draft is unchanged.", { timeoutMs: 8_000 })
    }
  } finally {
    running = undefined
    await update($, isBusy, () => false).catch(() => undefined)
  }
}

/** Puts the other version in the box and keeps the one that was there. */
async function swap($: EngineInterface): Promise<void> {
  const held = await read($, spare)

  if (held === null || running !== undefined) {
    return
  }

  const { text: current } = await $.prompt.read()
  const { isFilled } = await $.prompt.fill({ text: held.text })

  if (!isFilled) {
    $.ui.toast("The prompt box couldn't take the text just now. Try again.")

    return
  }

  await update($, spare, () => ({
    kind: held.kind === 'original' ? 'rewrite' : 'original',
    text: current,
    inBox: held.text,
  }))
}

/** Puts the rewrite in the box, unless the person has typed there since. */
async function deliver($: EngineInterface, draft: string, rewrite: string): Promise<void> {
  const { text: current } = await $.prompt.read()

  if (current !== draft) {
    await update($, spare, () => ({ kind: 'rewrite', text: rewrite, inBox: current }))
    $.ui.toast('You changed the draft, so it was left alone. Press Use rewrite to swap it in.', {
      timeoutMs: 8_000,
    })

    return
  }

  const { isFilled } = await $.prompt.fill({ text: rewrite })

  if (!isFilled) {
    await update($, spare, () => ({ kind: 'rewrite', text: rewrite, inBox: draft }))
    $.ui.toast("The prompt box couldn't take the rewrite. Press Use rewrite to try again.", {
      timeoutMs: 8_000,
    })

    return
  }

  // Rewriting an untouched rewrite keeps the person's own first draft.
  await update($, spare, (held): Spare =>
    held?.kind === 'original' && held.inBox === draft
      ? { ...held, inBox: rewrite }
      : { kind: 'original', text: draft, inBox: rewrite },
  )

  const dropped = droppedNames(draft, rewrite)

  if (dropped.length > 0) {
    $.ui.toast(`Check before you send: the rewrite no longer says ${dropped.slice(0, 3).join(', ')}.`, {
      timeoutMs: 10_000,
    })
  }
}

type Reply = Awaited<ReturnType<EngineInterface['model']['complete']>>

function whyNot(reply: Reply): string {
  if (reply.isAnswered) return 'the reply was cut short'
  if (reply.reason === 'aborted') return 'it took too long'
  if (reply.reason === 'empty-reply') return 'the reply was empty'

  return reply.error === 'rate_limit' ? 'usage limit reached' : 'Claude could not be reached'
}
