/**
 * True on phones and portrait tablets (below the plate breakpoint), except short landscape screens: there the pinned
 * black hole shrinks to a strip above the text while a chapter is read. Shared by StoryPage and ScenePanel so the two
 * always agree on which layout is active.
 */

import { PLATE_BREAKPOINT } from '../scene/view'
import { useMediaQuery } from './useMediaQuery'

export function usePeekLayout(): boolean {
  const plate = useMediaQuery(`(min-width: ${PLATE_BREAKPOINT}px)`)
  const shortLandscape = useMediaQuery('(max-height: 500px) and (orientation: landscape)')
  return !plate && !shortLandscape
}
