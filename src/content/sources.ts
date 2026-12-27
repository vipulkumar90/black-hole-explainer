/**
 * Where the numbers and ideas in the story come from. Titles and notes live in the locale files under
 * sources.items.<id>; this file holds the ids and links. Only sources that were actually consulted are listed.
 */

export const SOURCES = [
  { id: 'sgrA', url: 'https://news.mit.edu/2022/first-supermassive-black-hole-sagitarrius-0512' },
  { id: 'm87', url: 'https://iopscience.iop.org/article/10.3847/2041-8213/ab0ec7/meta' },
  { id: 'gw150914', url: 'https://ligo.org/science-summaries/gw150914/' },
  { id: 'hawking', url: 'https://doi.org/10.1038/248030a0' },
  { id: 'codata', url: 'https://physics.nist.gov/cuu/Constants/' },
  { id: 'iau', url: 'https://arxiv.org/abs/1510.07674' },
  { id: 'tdeSim', url: 'https://svs.gsfc.nasa.gov/14000' },
  { id: 'tdeNasa', url: 'https://science.nasa.gov/resource/tidal-disruption-event' },
  { id: 'fall', url: 'https://jila.colorado.edu/~ajsh/insidebh/schw.html' },
  { id: 'skyPhoto', url: 'https://www.eso.org/public/images/eso0932a/' },
  { id: 'skyStars', url: 'https://github.com/astronexus/HYG-Database' },
] as const

/** The simplifications worth knowing about, in the order they appear on the page. */
export const APPROXIMATIONS = ['picture', 'sky', 'remnants', 'tidal', 'tde', 'fall', 'hawking', 'gps'] as const
