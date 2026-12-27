import tdeUrl from '../../assets/tde.bin?url'
import { fetchBytes } from '../fetchBytes'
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
  return decodeTde(await fetchBytes(tdeUrl))
}
