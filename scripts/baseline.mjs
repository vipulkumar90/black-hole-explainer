/**
 * Visual regression guard (dev tool). Captures the existing views with prefers-reduced-motion on, which makes the
 * shader deterministic (fixed time and grain), then either saves them (`save`) or diffs them against the saved set
 * (`compare`). Used in Phases 7-8 to prove that new features leave the existing look pixel-identical.
 * Usage: node scripts/baseline.mjs save|compare <dir> [url]     (build + `npm run preview` first)
 */
import { chromium, devices, webkit } from 'playwright'
import { PNG } from 'pngjs'
import fs from 'node:fs'
import path from 'node:path'

const [mode, dir, urlArg] = process.argv.slice(2)
if (!['save', 'compare'].includes(mode) || !dir) {
  console.error('usage: node scripts/baseline.mjs save|compare <dir> [url]')
  process.exit(2)
}
const BASE = urlArg ?? 'http://localhost:4173/black-hole-explainer/'
fs.mkdirSync(dir, { recursive: true })

// name, device, route, chapter to scroll to (or null), language
const SHOTS = [
  ['hero-390', devices['Pixel 7'], '', null, 'en'],
  ['hero-1440', { viewport: { width: 1440, height: 900 } }, '', null, 'en'],
  ['hero-390-ja', devices['Pixel 7'], '', null, 'ja'],
  ['lensing-390', devices['Pixel 7'], '', 'ch-lensing', 'en'],
  ['lensing-1440', { viewport: { width: 1440, height: 900 } }, '', 'ch-lensing', 'en'],
  ['falling-390', devices['Pixel 7'], '', 'ch-falling', 'en'],
  ['falling-1440', { viewport: { width: 1440, height: 900 } }, '', 'ch-falling', 'en'],
  ['sandbox-390', devices['Pixel 7'], '#/sandbox', null, 'en'],
  ['sandbox-1440', { viewport: { width: 1440, height: 900 } }, '#/sandbox', null, 'en'],
]
// BROWSER=webkit picks the other engine (use the same one for save and compare)
const browser =
  process.env.BROWSER === 'webkit'
    ? await webkit.launch()
    : await chromium.launch({
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
      })
let bad = 0
for (const [name, device, route, chapter, lang] of SHOTS) {
  const ctx = await browser.newContext({ ...device, reducedMotion: 'reduce', locale: lang })
  await ctx.addInitScript((l) => {
    localStorage.setItem('bhx-lang', l)
    localStorage.setItem('bhx-theme', 'dark')
    localStorage.removeItem('bhx-render-px') // device-speed memory must not change what is drawn
  }, lang)
  const page = await ctx.newPage()
  await page.goto(BASE + route, { waitUntil: 'networkidle' })
  if (chapter) await page.evaluate((c) => document.getElementById(c).scrollIntoView({ block: 'start' }), chapter)
  await page.waitForTimeout(4500) // lets the active chapter, the widget override and the first frame settle
  const buf = await page.screenshot({ type: 'png' })
  const file = path.join(dir, name + '.png')
  if (mode === 'save') {
    fs.writeFileSync(file, buf)
    console.log('saved', name)
  } else {
    const a = PNG.sync.read(fs.readFileSync(file))
    const b = PNG.sync.read(Buffer.from(buf))
    let diff = 0
    if (a.width !== b.width || a.height !== b.height) diff = -1
    else
      for (let i = 0; i < a.data.length; i += 4)
        if (
          Math.abs(a.data[i] - b.data[i]) +
            Math.abs(a.data[i + 1] - b.data[i + 1]) +
            Math.abs(a.data[i + 2] - b.data[i + 2]) >
          6
        )
          diff++
    const ok = diff <= (a.width * a.height) / 5000 // up to 0.02% of pixels: sub-pixel text/AA noise, not a visible change
    if (!ok) {
      bad++
      fs.writeFileSync(path.join(dir, name + '.new.png'), buf)
    }
    console.log(ok ? 'same   ' : 'DIFFERS', name, diff ? `(${diff} px)` : '')
  }
  await ctx.close()
}
await browser.close()
process.exit(bad ? 1 : 0)
