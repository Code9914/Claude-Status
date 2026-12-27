import type { Ring } from './numbers'

// Mid tones, each at least 3:1 on white and on the dark theme's ground: an SVG
// is drawn as a picture, so it cannot follow the theme's own colors.
const INK = { unknown: '#8a8a8a', normal: '#3f8f6b', high: '#b8790f', full: '#d6453d' }

const RADIUS = 7.5
const AROUND = 2 * Math.PI * RADIUS

/** The ring as a drawing, for the surfaces that draw SVG. */
export function ringSvg({ percent, level }: Ring): string {
  const open = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="16" height="16">'
  const circle = `cx="10" cy="10" r="${RADIUS}" fill="none" stroke-width="3.5"`

  if (percent === undefined) {
    return `${open}<circle ${circle} stroke="${INK.unknown}" stroke-opacity=".7" stroke-dasharray="2.2 3.69"/></svg>`
  }

  const share = Math.min(1, percent / 100)
  // A sliver still shows once something is used.
  const arc = share === 0 ? 0 : Math.max(1.5, share * AROUND)
  const track = `<circle ${circle} stroke="#8a8a8a" stroke-opacity=".35"/>`

  return arc === 0
    ? `${open}${track}</svg>`
    : `${open}${track}<circle ${circle} stroke="${INK[level]}" stroke-dasharray="${arc.toFixed(2)} ${AROUND.toFixed(2)}" transform="rotate(-90 10 10)"/></svg>`
}

/** The ring as one character, for the terminal: a quarter at a time. */
export function ringGlyph({ percent }: Ring): string {
  if (percent === undefined) return '◌'
  if (percent >= 100) return '●'
  if (percent <= 0) return '○'

  // Neither empty nor full before it is.
  return ['◔', '◑', '◕'][Math.min(2, Math.max(0, Math.round(percent / 25) - 1))] ?? '◑'
}
