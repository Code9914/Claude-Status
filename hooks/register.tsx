import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { Handoff, Spare } from '../types'
import { handoffOf, heldIn, isKey, isStale, keyOf, leftBehind, messageOf, REQUEST } from './handoff'
import { latestLimits, limitRing, nextLook, ring } from './numbers'
import type { Figures, Ring } from './numbers'
import { EVERY, readLimits } from './reading'
import { droppedNames, jobOf, requestFor, rewriteOf, SYSTEM, tokensFor } from './rewrite'
import { ringGlyph, ringSvg } from './ring'
import { layoutFor, resetText } from './layout'

const doing = atom({ plugin: 'barre-prompt', key: 'doing' } as const, null)
const spare = atom({ plugin: 'barre-prompt', key: 'spare' } as const, null)
const reading = atom({ plugin: 'barre-prompt', key: 'reading' } as const, null)
const handoff = atom({ plugin: 'barre-prompt', key: 'handoff' } as const, null)

const INK = { unknown: 'inactive', normal: 'success', high: 'warning', full: 'error' } as const
const REWRITE_TIMEOUT = 120_000
const SUMMARY_TIMEOUT = 300_000
/** How long a question left alone stays on the bar. */
const QUESTION_TIMEOUT = 15_000
const STILL_WORKING = 'Claude is still working here. Press Fresh start once it has finished.'
const SENT_FROM_THIS_BOX = new Set(['composer', 'sdk', 'unclassified'])

