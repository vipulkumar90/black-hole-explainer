/** Single source of truth for chapter order: feeds the rail, the phone sheet and the story sections. */
export const CHAPTERS = [
  'escape',
  'formation',
  'horizon',
  'lensing',
  'disk',
  'time',
  'falling',
  'real',
  'hawking',
  'myths',
] as const

export type ChapterId = (typeof CHAPTERS)[number]

export const chapterDomId = (id: ChapterId) => `ch-${id}`

export function scrollToChapter(id: ChapterId) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  document.getElementById(chapterDomId(id))?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
}
