/**
 * Measured facts quoted in the story, with where each comes from. Numbers are in code (so the widgets can compute with
 * them and the tests can check the text against them); wording and distances in words live in the locale files.
 *
 *  - Sagittarius A*: 4.3 million solar masses (best estimate 4.297 ± 0.012 million), about 27,000 light-years away.
 *    First image released by the Event Horizon Telescope on 12 May 2022 (data from 2017).
 *  - M87*: 6.5 ± 0.7 billion solar masses, about 55 million light-years (16.8 Mpc). First image released on 10 April
 *    2019 (EHT papers, data from 2017).
 *  - GW150914: detected by LIGO on 14 September 2015 (announced 11 February 2016). Two black holes of about 36 and 29
 *    solar masses merged into one of about 62; about 3 solar masses of energy left as gravitational waves. About
 *    410 Mpc, roughly 1.3 billion light-years.
 */

export type RealBlackHole = {
  id: 'sgrA' | 'm87' | 'gw150914'
  /** Mass in solar masses (for GW150914: the merged black hole). */
  massSolar: number
  /** Distance in light-years (approximate). */
  distanceLy: number
  year: number
  /** Where to read more. */
  sourceUrl: string
}

export const REAL_BLACK_HOLES: readonly RealBlackHole[] = [
  {
    id: 'sgrA',
    massSolar: 4.3e6,
    distanceLy: 27_000,
    year: 2022,
    sourceUrl: 'https://news.mit.edu/2022/first-supermassive-black-hole-sagitarrius-0512',
  },
  {
    id: 'm87',
    massSolar: 6.5e9,
    distanceLy: 55e6,
    year: 2019,
    sourceUrl: 'https://iopscience.iop.org/article/10.3847/2041-8213/ab0ec7/meta',
  },
  {
    id: 'gw150914',
    massSolar: 62,
    distanceLy: 1.3e9,
    year: 2015,
    sourceUrl: 'https://ligo.org/science-summaries/gw150914/',
  },
]
