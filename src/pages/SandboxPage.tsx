/**
 * Sandbox page: your own black hole to fly around, plus a gravity slider.
 *
 * Layout: the stage (live render) and a control panel. Phone & tablet-portrait: panel below the stage.
 * Desktop & tablet-landscape: panel on the right.
 * Two shows can play on the stage: "Feed it a star" and "Fall in" (a first-person dive; see scene/fall).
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
import { schwarzschildRadius } from '../physics/blackHole'
import { C, M_SUN } from '../physics/constants'
import { friendSeesYou, timeToCentre, youSeeFriend } from '../physics/infall'
import type { FallInfo } from '../scene/fall/fallShow'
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
/** Seconds light takes to cross one horizon radius of Sgr A*: the unit of the falling person's clock. */
const RS_SECONDS = schwarzschildRadius(SGR_A_MASS) / C

export function SandboxPage() {
  const { t, i18n } = useTranslation()
  const stage = useRef<HTMLDivElement>(null)
  const hintId = useId()
  const [params] = useSearchParams()
  const sheet = !useMediaQuery(SIDE_PANEL) // phone / portrait tablet: controls are a bottom sheet
  // little room on the stage (also a phone on its side): short texts go to its bottom edge, long ones to the panel
  const compact = useMediaQuery('(max-height: 500px)') || sheet
  const [open, setOpen] = useState(false)
  const dragFrom = useRef<number | null>(null)
  const sheetId = useId()
  const scene = useRef<SceneHandle>(null)
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [starPhase, setStarPhase] = useState<StarPhase | null>(null)
  const [hasGl, setHasGl] = useState(true) // false: only the static fallback drawing is shown, so there is nothing to feed
  const [starEnd, setStarEnd] = useState<StarEnd | null>(null) // how the last run ended: explains itself, or says it failed
  const [fall, setFall] = useState<FallInfo | null>(null)
  const [fallEnd, setFallEnd] = useState<StarEnd | null>(null)
  const falling = fall !== null
  // which show the caption and the honest note are about (they exclude each other)
  const about = falling || fallEnd === 'finished' || fallEnd === 'failed' ? 'fall' : ('star' as const)
  const showHonest = falling || fallEnd === 'finished' || starPhase !== null || starEnd === 'finished'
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
  const lookAround = falling
    ? {
        turn: (yaw: number, pitch: number) => scene.current?.turnLook(yaw, pitch),
        reset: () => scene.current?.resetLook(),
      }
    : null
  const { orbit, setOrbit, reset, interacted } = useOrbitControls(stage, initial, takeCamera, lookAround)
  const onFall = (info: FallInfo | null, end?: StarEnd) => {
    setFall(info)
    setFallEnd(end ?? null)
  }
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
    setFallEnd(null)
    scene.current?.feedStar()
  }
  const startFall = () => {
    setStarEnd(null)
    if (!reduced) stage.current?.focus({ preventScroll: true }) // so the arrow keys look around at once; Tab goes on to Stop
    scene.current?.startFall()
  }
  const [hum, setHum] = useState(readHum)
  useSoftSound(orbit, hum, fall ? 1 / (1 + fall.r) : 0)
  const coarse = useMemo(() => matchMedia('(pointer: coarse)').matches, [])
  const pct = Math.round(gravity * 100)
  const deg = Math.round((orbit.el * 180) / Math.PI)
  const fmt = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 1 })
  const fine = new Intl.NumberFormat(i18n.resolvedLanguage, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const distance = fall ? (fall.r < 2 ? fine : fmt).format(fall.r) : fmt.format(orbit.dist)
  const left = fall ? Math.round(timeToCentre(fall.r) * RS_SECONDS) : 0
  const percent = (v: number) => fmt.format(Math.round(v * 100))
  const note =
    about === 'fall'
      ? fall
        ? t(`sandbox.fall.phase.${fall.phase}`) +
          (fall.phase === 'release'
            ? t('sandbox.fall.andLook', { how: t(coarse ? 'sandbox.fall.hintTouch' : 'sandbox.fall.hintMouse') })
            : '')
        : fallEnd === 'finished'
          ? t('sandbox.fall.result', { n: Math.round(timeToCentre(1) * RS_SECONDS) })
          : t('sandbox.fall.failed')
      : starPhase !== null
        ? t(`sandbox.star.phase.${starPhase}`)
        : starEnd === 'finished'
          ? t('sandbox.star.result', { n: Math.round(TEAR_RADIUS) })
          : starEnd === 'failed'
            ? t('sandbox.star.failed')
            : ''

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
          aria-label={t(falling ? 'sandbox.fall.stageLabel' : 'sandbox.stageLabel')}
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
            onFall={onFall}
            onWebgl={setHasGl}
          />
          <p id={hintId} className={`sandbox__hint ${interacted || showHonest ? 'is-hidden' : ''}`}>
            {t(`sandbox.${falling ? 'fall.' : ''}${coarse ? 'hintTouch' : 'hintMouse'}`)}
          </p>
        </div>
        <h1 className="sandbox__title">{t('sandbox.title')}</h1>
        {/* Beside the interactive layer, not inside it, so pressing it never counts as a drag */}
        <div className={`sandbox__star ${compact ? 'is-sheet' : ''}`} hidden={!hasGl}>
          {/* One show at a time: the other button is hidden while one runs */}
          <div className="sandbox__shows">
            {!falling && (
              <button
                type="button"
                className="sandbox__star-btn"
                onClick={() => (starPhase !== null && !reduced ? scene.current?.stopStar() : feedStar())}
              >
                {t(starPhase === null ? 'sandbox.star.start' : reduced ? 'sandbox.star.next' : 'sandbox.star.stop')}
              </button>
            )}
            {starPhase === null && (
              <button
                type="button"
                className="sandbox__fall-btn"
                onClick={() => (falling && !reduced ? scene.current?.stopFall() : startFall())}
              >
                {t(!falling ? 'sandbox.fall.start' : reduced ? 'sandbox.star.next' : 'sandbox.star.stop')}
              </button>
            )}
          </div>
          <div className="sandbox__caption">
            {/* The numbers change many times a second, so they are outside the live region */}
            {fall && (
              <ul className="sandbox__live tabular">
                <li>{t('sandbox.distanceValue', { n: distance })}</li>
                <li>
                  {left < 60
                    ? t('sandbox.fall.leftSec', { s: left })
                    : t('sandbox.fall.leftMin', { m: Math.floor(left / 60), s: left % 60 })}
                </li>
                <li>
                  {fall.r > 1
                    ? t('sandbox.fall.friendSees', { n: percent(friendSeesYou(fall.r)) })
                    : t('sandbox.fall.neverSees')}
                </li>
                <li>{t('sandbox.fall.youSee', { n: percent(youSeeFriend(fall.r)) })}</li>
              </ul>
            )}
            <p className="sandbox__star-note" aria-live="polite">
              {note}
            </p>
          </div>
          {/* Wide layout: what is computed and what is made up is one click away, so it never covers the show */}
          {!compact && showHonest && (
            <details className="sandbox__star-honest">
              <summary>{t('sandbox.star.honestTitle')}</summary>
              <p>{t(`sandbox.${about}.honest`)}</p>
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
              {falling ? 100 : pct}%
            </output>
          </div>
          <input
            id="gravity"
            disabled={falling}
            type="range"
            min={0}
            max={100}
            step={1}
            value={falling ? 100 : pct}
            onChange={(e) => setGravity(Number(e.target.value) / 100)}
            style={{ '--fill': `${falling ? 100 : pct}%` } as CSSProperties}
            aria-describedby="gravity-note"
          />
          <p id="gravity-note" className="control__note" aria-live="polite">
            {t(falling ? 'sandbox.fall.gravity' : `sandbox.gravityNote.${gravityStage(gravity)}`)}
          </p>
        </div>

        <div id={sheetId} className="sandbox__more" inert={sheet && !open}>
          <dl className="readouts">
            <div>
              <dt>{t('sandbox.distance')}</dt>
              <dd className="tabular">{t('sandbox.distanceValue', { n: distance })}</dd>
            </div>
            {/* the orbit angle says nothing while falling */}
            <div hidden={falling}>
              <dt>{t('sandbox.angle')}</dt>
              <dd className="tabular">
                {deg === 0
                  ? t('sandbox.angleLevel')
                  : t(deg > 0 ? 'sandbox.angleAbove' : 'sandbox.angleBelow', { n: Math.abs(deg) })}
              </dd>
            </div>
          </dl>

          {/* Phone layout: the long note lives in the sheet, so it never covers the picture */}
          {compact && showHonest && <p className="sandbox__star-honest is-sheet">{t(`sandbox.${about}.honest`)}</p>}
          <button
            type="button"
            className="sandbox__reset"
            onClick={() => (falling ? scene.current?.resetLook() : (takeCamera(), reset(), setGravity(1)))}
          >
            {t('sandbox.reset')}
          </button>
          {hasGl && <RenderPrefs quality={quality} look={look} onQuality={setQuality} onLook={setLook} />}
          {hasGl && <PhotoMode scene={scene} />}
          <SoftSoundToggle on={hum} onChange={setHum} />
          {!coarse && <p className="sandbox__keys">{t(falling ? 'sandbox.fall.keys' : 'sandbox.keys')}</p>}
        </div>
      </aside>
    </div>
  )
}