// The call in flight. Set before anything is awaited, so a second press
// while the first is still reading the box finds it.
let running: AbortController | undefined
let isWorking = false
let question: Timer | undefined
let timer: Timer | undefined
let looks = 0
let reader: Timer | undefined
let isAsking = false

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    // A reload may have cut a press short: its button must come back.
    await update($, doing, () => null)
    await look($)
    reader?.cancel()
    reader = $.clock.every(EVERY, () => void refresh($))
    void refresh($)
    void recover($)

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
      await settle($, e.reason === 'answer')
      await look($)
    }

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    // The draft has left the box: a rewrite of it has nowhere to go.
    if (SENT_FROM_THIS_BOX.has(e.origin.kind)) {
      running?.abort()
      await update($, spare, () => null)
      await noteSent($, e.text)
      await unask($)
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    const [figures, now, busy, held, summary] = await Promise.all([
      figuresOf($),
      $.clock.now(),
      read($, doing),
      read($, spare),
      read($, handoff),
    ])
    // Known once Claude has answered here: before that there is nothing to sum
    // up, and it is where a summary left behind can be taken up.
    const isEmpty = figures.context.percent === undefined
    const beside = !isEmpty ? 'fresh' : summary !== null && summary.state !== 'sent' ? 'resume' : undefined
    const { Box, Button, Text } = $.ui.resolve(e)
    const rings = {
      context: ring(figures.context.percent),
      fiveHour: limitRing(figures.rateLimits, 'five_hour', now),
      sevenDay: limitRing(figures.rateLimits, 'seven_day', now),
    }
    const words = layoutFor(e.props.bodyColumns, rings, { doing: busy, spare: held?.kind, next: beside })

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
          {busy !== null && <Text dimColor>{words.busy}</Text>}
          {/* Yes stands where Master prompt was: a double click on Fresh start misses it. */}
          {busy === 'confirm' && <Button key="no" label="No" hotkey="n" autoFocus onPress={() => unask($)} />}
          {busy === 'confirm' && <Button key="yes" label="Yes" hotkey="y" onPress={() => void freshStart($)} />}
          {(busy === 'rewrite' || busy === 'summary') && (
            <Button key="cancel" label="Cancel" hotkey="c" onPress={() => running?.abort()} />
          )}
          {busy === null && held !== null && (
            <Button key="swap" label={words.swap} hotkey="o" onPress={() => swap($)} />
          )}
          {busy === null && beside === 'fresh' && (
            <Button key="fresh" label={words.next} hotkey="f" onPress={() => ask($)} />
          )}
          {busy === null && beside === 'resume' && (
            <Button key="resume" label={words.next} hotkey="r" onPress={() => resume($)} />
          )}
          {busy === null && (
            <Button key="master" label={words.master} hotkey="m" autoFocus onPress={() => void master($)} />
          )}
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
      await recover($)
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

    await update($, doing, () => 'rewrite')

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
    await update($, doing, () => null).catch(() => undefined)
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

/** Asks before a fresh start: a press by mistake must cost nothing. */
async function ask($: EngineInterface): Promise<void> {
  if (running !== undefined) {
    return
  }

  if (isWorking) {
    $.ui.toast(STILL_WORKING)

    return
  }

  await update($, doing, () => 'confirm')
  question?.cancel()
  question = $.clock.after(QUESTION_TIMEOUT, () => unask($))
}

/** Takes the question away, and nothing else that may be under way. */
async function unask($: EngineInterface): Promise<void> {
  question?.cancel()
  await update($, doing, now => (now === 'confirm' ? null : now))
}

/**
 * Sums the conversation up, clears it, and opens the empty one with the
 * summary. The summary is stored before anything is cleared; without a whole
 * one nothing is. Sending a message or pressing Cancel calls it off.
 */
async function freshStart($: EngineInterface): Promise<void> {
  if (running !== undefined) {
    return
  }

  // Work can start under the question, as from another device.
  if (isWorking) {
    await unask($)
    $.ui.toast(STILL_WORKING)

    return
  }

  const stop = new AbortController()
  running = stop
  question?.cancel()
  let isLate = false
  let held: Handoff | undefined
  let limit: Timer | undefined

  try {
    await update($, doing, () => 'summary')
    limit = $.clock.after(SUMMARY_TIMEOUT, () => {
      isLate = true
      stop.abort()
    })

    const [from, cwd, { transcriptPath }] = await Promise.all([$.session.id(), $.session.cwd(), $.session.info()])
    // Raced as well as cut: an older Claude Code cannot cut a fork short.
    const called = new Promise<undefined>(done => stop.signal.addEventListener('abort', () => done(undefined)))
    const reply = await Promise.race([$.model.fork({ prompt: REQUEST }, { signal: stop.signal }), called])
    limit.cancel()
    const summary = reply?.isAnswered ? handoffOf(reply.text) : undefined

    if (stop.signal.aborted && !isLate) {
      return
    }

    if (summary === undefined || isLate) {
      $.ui.toast(`Fresh start didn't get a summary (${whyNot(reply)}). Nothing was cleared.`, { timeoutMs: 8_000 })

      return
    }

    const kept: Handoff = { from, cwd, at: await $.clock.now(), text: messageOf(summary, transcriptPath), state: 'waiting' }
    await keep($, kept)
    held = kept

    // A message sent in the meantime is not in the summary.
    if (stop.signal.aborted || isWorking) {
      await drop($, kept)

      return
    }

    await update($, doing, () => 'restart')
    const isCleared = await clear($, from)

    if (!isCleared) {
      await drop($, kept)
      $.ui.toast("Fresh start couldn't clear the conversation. It is as it was.", { timeoutMs: 8_000 })

      return
    }

    const sent = await $.prompt.submit({ text: kept.text, asUser: true })

    if (sent.drop !== undefined) {
      throw new Error(sent.drop)
    }

    await keep($, { ...kept, state: 'sent' })
  } catch {
    if (!stop.signal.aborted) {
      $.ui.toast(
        held === undefined
          ? "Fresh start didn't work this time. Nothing was cleared."
          : "The summary couldn't be sent, but it is safe. Press Resume to put it in the box.",
        { timeoutMs: 12_000 },
      )
    }
  } finally {
    limit?.cancel()
    running = undefined
    await update($, doing, () => null).catch(() => undefined)
    await look($).catch(() => undefined)
  }
}

/** Runs /clear, and says whether the conversation is a new one. */
async function clear($: EngineInterface, from: string): Promise<boolean> {
  await $.command.run({ command: 'clear' }).catch(() => undefined)

  return (await $.session.id()) !== from
}

/** Puts a summary that was not sent in the box, ahead of what is typed there. */
async function resume($: EngineInterface): Promise<void> {
  const held = await read($, handoff)

  if (held === null || running !== undefined) {
    return
  }

  const stored = heldIn(await $.store.get(keyOf(held.from)))

  if (stored === undefined || stored.state === 'sent') {
    await update($, handoff, () => null)
    $.ui.toast('This summary has already opened another conversation.')

    return
  }

  const { text: draft } = await $.prompt.read()

  if (flat(draft).includes(flat(held.text))) {
    return
  }

  const { isFilled } = await $.prompt.fill({ text: draft.trim() === '' ? held.text : `${held.text}\n\n${draft}` })

  if (!isFilled) {
    $.ui.toast("The prompt box couldn't take the summary just now. Try again.")
  }
}

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** Stores a summary where a crash or another process cannot lose it. */
async function keep($: EngineInterface, held: Handoff): Promise<void> {
  await $.store.set(keyOf(held.from), held)
  await update($, handoff, () => held)
}

async function drop($: EngineInterface, held: Handoff): Promise<void> {
  await update($, handoff, () => null)
  await $.store.delete(keyOf(held.from))
}

/** Notes that the person sent the summary Resume put in the box. */
async function noteSent($: EngineInterface, text: string): Promise<void> {
  const held = await read($, handoff)

  if (held !== null && held.state !== 'sent' && flat(text).includes(flat(held.text))) {
    await keep($, { ...held, state: 'sent' }).catch(() => undefined)
  }
}

/** A summary is let go once the conversation it opened has had an answer. */
async function settle($: EngineInterface, isAnswered: boolean): Promise<void> {
  const held = await read($, handoff)

  if (held !== null && held.state !== 'waiting') {
    await (isAnswered ? drop($, held) : keep($, { ...held, state: 'failed' })).catch(() => undefined)
  }
}

/** Offers, in an empty conversation, the summary this folder was left with. */
async function recover($: EngineInterface): Promise<void> {
  try {
    const keys = (await $.store.keys()).filter(isKey)

    if (keys.length === 0 || running !== undefined) {
      return
    }

    const [now, cwd, held] = await Promise.all([$.clock.now(), $.session.cwd(), read($, handoff)])
    const all: Handoff[] = []

    for (const key of keys) {
      const one = heldIn(await $.store.get(key))

      if (one === undefined || isStale(one, now)) {
        await $.store.delete(key)
      } else {
        all.push(one)
      }
    }

    const left = leftBehind(all, cwd, now)

    if (held === null && left !== undefined) {
      await update($, handoff, () => left)
    }
  } catch {
    // The summaries stay where they are, for the next look.
  }
}

type Reply = Awaited<ReturnType<EngineInterface['model']['fork']>>

function whyNot(reply: Reply | undefined): string {
  if (reply === undefined) return 'it took too long'
  if (reply.isAnswered) return 'the reply was cut short'
  if (reply.reason === 'aborted') return 'it took too long'
  if (reply.reason === 'empty-reply') return 'the reply was empty'
  if (reply.reason === 'nothing-to-fork') return 'the conversation was just reopened: send a message first'

  return reply.error === 'rate_limit' ? 'usage limit reached' : 'Claude could not be reached'
}
