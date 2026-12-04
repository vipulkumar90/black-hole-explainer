/**
 * Chapter 4: Bending light. The reader turns gravity's grip on light from 0% to 100% and watches the black hole
 * go from a flat ring around a dark ball to the real picture: the far side of the disk lifted over the top,
 * a thin photon ring. On wide screens this steers the pinned scene beside the text; on phones ScenePanel shows
 * its own window. Starts at 0% so the first thing you see is light travelling straight.
 */

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChapterBody } from '../components/Glossary'
import { Link } from 'react-router'
import { ScenePanel } from '../components/widgets/ScenePanel'
import { Slider } from '../components/widgets/Slider'
import '../components/widgets/widgets.css'
import { gravityStage } from '../scene/gravityStage'

export function Lensing() {
  const { t } = useTranslation()
  const [pct, setPct] = useState(0)
  const g = pct / 100

  return (
    <>
      <ChapterBody k="chapters.lensing.body" />
      <div className="widget">
        <ScenePanel chapter="lensing" gravity={g} />
        <Slider
          id="lensing-gravity"
          label={t('chapters.lensing.widget.gravity')}
          value={pct}
          min={0}
          max={100}
          onChange={setPct}
          valueText={`${pct}%`}
          describedBy="lensing-note"
        />
        <p id="lensing-note" className="widget__note" aria-live="polite">
          {t(`chapters.lensing.widget.stage.${gravityStage(g)}`)}
        </p>
        <Link to="/sandbox" className="widget__link">
          {t('chapters.lensing.widget.sandbox')}
        </Link>
      </div>
    </>
  )
}
