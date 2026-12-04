/**
 * Chapter 9: Hawking radiation. A log mass slider (a small mountain up to 10 billion Suns) gives the black hole's
 * temperature and how long it takes to evaporate, with a note comparing it to the 2.7 K afterglow of the Big Bang.
 * Numbers come from physics/blackHole.ts via hawkingData.ts.
 */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChapterBody } from '../components/Glossary'
import { Readout } from '../components/widgets/Readout'
import { Slider } from '../components/widgets/Slider'
import { formatDuration, formatMass, formatSci } from '../components/widgets/format'
import { fromSlider, toSlider } from '../components/widgets/logSlider'
import '../components/widgets/widgets.css'
import { evaporationTime, hawkingTemperature } from '../physics/blackHole'
import { M_SUN } from '../physics/constants'
import { MASS_MAX, MASS_MIN, hawkingStage } from './hawkingData'

const STEPS = 10000

export function Hawking() {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage ?? 'en'
  const [pos, setPos] = useState(Math.round(toSlider(M_SUN, MASS_MIN, MASS_MAX) * STEPS))
  const mass = fromSlider(pos / STEPS, MASS_MIN, MASS_MAX)

  return (
    <>
      <ChapterBody k="chapters.hawking.body" />
      <div className="widget">
        <Slider
          id="hawking-mass"
          label={t('chapters.hawking.widget.mass')}
          value={pos}
          min={0}
          max={STEPS}
          step={50}
          onChange={setPos}
          valueText={formatMass(mass, lang)}
          describedBy="hawking-note"
        />
        <dl className="readouts">
          <Readout
            label={t('chapters.hawking.widget.temperature')}
          >{`${formatSci(hawkingTemperature(mass), lang)} K`}</Readout>
          <Readout label={t('chapters.hawking.widget.lifetime')}>{formatDuration(evaporationTime(mass), lang)}</Readout>
        </dl>
        <p id="hawking-note" className="widget__note" aria-live="polite">
          {t(`chapters.hawking.widget.stage.${hawkingStage(mass)}`)}
        </p>
      </div>
    </>
  )
}
