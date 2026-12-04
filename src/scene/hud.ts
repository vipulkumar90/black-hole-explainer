/**
 * Debug overlay for tuning on a real phone: add `?debug` to the address (e.g. .../#/?debug) and a small readout shows
 * the render size, scale, pixel ratio and frame rate. Does nothing otherwise.
 */

let el: HTMLPreElement | null = null
const enabled = () => /[?&]debug\b/.test(location.href)

export function showHud(text: string) {
  if (!enabled()) return
  if (!el) {
    el = document.createElement('pre')
    el.setAttribute('aria-hidden', 'true')
    el.style.cssText =
      'position:fixed;left:6px;bottom:6px;z-index:999;margin:0;padding:6px 8px;border-radius:6px;pointer-events:none;' +
      'font:11px/1.35 ui-monospace,monospace;color:#9f9;background:rgb(0 0 0 / .72);white-space:pre'
    document.body.append(el)
  }
  el.textContent = text
}
