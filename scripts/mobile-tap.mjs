/**
 * Mobile tap test (dev tool): drives the sandbox controls and the quiz with real TOUCH taps on phone profiles
 * (the smoke test uses mouse clicks, which hide touch-only bugs). Usage:
 *   node scripts/mobile-tap.mjs [url]     BROWSER=chromium|webkit|firefox  DEVICE='Pixel 7'|'iPhone 15'
 * Prints what each tap did and what element would receive it (elementFromPoint), so a covered button shows up.
 */
import { chromium, devices, firefox, webkit } from 'playwright'

const BASE = process.argv[2] ?? 'http://localhost:4173/black-hole-explainer/'
const engine = { chromium, webkit, firefox }[process.env.BROWSER ?? 'chromium']
const device = devices[process.env.DEVICE ?? 'Pixel 7']
const browser = await engine.launch(
  engine === chromium ? { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } : {},
)
const ctx = await browser.newContext({ ...device, locale: process.env.LOCALE ?? 'en-US', reducedMotion: process.env.REDUCED ? 'reduce' : 'no-preference', colorScheme: process.env.SCHEME ?? 'dark' })
await ctx.addInitScript(() => localStorage.setItem('bhx-theme', 'dark'))
const page = await ctx.newPage()
page.setDefaultTimeout(60000)
const errors = []
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()))
let failures = 0
const check = (name, ok, extra = '') => {
  if (!ok) failures++
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : extra)
}
const topAt = (sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s)
    if (!el) return 'missing'
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return el === hit || el.contains(hit) ? 'self' : `COVERED by <${hit?.tagName.toLowerCase()} class="${hit?.className}">`
  }, sel)

// ---- quiz: pick, next, pick again on the next question
await page.goto(BASE + '#/quiz', { waitUntil: 'networkidle' })
for (let q = 1; q <= 3; q++) {
  const heading = (await page.locator('.quiz__q').textContent())?.trim()
  const optTexts = await page.locator('.quiz__option').allTextContents()
  const progress = (await page.locator('.quiz__progress').textContent())?.trim()
  console.log(`  q${q}: ${progress} | ${heading} | ${optTexts.map((t) => t.trim().slice(0, 18)).join(' / ')}`)
  await page.locator('.quiz__option').nth(1).tap()
  const picked = await page.locator('.quiz__feedback').count()
  check(`quiz q${q}: tap on option shows feedback`, picked === 1)
  if (!picked) break
  await page.locator('.quiz__feedback .btn').tap()
  await page.waitForTimeout(300)
  const heading2 = (await page.locator('.quiz__q').textContent())?.trim()
  const opts2 = await page.locator('.quiz__option').allTextContents()
  check(`quiz q${q}: next question text changed`, heading2 !== heading)
  check(`quiz q${q}: options text changed`, JSON.stringify(opts2) !== JSON.stringify(optTexts))
  const classes = await page.locator('.quiz__option').evaluateAll((els) => els.map((e) => e.className))
  check(`quiz q${q}: options reset (no stale state)`, classes.every((c) => !/is-(correct|wrong|dim)/.test(c)), classes.join(' | '))
}

// ---- sandbox: every button gets a real tap
await page.goto(BASE + '#/sandbox', { waitUntil: 'networkidle' })
await page.waitForTimeout(2000)
const buttons = await page.evaluate(() =>
  [...document.querySelectorAll('button, [role=radio], input[type=range], input[type=checkbox], a')]
    .filter((e) => e.getBoundingClientRect().width > 0)
    .map((e) => `${e.tagName.toLowerCase()}|${e.className}|${(e.textContent ?? '').trim().slice(0, 24)}`),
)
console.log('  sandbox controls:\n    ' + buttons.join('\n    '))
for (const sel of ['.sandbox__star-btn', '.sandbox__reset']) {
  console.log(`  ${sel}: ${await topAt(sel)}`)
}
const star = page.locator('.sandbox__star-btn')
if (await star.count()) {
  const before = (await star.textContent())?.trim()
  await star.tap()
  await page.waitForTimeout(1500)
  const after = (await star.textContent())?.trim()
  check('sandbox: tap on "Feed it a star" changes it', before !== after, `${before} -> ${after}`)
}
await page.screenshot({ path: process.env.SHOT ?? 'sandbox-tap.png' })
check('no page errors', errors.length === 0, errors.join('\n'))
await browser.close()
process.exit(failures ? 1 : 0)
