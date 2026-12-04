/**
 * Photo mode for the sandbox: pick a size, press Save, get a PNG of the current view (camera, gravity and Doppler as you
 * left them). The picture is made on demand by a short-lived renderer (see BlackHoleRenderer.snapshot), so nothing
 * extra stays alive afterwards. Saved pictures always take the renderer's high-quality path (done inside snapshot). A line of text says what happened (aria-live).
 */

import { useId, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { SceneHandle } from './SceneBackdrop'

/** Sizes in pixels. Kept near 2 million pixels so a phone GPU can finish one frame comfortably. */
const SIZES = {
  phone: [1080, 1920],
  wide: [1920, 1080],
  square: [1080, 1080],
} as const
type SizeId = keyof typeof SIZES

export function PhotoMode({ scene }: { scene: RefObject<SceneHandle | null> }) {
  const { t } = useTranslation()
  const id = useId()
  const [size, setSize] = useState<SizeId>('phone')
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle')

  const save = async () => {
    setState('busy')
    const [w, h] = SIZES[size]
    let blob: Blob | null | undefined = null
    try {
      blob = await scene.current?.snapshot(w, h)
    } catch {
      blob = null // never leave the button stuck on "busy"
    }
    if (!blob) return setState('failed')
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `black-hole-${w}x${h}.png`
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    setState('done')
  }

  return (
    <div className="photo">
      <label htmlFor={id}>{t('sandbox.photo.size')}</label>
      <select id={id} value={size} onChange={(e) => setSize(e.target.value as SizeId)}>
        {(Object.keys(SIZES) as SizeId[]).map((k) => (
          <option key={k} value={k}>
            {t(`sandbox.photo.sizes.${k}`, { w: SIZES[k][0], h: SIZES[k][1] })}
          </option>
        ))}
      </select>
      <button type="button" className="sandbox__reset" disabled={state === 'busy'} onClick={save}>
        {t(state === 'busy' ? 'sandbox.photo.busy' : 'sandbox.photo.save')}
      </button>
      <p className="photo__note" aria-live="polite">
        {state === 'done' ? t('sandbox.photo.done') : state === 'failed' ? t('sandbox.photo.failed') : ''}
      </p>
    </div>
  )
}
