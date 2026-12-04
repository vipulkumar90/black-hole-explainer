/**
 * Pinned full-screen scene layer behind the story.
 * Placeholder (CSS + SVG) until the WebGL lensing shader lands in task 10. Same slot, same sizing.
 * Always space-dark, in both themes: the universe doesn't have a light mode.
 */
export function SceneBackdrop({ variant = 'story' }: { variant?: 'story' | 'sandbox' }) {
  return (
    <div className={`scene scene--${variant}`} aria-hidden="true">
      <div className="scene__stars" />
      <div className="scene__hole">
        <div className="scene__disk scene__disk--back" />
        <div className="scene__shadow" />
        <div className="scene__disk scene__disk--front" />
      </div>
    </div>
  )
}
