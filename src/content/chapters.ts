import { DEFAULT_ORBIT, type Orbit } from '../scene/camera'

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
  // Move focus to the chapter heading so keyboard and screen-reader users land where the page did (no extra scroll).
  document.getElementById(`${id}-title`)?.focus({ preventScroll: true })
}

/**
 * Where the pinned black hole sits for each part of the story: camera angle and how strongly gravity bends light.
 * The renderer eases toward the new state (or jumps, under reduced motion). Distance is never changed, so the
 * framing, and the hero's diagram callouts, stay valid. Entries not listed fall back to the hero view.
 */
export type SceneState = { orbit: Orbit; gravity: number; doppler: number }

const HERO: SceneState = { orbit: { ...DEFAULT_ORBIT }, gravity: 1, doppler: 1 }

export const SCENE_STATES: Partial<Record<ChapterId, SceneState>> = {
  // Falling in: the view dips just below the disk plane, as if you were already on your way down.
  falling: { orbit: { ...DEFAULT_ORBIT, el: -0.2 }, gravity: 1, doppler: 1 },
}

/** Scene state for the hero (null) or a chapter. */
export const sceneFor = (id: ChapterId | null): SceneState => (id ? (SCENE_STATES[id] ?? HERO) : HERO)
