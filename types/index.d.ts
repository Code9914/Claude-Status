/**
 * The other version of the draft, one press away: the person's own text after
 * a rewrite, or the rewrite when it could not go in the box. `inBox` is the
 * text the box held when this was kept.
 */
export type Spare = { kind: 'original' | 'rewrite'; text: string; inBox: string }

/** One usage window: how much of it is used, and when it starts over. */
export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

/** The account's limits, and when they were asked for. */
export type Reading = { at: number; limits: Limit[] }

/**
 * The summary that opens a conversation after a fresh start, and the
 * conversation (`from`) and folder it comes from. `waiting`: not sent yet;
 * `sent`: it opened a conversation; `failed`: it did, and got no answer.
 */
export type Handoff = { from: string; cwd: string; at: number; text: string; state: 'waiting' | 'sent' | 'failed' }

/** What a press has under way, if anything; `confirm` waits for a yes. */
export type Doing = 'confirm' | 'rewrite' | 'summary' | 'restart' | null

declare module 'claude-code' {
  interface PluginState {
    'barre-prompt': { doing: Doing; spare: Spare | null; reading: Reading | null; handoff: Handoff | null }
  }
}
