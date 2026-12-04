/**
 * Chapter 3: The event horizon. Slide the mass of an object (log scale, a car to ten million Suns) or jump to a
 * preset, and see the radius it would have to be squeezed into to become a black hole: r = 2GM/c².
 * The radius grows in direct proportion to the mass, which the text points out.
 */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChapterBody } from '../components/Glossary'
import { Picker } from '../components/widgets/Picker'
import { Readout } from '../components/widgets/Readout'
import { Slider } from '../components/widgets/Slider'
import { formatLength, formatMass } from '../components/widgets/format'
import { fromSlider, toSlider } from '../components/widgets/logSlider'
import '../components/widgets/widgets.css'
import { schwarzschildRadius } from '../physics/blackHole'
import { HORIZON_MAX_KG, HORIZON_MIN_KG, HORIZON_PRESETS } from './horizonData'

const STEPS = 1000 // slider positions 0..1000 map to the mass range on a log scale

export function Horizon() {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage ?? 'en'
  const [mass, setMass] = useState(HORIZON_PRESETS[1].mass) // start with Earth
  const preset = HORIZON_PRESETS.find((p) => p.mass === mass)
  const pos = Math.round(toSlider(mass, HORIZON_MIN_KG, HORIZON_MAX_KG) * STEPS)

  return (
    <>
      <ChapterBody k="chapters.horizon.body" />
      <div className="widget">
        <Picker
          name="horizon-preset"
          legend={t('chapters.horizon.widget.legend')}
          options={HORIZON_PRESETS.map((p) => ({ id: p.id, label: t(`chapters.horizon.widget.presets.${p.id}.name`) }))}
          value={preset?.id ?? ''}
          onChange={(id) => setMass(HORIZON_PRESETS.find((p) => p.id === id)?.mass ?? mass)}
        />
        <Slider
          id="horizon-mass"
          label={t('chapters.horizon.widget.mass')}
          value={pos}
          min={0}
          max={STEPS}
          onChange={(v) => setMass(fromSlider(v / STEPS, HORIZON_MIN_KG, HORIZON_MAX_KG))}
          valueText={formatMass(mass, lang)}
          describedBy="horizon-note"
        />
        <dl className="readouts">
          <Readout label={t('chapters.horizon.widget.radius')}>{formatLength(schwarzschildRadius(mass), lang)}</Readout>
        </dl>
        <p id="horizon-note" className="widget__note" aria-live="polite">
          {preset ? t(`chapters.horizon.widget.presets.${preset.id}.desc`) : t('chapters.horizon.widget.custom')}
        </p>
      </div>
    </>
  )
}
