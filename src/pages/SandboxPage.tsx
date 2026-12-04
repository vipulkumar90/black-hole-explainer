/**
 * Sandbox page: your own black hole to fly around, plus a gravity slider.
 *
 * Layout: the stage (live render) and a control panel. Phone & tablet-portrait: panel below the stage.
 * Desktop & tablet-landscape: panel on the right.
 * The stage is focusable, so keyboard users can orbit with the arrow keys (see useOrbitControls).
 * Screenshot/debug only: #/sandbox?az=…&el=…&d=…&g=… sets the starting camera and gravity.
 */

import { useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { SceneBackdrop } from '../components/SceneBackdrop'
import { DEFAULT_ORBIT, type Orbit } from '../scene/camera'
import { useOrbitControls } from '../scene/useOrbitControls'
import '../styles/controls.css'
import './SandboxPage.css'

/** Which explanation goes under the gravity slider. Thresholds match the shader's physics (ring appears at g ≥ 2/3). */
function gravityNote(g: number): 'off' | 'weak' | 'ring' | 'real' {
  if (g === 0) return 'off'
  if (g < 0.67) return 'weak'
  if (g < 1) return 'ring'
  return 'real'
}

/** A finite number from the URL, or null if missing, empty or not a number (so `?g=` doesn't mean 0). */
function param(params: URLSearchParams, key: string): number | null {
  const raw = params.get(key)
  if (raw === null || raw.trim() === '') return null
  const v = Number(raw)
  return Number.isFinite(v) ? v : null
}

export function SandboxPage() {
  const { t, i18n } = useTranslation()
  const stage = useRef<HTMLDivElement>(null)
  const hintId = useId()
  const [params] = useSearchParams()

  // Optional starting values from the URL (used for screenshots); otherwise the story's view.
  const initial = useMemo<Orbit>(() => {
    const n = (k: string, d: number) => param(params, k) ?? d
    return { az: n('az', DEFAULT_ORBIT.az), el: n('el', DEFAULT_ORBIT.el), dist: n('d', DEFAULT_ORBIT.dist) }
  }, [params])
  const [gravity, setGravity] = useState(() => {
    const g = param(params, 'g') ?? 1
    return Math.min(1, Math.max(0, g))
  })

  const { orbit, reset, interacted } = useOrbitControls(stage, initial)
  const coarse = useMemo(() => matchMedia('(pointer: coarse)').matches, [])
  const pct = Math.round(gravity * 100)
  const deg = Math.round((orbit.el * 180) / Math.PI)
  const fmt = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 1 })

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
          <SceneBackdrop variant="sandbox" orbit={orbit} gravity={gravity} />
          <p id={hintId} className={`sandbox__hint ${interacted ? 'is-hidden' : ''}`}>
            {t(coarse ? 'sandbox.hintTouch' : 'sandbox.hintMouse')}
          </p>
        </div>
        <h1 className="sandbox__title">{t('sandbox.title')}</h1>
      </div>

      <aside className="sandbox__panel" aria-labelledby="sandbox-controls">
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
            {t(`sandbox.gravityNote.${gravityNote(gravity)}`)}
          </p>
        </div>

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

        <button type="button" className="sandbox__reset" onClick={() => (reset(), setGravity(1))}>
          {t('sandbox.reset')}
        </button>
        {!coarse && <p className="sandbox__keys">{t('sandbox.keys')}</p>}
      </aside>
    </div>
  )
}
