import sky2k from '../../assets/sky-2k.webp'
import sky4k from '../../assets/sky-4k.webp'
import starsUrl from '../../assets/stars.bin?url'
import { fetchBytes } from '../fetchBytes'

/** Size of the star texture: 6 cube faces of 64 x 64 cells below each other, 2 stars per cell (see scripts/sky). */
export const STARS_W = 128
export const STARS_H = 384

export type Sky = { photo: ImageBitmap; stars: Uint8Array }

const files = new Map<string, Promise<{ photo: Blob; stars: Uint8Array }>>()

/** The photo of the Milky Way and the bright stars. Downloaded once per visit; only the small packed photo is kept. */
export async function loadSky(large: boolean): Promise<Sky> {
  const url = large ? sky4k : sky2k
  let loading = files.get(url)
  if (!loading) {
    loading = Promise.all([fetchBytes(url), fetchBytes(starsUrl)]).then(([photo, stars]) => {
      if (stars.length !== STARS_W * STARS_H * 4) throw new Error('star catalogue: wrong size')
      return { photo: new Blob([photo], { type: 'image/webp' }), stars }
    })
    files.set(url, loading)
    loading.catch(() => files.delete(url)) // the next scene tries again
  }
  const { photo, stars } = await loading
  return { photo: await createImageBitmap(photo, { colorSpaceConversion: 'none' }), stars }
}
