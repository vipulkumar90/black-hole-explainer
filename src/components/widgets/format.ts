/**
 * Number formatting for the widgets. Pure functions (unit-tested in format.test.ts).
 * Physics spans absurd ranges (a black hole the size of an atom's nucleus to 10^67 years), so these pick a
 * sensible unit and fall back to scientific notation, using Intl so digits and separators match the language.
 */

import { M_SUN } from '../../physics/constants'

const SUPERSCRIPT: Record<string, string> = {
  '-': '⁻',
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
}
const AU = 1.495978707e11 // metres

/** Plain number with at most `maxFrac` decimals, in the reader's language. */
export function formatNumber(n: number, lang: string, maxFrac = 2): string {
  return new Intl.NumberFormat(lang, { maximumFractionDigits: maxFrac }).format(n)
}

/** Scientific notation with a real superscript exponent, e.g. 1.1 × 10⁸. Non-finite and zero are handled. */
export function formatSci(n: number, lang: string, sig = 2): string {
  if (n === 0) return '0'
  if (!Number.isFinite(n)) return n > 0 ? '∞' : '−∞'
  const [mant, exp] = Math.abs(n)
    .toExponential(sig - 1)
    .split('e')
  const sign = n < 0 ? '−' : ''
  const e = String(Number(exp)).replace(/./g, (ch) => SUPERSCRIPT[ch] ?? ch)
  return `${sign}${formatNumber(Number(mant), lang, sig - 1)} × 10${e}`
}

/** A fraction (0–1) as a percentage, with more decimals the smaller it is: 59%, 2.2%, 0.21%, 0.0037%. */
export function formatPercent(fraction: number, lang: string): string {
  const p = fraction * 100
  if (p >= 99.995) return `${formatNumber(100, lang, 0)}%`
  const frac = p >= 10 ? 0 : p >= 1 ? 1 : p >= 0.1 ? 2 : 4
  return `${formatNumber(p, lang, frac)}%`
}

/** An acceleration given in units of Earth gravity, e.g. "0.019 g" or "1.9 × 10⁷ g". */
export function formatG(g: number, lang: string): string {
  if (g >= 1e4 || (g < 1e-3 && g > 0)) return `${formatSci(g, lang)} g`
  return `${formatNumber(g, lang, g < 1 ? 3 : g < 100 ? 1 : 0)} g`
}

/**
 * A time in seconds as seconds, minutes, hours, days or years (whichever reads best), with the unit name in
 * the reader's language via Intl. Beyond a million years it switches to scientific notation.
 */
export function formatDuration(seconds: number, lang: string): string {
  if (!Number.isFinite(seconds)) return '∞'
  const unit = (v: number, u: string) =>
    new Intl.NumberFormat(lang, {
      style: 'unit',
      unit: u,
      unitDisplay: 'long',
      maximumFractionDigits: v < 10 ? 1 : 0,
    }).format(v)
  const DAY = 86400
  const YEAR = 365.25 * DAY
  if (seconds < 60) return unit(seconds, 'second')
  if (seconds < 3600) return unit(seconds / 60, 'minute')
  if (seconds < DAY) return unit(seconds / 3600, 'hour')
  if (seconds < YEAR) return unit(seconds / DAY, 'day')
  const years = seconds / YEAR
  if (years < 1e6) return unit(years, 'year')
  return `${formatSci(years, lang)} ${new Intl.NumberFormat(lang, { style: 'unit', unit: 'year', unitDisplay: 'long' }).formatToParts(2).find((p) => p.type === 'unit')?.value ?? 'years'}`
}

/** A length in metres as mm, m, km or AU, or scientific metres when tiny. */
export function formatLength(m: number, lang: string): string {
  if (!(m > 0) || !Number.isFinite(m)) return `${formatSci(m, lang)} m`
  if (m < 1e-3) return `${formatSci(m, lang)} m`
  if (m < 1) return `${formatNumber(m * 1e3, lang, m < 0.01 ? 2 : 1)} mm`
  if (m < 1e3) return `${formatNumber(m, lang, m < 10 ? 2 : 1)} m`
  // km: 2 decimals for small values, otherwise 3 significant figures (a horizon of 12,698,975 km is false precision)
  if (m < 0.1 * AU)
    return `${formatNumber(m < 1e4 ? m / 1e3 : Number((m / 1e3).toPrecision(3)), lang, m < 1e4 ? 2 : 0)} km`
  return `${formatNumber(m / AU, lang, m / AU < 10 ? 2 : 0)} AU`
}

/** A mass in kg as solar masses when it is at least 0.01 M☉, otherwise scientific kilograms. */
export function formatMass(kg: number, lang: string): string {
  if (kg >= 0.01 * M_SUN) {
    const sm = kg / M_SUN
    return `${formatNumber(sm, lang, sm < 10 ? 2 : sm < 1000 ? 1 : 0)} M☉`
  }
  return `${formatSci(kg, lang)} kg`
}
