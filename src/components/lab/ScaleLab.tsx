/**
 * The scale ladder: one log slider from a planet-mass black hole to the biggest known kind, showing the real size of
 * the horizon (and the dark shadow it would cast), a familiar thing of about that size, and the average density.
 * Everything comes from scaleLadderModel.ts (physics/blackHole.ts underneath). The ruler is decorative (aria-hidden);
 * the readouts and the sentence carry the same information in text.
 */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Slider } from '../widgets/Slider'
import { formatLength, formatMass, formatSci } from '../widgets/format'
import { REAL_BLACK_HOLES } from '../../content/facts'
import { schwarzschildRadius } from '../../physics/blackHole'
import { M_SUN } from '../../physics/constants'
import {
  MAX_LOG,
  MIN_LOG,
  REFERENCES,
  WATER_DENSITY,
  earthLog,
  massFromLog,
  meanDensity,
  nearestReference,
  shadowDiameter,
} from './scaleLadderModel'
import './ScaleLab.css'

const fact = (id: string) => REAL_BLACK_HOLES.find((b) => b.id === id)?.massSolar ?? 1
/** The jump-to buttons: log10 of the mass in solar masses. */
const PRESETS = [
  { id: 'earth', log: earthLog },
  { id: 'sun', log: 0 },
  { id: 'sgrA', log: Math.log10(fact('sgrA')) },
  { id: 'm87', log: Math.log10(fact('m87')) },
] as const

// The ruler spans 1 mm to 1000 AU (log10 of metres: -3 .. 14.2).
const RULER_MIN = -3
const RULER_MAX = 14.2
const pos = (m: number) => ((Math.log10(m) - RULER_MIN) / (RULER_MAX - RULER_MIN)) * 100

export function ScaleLab() {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage ?? 'en'
  const [logSolar, setLogSolar] = useState(0)
  const mass = massFromLog(logSolar)
  const r = schwarzschildRadius(mass)
  const ref = nearestReference(r)
  const density = meanDensity(mass)
  const ratioText = new Intl.NumberFormat(lang, { maximumSignificantDigits: ref.ratio < 10 ? 2 : 3 }).format(ref.ratio)
  const waterRatio = density / WATER_DENSITY

  return (
    <div className="scalelab">
      <div className="scalelab__presets" role="group" aria-label={t('lab.scale.presets')}>
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="btn scalelab__preset"
            aria-pressed={Math.abs(logSolar - p.log) < 0.03}
            onClick={() => setLogSolar(p.log)} // exact, not snapped to the slider's step: Sgr A* must read 4.3 million
          >
            {t(`lab.scale.preset.${p.id}`)}
          </button>
        ))}
      </div>

      <Slider
        id="scale-mass"
        label={t('lab.scale.mass')}
        value={logSolar}
        min={MIN_LOG}
        max={MAX_LOG}
        step={0.05}
        onChange={setLogSolar}
        valueText={formatMass(mass, lang)}
      />

      <div className="scalelab__ruler" aria-hidden="true">
        <div className="scalelab__track" />
        {REFERENCES.map((x) => (
          <span
            key={x.id}
            className={`scalelab__tick ${x.id === ref.id ? 'is-near' : ''}`}
            style={{ left: `${pos(x.radius)}%` }}
          >
            <i />
            <b>{t(`lab.scale.ref.${x.id}.short`)}</b>
          </span>
        ))}
        <span className="scalelab__pin" style={{ left: `${pos(r)}%` }} />
      </div>

      <p className="scalelab__sentence" aria-live="polite">
        {t('lab.scale.sentence', {
          ratio: ratioText,
          ref: t(`lab.scale.ref.${ref.id}.name`),
        })}
      </p>

      <dl className="readouts">
        <div>
          <dt>{t('lab.scale.radius')}</dt>
          <dd className="tabular">{formatLength(r, lang)}</dd>
        </div>
        <div>
          <dt>{t('lab.scale.shadow')}</dt>
          <dd className="tabular">{formatLength(shadowDiameter(mass), lang)}</dd>
        </div>
        <div>
          <dt>{t('lab.scale.density')}</dt>
          <dd className="tabular">
            {waterRatio < 1
              ? t('lab.scale.lessThanWater', { n: formatSci(density, lang) })
              : t('lab.scale.density_value', { n: formatSci(density, lang) })}
          </dd>
        </div>
      </dl>
      <p className="scalelab__fine">{t('lab.scale.density_note', { n: formatMass(1.4e8 * M_SUN, lang) })}</p>
    </div>
  )
}
