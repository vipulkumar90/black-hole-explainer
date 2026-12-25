/**
 * Sandbox page: your own black hole to fly around, plus a gravity slider.
 *
 * Layout: the stage (live render) and a control panel. Phone & tablet-portrait: panel below the stage.
 * Desktop & tablet-landscape: panel on the right.
 * The stage is focusable, so keyboard users can orbit with the arrow keys (see useOrbitControls).
 * Screenshot/debug only: #/sandbox?az=…&el=…&d=…&g=… sets the starting camera and gravity.
 */

import { useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { PhotoMode } from '../components/PhotoMode'
import { SceneBackdrop, type SceneHandle } from '../components/SceneBackdrop'
import { RenderPrefs } from '../components/RenderPrefs'
import { SoftSoundToggle } from '../components/SoftSoundToggle'
import { readHum, useSoftSound } from '../hooks/useSoftSound'
import { REAL_BLACK_HOLES } from '../content/facts'
import { M_SUN } from '../physics/constants'
import { tidalRadiusInHorizons } from '../physics/tidal'
import type { StarEnd } from '../scene/BlackHoleRenderer'
import { showCamera, type StarPhase } from '../scene/tde/starShow'
import { useRenderPrefs } from '../hooks/useRenderPrefs'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { DEFAULT_ORBIT, clampOrbit, type Orbit } from '../scene/camera'
import { gravityStage } from '../scene/gravityStage'
import { useOrbitControls } from '../scene/useOrbitControls'
import '../styles/controls.css'
import './SandboxPage.css'

/** A finite number from the URL, or null if missing, empty or not a number (so `?g=` doesn't mean 0). */
function param(params: URLSearchParams, key: string): number | null {
  const raw = params.get(key)
  if (raw === null || raw.trim() === '') return null
  const v = Number(raw)
  return Number.isFinite(v) ? v : null
}

/** Same breakpoint as the CSS: from here the controls sit in a side panel instead of a bottom sheet. */
const SIDE_PANEL = '(min-width: 1024px), (min-width: 640px) and (orientation: landscape)'
const SWIPE_PX = 28

/** The example for the star readout: a Sun-like star around Sgr A* (mass from the cited facts). */
const SGR_A_MASS = (REAL_BLACK_HOLES.find((b) => b.id === 'sgrA')?.massSolar ?? 4.3e6) * M_SUN
/** Where the star is torn apart, in horizon radii (about 9: see physics/tidal.ts). */
const TEAR_RADIUS = tidalRadiusInHorizons(SGR_A_MASS)

export function SandboxPage() {
  const { t, i18n } = useTranslation()
  const stage = useRef<HTMLDivElement>(null)
  const hintId = useId()
  const [params] = useSearchParams()
  const sheet = !useMediaQuery(SIDE_PANEL) // phone / portrait tablet: controls are a bottom sheet
  const [open, setOpen] = useState(false)
  const dragFrom = useRef<number | null>(null)
  const sheetId = useId()
  const scene = useRef<SceneHandle>(null)
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [starPhase, setStarPhase] = useState<StarPhase | null>(null)
  const [hasGl, setHasGl] = useState(true) // false: only the static fallback drawing is shown, so there is nothing to feed
  const [starEnd, setStarEnd] = useState<StarEnd | null>(null) // how the last run ended: explains itself, or says it failed
  const showHonest = starPhase !== null || starEnd === 'finished'
  const cameraBefore = useRef<Orbit | null>(null) // where the show took the camera from; null once the visitor moved it

  // Optional starting values from the URL (used for screenshots); otherwise the story's view.
  const initial = useMemo<Orbit>(() => {
    const n = (k: string, d: number) => param(params, k) ?? d
    return { az: n('az', DEFAULT_ORBIT.az), el: n('el', DEFAULT_ORBIT.el), dist: n('d', DEFAULT_ORBIT.dist) }
  }, [params])
  const [gravity, setGravity] = useState(() => {
    const g = param(params, 'g') ?? 1
    return Math.min(1, Math.max(0, g))
  })

  const { quality, look, setQuality, setLook } = useRenderPrefs()
  const takeCamera = () => {
    cameraBefore.current = null
    scene.current?.setGlide(false)
  }
  const { orbit, setOrbit, reset, interacted } = useOrbitControls(stage, initial, takeCamera)
  // The show lifts the camera so the ribbon is seen from above, and puts it back afterwards (unless the visitor moved it).
  const onStarPhase = (p: StarPhase | null, end?: StarEnd) => {
    setStarPhase(p)
    setStarEnd(end ?? null)
    if (!p) setOrbit((o) => clampOrbit(o)) // the show may have stood further back than visitors can
    if (!cameraBefore.current) return
    scene.current?.setGlide(true)
    if (p) setOrbit(showCamera(p, sheet))
    else {
      setOrbit(cameraBefore.current)
      cameraBefore.current = null
    }
  }
  const feedStar = () => {
    if (starPhase === null) cameraBefore.current = orbit
    scene.current?.feedStar()
  }
  const [hum, setHum] = useState(readHum)
  useSoftSound(orbit, hum)
  const coarse = useMemo(() => matchMedia('(pointer: coarse)').matches, [])
  const pct = Math.round(gravity * 100)
  const deg = Math.round((orbit.el * 180) / Math.PI)
  const fmt = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 1 })

  // The handle: a swipe up opens and a swipe down closes; a plain tap, Enter or Space (all arrive as a click) toggles.
  const swiped = useRef(false)
  const onHandleDown = (e: PointerEvent) => {
    dragFrom.current = e.clientY
    swiped.current = false
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onHandleUp = (e: PointerEvent) => {
    if (dragFrom.current === null) return
    const dy = e.clientY - dragFrom.current
    dragFrom.current = null
    if (Math.abs(dy) > SWIPE_PX) {
      swiped.current = true
      setTimeout(() => (swiped.current = false), 80) // a swipe that never produces a click must not eat the next tap
      setOpen(dy < 0)
    }
  }
  const onHandleClick = () => {
    if (swiped.current) swiped.current = false
    else setOpen(!open)
  }

  return (
    <div className="sandbox">
      <div className="sandbox__stage">
        <div
          ref={stage}
          className="sandbox__view"
          tabIndex={0}
          role="application"
          aria-roledescription={t('sandbox.stageRole')}
          aria-label={t('sandbox.stageLabel')}
          aria-describedby={hintId}
        >
          <SceneBackdrop
            variant="sandbox"
            orbit={orbit}
            gravity={gravity}
            quality={quality}
            cinema={look === 'cinematic' ? 1 : 0}
            handleRef={scene}
            onStarPhase={onStarPhase}
            onWebgl={setHasGl}
          />
          <p id={hintId} className={`sandbox__hint ${interacted || showHonest ? 'is-hidden' : ''}`}>
            {t(coarse ? 'sandbox.hintTouch' : 'sandbox.hintMouse')}
          </p>
        </div>
        <h1 className="sandbox__title">{t('sandbox.title')}</h1>
        {/* Beside the interactive layer, not inside it, so pressing it never counts as a drag */}
        <div className={`sandbox__star ${sheet ? 'is-sheet' : ''}`} hidden={!hasGl}>
          <button
            type="button"
            className="sandbox__star-btn"
            onClick={() => (starPhase !== null && !reduced ? scene.current?.stopStar() : feedStar())}
          >
            {t(starPhase === null ? 'sandbox.star.start' : reduced ? 'sandbox.star.next' : 'sandbox.star.stop')}
          </button>
          <p className="sandbox__star-note" aria-live="polite">
            {starPhase !== null
              ? t(`sandbox.star.phase.${starPhase}`)
              : starEnd === 'finished'
                ? t('sandbox.star.result', { n: Math.round(TEAR_RADIUS) })
                : starEnd === 'failed'
                  ? t('sandbox.star.failed')
                  : ''}
          </p>
          {/* Wide layout: what is computed and what is made up is one click away, so it never covers the show */}
          {!sheet && showHonest && (
            <details className="sandbox__star-honest">
              <summary>{t('sandbox.star.honestTitle')}</summary>
              <p>{t('sandbox.star.honest')}</p>
            </details>
          )}
        </div>
      </div>

      <aside className={`sandbox__panel ${open ? 'is-open' : ''}`} aria-labelledby="sandbox-controls">
        <button
          type="button"
          className="sandbox__handle"
          aria-expanded={open}
          aria-controls={sheetId}
          aria-label={t(open ? 'sandbox.sheetClose' : 'sandbox.sheetOpen')}
          onPointerDown={onHandleDown}
          onPointerUp={onHandleUp}
          onPointerCancel={() => (dragFrom.current = null)}
          onClick={onHandleClick}
        />
        <h2 id="sandbox-controls" className="visually-hidden">
          {t('sandbox.controls')}
        </h2>
        <p className="sandbox__lede">{t('sandbox.lede')}</p>

        <div className="control">
          <div className="control__head">
            <label htmlFor="gravity">{t('sandbox.gravity')}</label>
            <output htmlFor="gravity" className="tabular">
              {pct}%
            </output>
          </div>
          <input
            id="gravity"
            type="range"
            min={0}
            max={100}
            step={1}
            value={pct}
            onChange={(e) => setGravity(Number(e.target.value) / 100)}
            style={{ '--fill': `${pct}%` } as CSSProperties}
            aria-describedby="gravity-note"
          />
          <p id="gravity-note" className="control__note" aria-live="polite">
            {t(`sandbox.gravityNote.${gravityStage(gravity)}`)}
          </p>
        </div>

        <div id={sheetId} className="sandbox__more" inert={sheet && !open}>
          <dl className="readouts">
            <div>
              <dt>{t('sandbox.distance')}</dt>
              <dd className="tabular">{t('sandbox.distanceValue', { n: fmt.format(orbit.dist) })}</dd>
            </div>
            <div>
              <dt>{t('sandbox.angle')}</dt>
              <dd className="tabular">
                {deg === 0
                  ? t('sandbox.angleLevel')
                  : t(deg > 0 ? 'sandbox.angleAbove' : 'sandbox.angleBelow', { n: Math.abs(deg) })}
              </dd>
            </div>
          </dl>

          {/* Phone layout: the long note lives in the sheet, so it never covers the picture */}
          {sheet && showHonest && <p className="sandbox__star-honest is-sheet">{t('sandbox.star.honest')}</p>}
          <button type="button" className="sandbox__reset" onClick={() => (takeCamera(), reset(), setGravity(1))}>
            {t('sandbox.reset')}
          </button>
          {hasGl && <RenderPrefs quality={quality} look={look} onQuality={setQuality} onLook={setLook} />}
          {hasGl && <PhotoMode scene={scene} />}
          <SoftSoundToggle on={hum} onChange={setHum} />
          {!coarse && <p className="sandbox__keys">{t('sandbox.keys')}</p>}
        </div>
      </aside>
    </div>
  )
}
