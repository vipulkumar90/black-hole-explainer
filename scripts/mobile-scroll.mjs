/**
 * Mobile scroll check (dev tool). Drives the built site (npm run build && npm run preview) in phone-sized
 * Chromium / WebKit / Firefox, scrolls the story like a thumb while the address bar grows and shrinks, and reports
 * scroll discontinuities, layout shift and slow frames.
 * Usage: node scripts/mobile-scroll.mjs [url] [chromium|webkit|firefox ...]
 */
import { chromium, webkit, firefox, devices } from 'playwright'

const URL_ = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:4173/black-hole-explainer/'
const only = process.argv.slice(2).filter((a) => !a.startsWith('http'))
const targets = [
  { name: 'chromium', type: chromium, device: devices['Pixel 7'] },
  { name: 'webkit', type: webkit, device: devices['iPhone 15'] },
  {
    name: 'firefox',
    type: firefox,
    device: { viewport: { width: 412, height: 800 }, hasTouch: true, deviceScaleFactor: 2.6 },
  },
].filter((t) => !only.length || only.includes(t.name))

const STEP = 60 // px per wheel tick, like a thumb flick
const GL_ARGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']

for (const t of targets) {
  const browser = await t.type.launch({ args: t.name === 'chromium' ? GL_ARGS : [] })
  const ctx = await browser.newContext({ ...t.device, locale: 'en-US' })
  const page = await ctx.newPage()
  // Playwright resizes svh/lvh/dvh together, but a real phone keeps svh and lvh fixed and only dvh follows the address
  // bar. Model that by rewriting the CSS: svh = bar shown, lvh = bar hidden, dvh = the live viewport.
  const small = t.device.viewport.height,
    large = small + Math.round(small * 0.09)
  await page.route('**/*.css', async (route) => {
    const res = await route.fetch()
    const css = (await res.text())
      .replace(/(-?[\d.]+)svh/g, (_, n) => `${(n * small) / 100}px`)
      .replace(/(-?[\d.]+)lvh/g, (_, n) => `${(n * large) / 100}px`)
      .replace(/(-?[\d.]+)dvh/g, (_, n) => `${n}vh`)
    await route.fulfill({ response: res, body: css })
  })
  await page.addInitScript(() => {
    window.__m = { cls: 0, long: 0, worst: 0, samples: [] }
    try {
      new PerformanceObserver((l) =>
        l.getEntries().forEach((e) => !e.hadRecentInput && (window.__m.cls += e.value)),
      ).observe({ type: 'layout-shift', buffered: true })
      new PerformanceObserver((l) =>
        l.getEntries().forEach((e) => {
          window.__m.long++
          window.__m.worst = Math.max(window.__m.worst, e.duration)
        }),
      ).observe({ type: 'longtask', buffered: true })
    } catch {}
    const loop = () => {
      window.__m.samples.push([
        Math.round(performance.now()),
        Math.round(scrollY * 10) / 10,
        document.documentElement.scrollHeight,
      ])
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  })
  await page.goto(URL_, { waitUntil: 'networkidle' })
  await page.waitForTimeout(1500)
  await page.evaluate(() => {
    window.__m.samples.length = 0
    window.__m.cls = 0
  })

  const full = t.device.viewport.height
  const bar = Math.round(full * 0.09) // a phone's address bar is ~7-9% of the screen
  const total = await page.evaluate(() => document.documentElement.scrollHeight)
  let barShown = true
  for (let y = 0, i = 0; y < total - full; y += STEP, i++) {
    if (t.name === 'webkit')
      await page.evaluate((d) => scrollBy(0, d), STEP) // mobile WebKit has no wheel events
    else {
      await page.mouse.move(200, 400)
      await page.mouse.wheel(0, STEP)
    }
    // The address bar hides when you scroll down: the visible viewport grows by one bar height (and back on scroll up).
    if (i === 20 && barShown) {
      await page.setViewportSize({ width: t.device.viewport.width, height: full + bar })
      barShown = false
    }
    await page.waitForTimeout(16)
  }
  await page.setViewportSize({ width: t.device.viewport.width, height: full })
  await page.waitForTimeout(400)

  const r = await page.evaluate(() => {
    const s = window.__m.samples
    let back = 0,
      worstBack = 0,
      jumps = 0,
      worstJump = 0,
      grew = 0
    for (let i = 1; i < s.length; i++) {
      const d = s[i][1] - s[i - 1][1]
      if (d < -2) {
        back++
        worstBack = Math.min(worstBack, d)
      }
      if (d > 150) {
        jumps++
        worstJump = Math.max(worstJump, d)
      }
      if (s[i][2] !== s[i - 1][2]) grew++
    }
    return {
      back,
      worstBack,
      jumps,
      worstJump,
      heightChanges: grew,
      cls: +window.__m.cls.toFixed(4),
      long: window.__m.long,
      worstLong: Math.round(window.__m.worst),
    }
  })
  console.log(t.name.padEnd(9), JSON.stringify(r))
  await browser.close()
}
