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

declare module 'claude-code' {
  interface PluginState {
    'barre-prompt': { isBusy: boolean; spare: Spare | null; reading: Reading | null }
  }
}
