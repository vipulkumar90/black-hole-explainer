/**
 * Lets a chapter widget steer the pinned black hole behind the story (camera angle, light bending).
 * StoryPage provides it; ScenePanel (widgets/ScenePanel.tsx) uses it. Overrides are kept per chapter and only
 * the active chapter's one is applied, so a widget never has to know whether it is currently on screen.
 */

import { createContext, useContext } from 'react'
import type { ChapterId, SceneState } from './chapters'

export type SceneOverride = Partial<SceneState>

type StoryScene = {
  /** The chapter currently in the middle of the screen, or null on the hero. */
  active: ChapterId | null
  /** Set (or clear with null) a chapter's scene override. */
  setOverride: (chapter: ChapterId, override: SceneOverride | null) => void
}

export const StorySceneContext = createContext<StoryScene>({ active: null, setOverride: () => {} })

export const useStoryScene = () => useContext(StorySceneContext)
