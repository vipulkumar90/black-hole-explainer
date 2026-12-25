import tdeUrl from '../../assets/tde.bin?url'
import { decodeTde, type TdeData } from './tdeFile'

let loading: Promise<TdeData> | null = null

/** Downloads and unpacks the star recording, once per visit. A failed try is forgotten, so the next press tries again. */
export function loadTde(): Promise<TdeData> {
  loading ??= fetchTde().catch((e: unknown) => {
    loading = null
    throw e
  })
  return loading
}

async function fetchTde(): Promise<TdeData> {
  const res = await fetch(tdeUrl)
  if (!res.ok) throw new Error(`star recording: HTTP ${res.status}`)
  let bytes = new Uint8Array(await res.arrayBuffer())
  // Some servers unpack .bin files on the way; only unzip what still starts with gzip's two marker bytes.
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const plain = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    bytes = new Uint8Array(await new Response(plain).arrayBuffer())
  }
  return decodeTde(bytes)
}
