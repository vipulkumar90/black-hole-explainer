/**
 * Reactive CSS media query: `useMediaQuery('(min-width: 900px)')`. Built on useSyncExternalStore, so it is
 * correct on first render and updates when the window or orientation changes.
 */

import { useSyncExternalStore } from 'react'

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = matchMedia(query)
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    },
    () => matchMedia(query).matches,
    () => false,
  )
}
