// Fresh start: the summary that carries a conversation into an empty one, and
// where it waits meanwhile. Pure: the calls are made in register.tsx.

import type { Handoff } from '../types'

export const REQUEST = `The person is about to clear this conversation and go on with the same work in an empty one. Write the message that opens the new conversation. The Claude who reads it has seen nothing of this one and has the same folder and the same tools, so the message must be enough on its own.

Cover, leaving out what does not apply:
- The goal: what the person wants in the end, and why where they said it.
- Done: what is finished, and how it was checked. Say so when something was not checked.
- In progress: the exact point reached. The last thing done, what it gave, what was about to come next, and anything left half made.
- To do: what remains, in order, with what finished looks like.
- Decisions: what was settled and why, and what was tried or turned down, so it is not proposed again.
- The person's rules: every constraint, preference and "do not" they gave, in their own words where the words matter, with the language they write in and how they like to be answered.
- Files and commands: exact paths, what each file is for, uncommitted changes, branches, addresses, and commands that work here.
- Traps: errors met and how they were solved.
- Warnings: what the person was told and may still need. Risks and their consequences, what to avoid, how to undo a change, and what to do if a step fails, even when it has not happened yet.

Rules:
- Write in the person's language, addressed to Claude.
- Be exact: copy names, paths, numbers and error messages as they are. Never fill a gap with a guess; say what is not known.
- Keep apart what the person asked for or approved and what Claude only suggested. An approval covers what it was given for and nothing more.
- If a question to the person is still open, say that it must be asked again, and not answered for them.
- If nothing is left to do, say so, and have Claude say it is ready and wait. Do not make up work.
- Never copy a password, a key or a token. Say where it is found.
- As short as it can be with nothing lost. A short conversation takes a few hundred words, a long one up to 1,500. Leave out how things were found before anything the person said or was told.
- Before you reply, go back over every message of the person, from the first to the last: each request, choice and rule must be there, or be finished and no longer matter.

Answer now, with no tool and no long thinking. Reply with the message between <handoff> and </handoff>, and nothing else.`

/** How long a summary nobody picked up is kept, and offered. */
export const KEPT = 24 * 60 * 60_000
/** A younger one may still be on its way in another conversation. */
export const SETTLED = 60_000

const PREFIX = 'handoff:'

export const keyOf = (from: string): string => PREFIX + from
export const isKey = (key: string): boolean => key.startsWith(PREFIX)

/** The summary out of the reply, or undefined when it is not whole. */
export function handoffOf(reply: string): string | undefined {
  const text = /<handoff>([\s\S]*)<\/handoff>/.exec(reply)?.[1]?.trim()

  return text === '' ? undefined : text
}

/** The first message of the new conversation: who wrote it, then the summary. */
export function messageOf(summary: string, transcript: string): string {
  const where =
    transcript === ''
      ? ''
      : `\n\nA summary leaves things out, above all what came before a compaction. The whole earlier conversation is in \`${transcript}\` (JSON lines, possibly long: search it, do not read it whole). Look there before you tell me that something was not said or done, and before you ask me for something I may have told you already.`

  return `This continues an earlier conversation that I have just cleared. Claude wrote this summary of it for you, at my request. Pick the work up from there.\n\n${summary}${where}`
}

/** A stored value as a summary, or undefined when it is something else. */
export function heldIn(value: unknown): Handoff | undefined {
  const held = value as Partial<Handoff> | null | undefined

  return typeof held?.text === 'string' && typeof held.from === 'string' && typeof held.cwd === 'string' && typeof held.at === 'number'
    ? { from: held.from, cwd: held.cwd, at: held.at, text: held.text, state: held.state ?? 'waiting' }
    : undefined
}

export const isStale = ({ at }: Handoff, now: number): boolean => now - at > KEPT

/** The latest summary of this folder that was never picked up. */
export function leftBehind(all: Handoff[], cwd: string, now: number): Handoff | undefined {
  return all
    .filter(one => one.cwd === cwd && one.state !== 'sent' && now - one.at >= SETTLED && !isStale(one, now))
    .sort((a, b) => b.at - a.at)[0]
}
