/**
 * Chapter 6: Time dilation. A distance slider (log scale, from a millionth of a horizon radius above the horizon
 * out to 50 radii above) sets how close to the black hole a hovering clock sits. Two clocks tick side by side:
 * one far away at normal speed, one hovering near the hole. Readouts give the clock rate and how long
 * "one hour here" lasts for the far-away watcher. Numbers come from physics/blackHole.ts via timeData.ts.
 */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChapterBody } from '../components/Glossary'
import { Clocks } from '../components/widgets/Clocks'
import { Readout } from '../components/widgets/Readout'
import { Slider } from '../components/widgets/Slider'
import { formatDuration, formatNumber, formatPercent } from '../components/widgets/format'
import { fromSlider, toSlider } from '../components/widgets/logSlider'
import '../components/widgets/widgets.css'
import { OFFSET_MAX, OFFSET_MIN, clockRate, outsideTime, timeStage } from './timeData'

const STEPS = 1000

export function Time() {
  const { t, i18n } = useTranslation()
  const lang = i18n.resolvedLanguage ?? 'en'
  const [pos, setPos] = useState(Math.round(toSlider(1, OFFSET_MIN, OFFSET_MAX) * STEPS)) // start one radius above the horizon (x = 2)
  const x = 1 + fromSlider(pos / STEPS, OFFSET_MIN, OFFSET_MAX) // distance from the centre, in horizon radii
  const rate = clockRate(x)
  const distText = formatNumber(x, lang, x < 1.01 ? 6 : x < 10 ? 2 : 1) // in horizon radii (the label says so)

  return (
    <>
      <ChapterBody k="chapters.time.body" />
      <div className="widget">
        <Clocks rate={rate} farLabel={t('chapters.time.widget.far')} nearLabel={t('chapters.time.widget.near')} />
        <Slider
          id="time-distance"
          label={t('chapters.time.widget.distance')}
          value={pos}
          min={0}
          max={STEPS}
          onChange={setPos}
          valueText={distText}
          describedBy="time-note"
        />
        <dl className="readouts">
          <Readout label={t('chapters.time.widget.rate')}>{formatPercent(rate, lang)}</Readout>
          <Readout label={t('chapters.time.widget.hour')}>{formatDuration(outsideTime(3600, x), lang)}</Readout>
        </dl>
        <p id="time-note" className="widget__note" aria-live="polite">
          {t(`chapters.time.widget.stage.${timeStage(rate)}`)}
        </p>
      </div>
    </>
  )
}
