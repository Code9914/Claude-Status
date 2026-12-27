// The account's limits, asked of Claude Code itself. A conversation only hears
// of them with a reply, so one left alone would go on showing an old figure.
// The question goes to a second `claude`, which answers without a model call.

import type { EngineInterface } from 'claude-code'

import type { Limit, Reading } from '../types'

/** Claude Code asks the server once a minute at most: sooner gains nothing. */
export const EVERY = 60_000

const FRESH = 50_000
const TIMEOUT = 20_000
const KINDS = ['five_hour', 'seven_day'] as const

// No hook, mod or MCP server in there: it could not start a reader of its own.
const ARGV = [
  'claude',
  '-p',
  '--safe-mode',
  '--strict-mcp-config',
  '--no-session-persistence',
  '--verbose',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
]

// `skip_behaviors` leaves out a survey of every past conversation, which takes
// half a minute of processor time.
const QUESTION = {
  type: 'control_request',
  request_id: 'limits',
  request: { subtype: 'get_usage', skip_behaviors: true },
}

// The app lends its sessions a token that it renews for them alone. Emptied,
// the reader uses the login that `claude` keeps, and renews, by itself.
const OWN_LOGIN = { CLAUDE_CODE_OAUTH_TOKEN: '', CLAUDE_CODE_SDK_HAS_OAUTH_REFRESH: '' }

/**
 * The limits as they stand, or undefined when they could not be had. Open
 * conversations share a reading, so that many cost no more than one.
 */
export async function readLimits($: EngineInterface): Promise<Reading | undefined> {
  const now = await $.clock.now()
  const shared = await $.store.get('reading')

  if (isReading(shared) && shared.at <= now && now - shared.at < FRESH) {
    return shared
  }

  const { stdout } = await $.process.run(ARGV, {
    stdin: `${JSON.stringify(QUESTION)}\n`,
    env: OWN_LOGIN,
    timeoutMs: TIMEOUT,
  })
  const limits = limitsIn(stdout)

  if (limits === undefined) {
    return undefined
  }

  const reading = { at: now, limits }
  await $.store.set('reading', reading)

  return reading
}

/** The limits in what the reader printed; undefined when it gave none. */
export function limitsIn(stdout: string): Limit[] | undefined {
  const answer = stdout.split('\n').find(line => line.includes('"control_response"'))

  try {
    const given = JSON.parse(answer ?? '').response.response.rate_limits
    const limits = KINDS.flatMap((kind): Limit[] => {
      const { utilization, resets_at: resetsAt } = given[kind] ?? {}

      if (typeof utilization !== 'number') return []

      return [{ kind, percentUsed: utilization, ...(typeof resetsAt === 'string' && { resetsAt }) }]
    })

    return limits.length > 0 ? limits : undefined
  } catch {
    return undefined
  }
}

function isReading(value: unknown): value is Reading {
  const held = value as Partial<Reading> | null | undefined

  return typeof held?.at === 'number' && Array.isArray(held.limits)
}
