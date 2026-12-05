/**
 * Two segmented choices for the sandbox: Picture quality (Auto / High) and Look (Real / Cinematic).
 * Native radio inputs inside a fieldset, so arrow keys, focus and screen readers work with no extra code.
 */

import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { Look, Quality } from '../hooks/useRenderPrefs'

type Props = {
  quality: Quality
  look: Look
  star: boolean
  onQuality: (q: Quality) => void
  onLook: (l: Look) => void
  onStar: (on: boolean) => void
}

function Segmented<T extends string>({
  name,
  legend,
  note,
  value,
  options,
  onChange,
}: {
  name: string
  legend: string
  note: string
  value: T
  options: { id: T; label: string }[]
  onChange: (v: T) => void
}) {
  const noteId = useId()
  return (
    <fieldset className="seg" aria-describedby={noteId}>
      <legend className="seg__legend">{legend}</legend>
      <div className="seg__row">
        {options.map((o) => (
          <label key={o.id} className="seg__opt">
            <input type="radio" name={name} value={o.id} checked={value === o.id} onChange={() => onChange(o.id)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
      <p id={noteId} className="seg__note">
        {note}
      </p>
    </fieldset>
  )
}

export function RenderPrefs({ quality, look, star, onQuality, onLook, onStar }: Props) {
  const { t } = useTranslation()
  const starNote = useId()
  return (
    <div className="prefs">
      <Segmented
        name="bhx-quality"
        legend={t('sandbox.quality.label')}
        note={t(`sandbox.quality.note.${quality}`)}
        value={quality}
        onChange={onQuality}
        options={[
          { id: 'auto', label: t('sandbox.quality.auto') },
          { id: 'high', label: t('sandbox.quality.high') },
        ]}
      />
      <Segmented
        name="bhx-look"
        legend={t('sandbox.look.label')}
        note={t(`sandbox.look.note.${look}`)}
        value={look}
        onChange={onLook}
        options={[
          { id: 'real', label: t('sandbox.look.real') },
          { id: 'cinematic', label: t('sandbox.look.cinematic') },
        ]}
      />
      {/* A switch: a native checkbox with role=switch, so Space toggles it and screen readers say on/off */}
      <div className="switch">
        <label className="switch__row">
          <input
            type="checkbox"
            role="switch"
            name="bhx-star"
            checked={star}
            aria-describedby={starNote}
            onChange={(e) => onStar(e.target.checked)}
          />
          <span className="switch__label">{t('sandbox.showStar.label')}</span>
        </label>
        <p id={starNote} className="seg__note">
          {t('sandbox.showStar.note')}
        </p>
      </div>
    </div>
  )
}
