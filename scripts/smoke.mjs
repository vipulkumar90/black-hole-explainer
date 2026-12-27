/**
 * Browser smoke test (dev tool): drives the built site (npm run build && npm run preview) through the interactive
 * features and fails loudly on any wrong state or console error. Usage: node scripts/smoke.mjs [url]
 * Covers: story + chapter jump, sandbox "Feed it a star" (start, Stop, run to the end, reduced-motion stills),
 * "Fall in" (start, Stop, reduced-motion stills), the Lab hub, the light-ray lab (drag, slider, beam, challenges), and each page in Japanese. Add a check per new feature.
 */
import { chromium, devices, firefox, webkit } from 'playwright'

const BASE = process.argv[2] ?? 'http://localhost:4173/black-hole-explainer/'
// BROWSER=chromium|webkit|firefox picks the engine (default chromium)
const engine = { chromium, webkit, firefox }[process.env.BROWSER ?? 'chromium']
if (!engine) throw new Error('BROWSER must be chromium, webkit or firefox')
const browser = await engine.launch(
  engine === chromium
    ? { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }
    : {},
)
let failures = 0
const errors = []
const check = (name, ok, extra = '') => {
  if (!ok) failures++
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : extra)
}
const newPage = async (opts = {}) => {
  const ctx = await browser.newContext({
    ...(opts.device ?? { viewport: { width: 1280, height: 800 } }),
    reducedMotion: opts.reduced ? 'reduce' : 'no-preference',
    locale: opts.lang ?? 'en-US',
  })
  await ctx.addInitScript(
    (l) => {
      localStorage.setItem('bhx-lang', l)
      localStorage.setItem('bhx-theme', 'dark')
    },
    opts.lang === 'ja' ? 'ja' : 'en',
  )
  const page = await ctx.newPage()
  page.setDefaultTimeout(180000) // software GL (no real GPU) draws the new native-size post-processed frames slowly
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()))
  return page
}
const text = async (p, sel) => ((await p.locator(sel).first().textContent()) ?? '').trim()

// ---- story: chapter jump keeps focus on the heading, no overflow
{
  const p = await newPage({ device: devices['Pixel 7'] })
  await p.goto(BASE, { waitUntil: 'networkidle' })
  check('story: no horizontal overflow', !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
  await p.evaluate(() => document.getElementById('ch-lensing').scrollIntoView())
  await p.waitForTimeout(1500)
  check(
    'story: peek strip shows while reading a chapter on a phone',
    await p.evaluate(() => !!document.querySelector('.scene--peek')),
  )
}

// ---- sandbox: one mouse-wheel notch is a small zoom step (regression: it used to jump to the end of the range)
{
  const p = await newPage()
  await p.goto(BASE + '#/sandbox', { waitUntil: 'networkidle' })
  const dist = async () => {
    const t = await p.evaluate(() => document.querySelector('.readouts dd')?.textContent ?? '')
    return parseFloat(t.replace(/[^\d.]/g, ''))
  }
  // wait until the readout stops changing (slow software rendering can delay the frame that applies the zoom)
  const settle = async (from = NaN) => {
    let last = -1
    for (let i = 0; i < 60; i++) {
      await p.waitForTimeout(150)
      const d = await dist()
      if (d === last && d !== from) return d // stable, and (when given) moved away from the old value
      last = d
    }
    return last
  }
  const stage = p.locator('.sandbox__view')
  await stage.hover()
  const start = await dist()
  for (const [delta, mode] of [
    [100, 'px'],
    [120, 'px'],
    [400, 'px'],
    [3, 'lines'],
  ]) {
    await p.evaluate(() => document.querySelector('.sandbox__reset')?.click())
    const before = await settle()
    await p.evaluate(
      ([d, m]) => {
        document
          .querySelector('.sandbox__view')
          .dispatchEvent(
            new WheelEvent('wheel', { deltaY: d, deltaMode: m === 'lines' ? 1 : 0, bubbles: true, cancelable: true }),
          )
      },
      [delta, mode],
    )
    const after = await settle(before)
    check(
      `wheel: one ${delta} ${mode} event changes the distance by under 15%`,
      after > before && after / before < 1.15,
      `${before} to ${after}`,
    )
  }
  // a burst of 30 events in one frame is still bounded
  await p.evaluate(() => document.querySelector('.sandbox__reset')?.click())
  const b0 = await settle()
  await p.evaluate(() => {
    const el = document.querySelector('.sandbox__view')
    for (let i = 0; i < 30; i++)
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }))
  })
  const b1 = await settle(b0)
  check(
    'wheel: a burst of 30 events in one frame moves at most 13%',
    b1 / b0 < 1.13 && b1 > b0,
    `${b0} to ${b1} (start ${start})`,
  )
  await p.close()
}

// ---- sandbox: Feed it a star
{
  const p = await newPage()
  await p.goto(BASE + '#/sandbox', { waitUntil: 'networkidle' })
  const btn = p.locator('.sandbox__star-btn')
  check('star: button says "Feed it a star"', (await btn.textContent()) === 'Feed it a star')
  await btn.click()
  // the button flips to Stop and a caption appears at once; wait for it (a fixed pause is too short on slow software GL)
  await p
    .waitForFunction(
      () =>
        document.querySelector('.sandbox__star-btn')?.textContent === 'Stop' &&
        (document.querySelector('.sandbox__star-note')?.textContent ?? '').length > 5,
      undefined,
      { timeout: 60000 },
    )
    .catch(() => {})
  check(
    'star: while running the button says Stop and a caption shows',
    (await btn.textContent()) === 'Stop' && (await text(p, '.sandbox__star-note')).length > 5,
  )
  // Stop from inside the page: Playwright's own click waits for a slow software-GL page to settle, long enough for the
  // 37 s show to finish by itself, which would show the result text instead of an empty caption
  await btn.evaluate((el) => el.click())
  // wait for the caption to clear (a fixed pause is too short on a slow software-GL page)
  await p
    .waitForFunction(() => (document.querySelector('.sandbox__star-note')?.textContent ?? '') === '', undefined, {
      timeout: 60000,
    })
    .catch(() => {})
  check(
    'star: Stop clears the caption (no result text for a run that was cut short)',
    (await text(p, '.sandbox__star-note')) === '' && (await btn.textContent()) === 'Feed it a star',
  )
  await btn.click()
  // the show lasts 37 s; a slow software-GL engine may need longer, so wait for the result text
  await p
    .waitForFunction(
      () => /horizon radii/.test(document.querySelector('.sandbox__star-note')?.textContent ?? ''),
      null,
      { timeout: 300000 }, // software GL draws it at well under 1 fps
    )
    .catch(() => {})
  const note = await text(p, '.sandbox__star-note')
  check('star: a full run ends with the explanation (about 9 horizon radii)', /about 9 horizon radii/.test(note), note)
  check('star: still a working button afterwards', (await btn.textContent()) === 'Feed it a star')
}
{
  // the recording cannot be downloaded: say so, and work again once it can
  const p = await newPage()
  const seen = errors.length
  await p.route('**/tde-*.bin', (r) => r.abort())
  await p.goto(BASE + '#/sandbox', { waitUntil: 'networkidle' })
  const btn = p.locator('.sandbox__star-btn')
  await btn.click()
  await p.getByText('could not be loaded').waitFor()
  check(
    'star: a failed download is explained and the button comes back',
    (await btn.textContent()) === 'Feed it a star',
  )
  errors.length = seen // the browser logs the blocked request itself
  await p.unroute('**/tde-*.bin')
  await btn.click()
  await p.waitForTimeout(3000)
  check('star: trying again works', (await btn.textContent()) === 'Stop')
}
{
  const p = await newPage({ reduced: true })
  await p.goto(BASE + '#/sandbox', { waitUntil: 'networkidle' })
  const btn = p.locator('.sandbox__star-btn')
  const seen = []
  for (let i = 0; i < 6; i++) {
    await btn.click()
    await p.waitForTimeout(300)
    seen.push(await text(p, '.sandbox__star-btn'))
  }
  check(
    'star (reduced motion): five "Next step" stills then back to the start',
    seen.slice(0, 5).every((s) => s === 'Next step') && seen[5] === 'Feed it a star',
    seen.join(' | '),
  )
}

// ---- sandbox: Fall in
{
  const p = await newPage()
  await p.goto(BASE + '#/sandbox', { waitUntil: 'networkidle' })
  const btn = p.locator('.sandbox__fall-btn')
  check('fall: button says "Fall in"', (await btn.textContent()) === 'Fall in')
  await btn.click()
  await p
    .locator('.sandbox__live')
    .waitFor({ timeout: 60000 })
    .catch(() => {})
  check(
    'fall: while falling the button says Stop, the star button is gone and gravity is locked',
    (await btn.textContent()) === 'Stop' &&
      (await p.locator('.sandbox__star-btn').count()) === 0 &&
      (await p.locator('#gravity').isDisabled()),
  )
  await btn.evaluate((el) => el.click())
  await p
    .locator('.sandbox__live')
    .waitFor({ state: 'detached', timeout: 60000 })
    .catch(() => {})
  check(
    'fall: Stop brings both buttons back with no result text',
    (await btn.textContent()) === 'Fall in' &&
      (await p.locator('.sandbox__star-btn').count()) === 1 &&
      (await text(p, '.sandbox__star-note')) === '',
  )
}
{
  const p = await newPage({ reduced: true })
  await p.goto(BASE + '#/sandbox', { waitUntil: 'networkidle' })
  const btn = p.locator('.sandbox__fall-btn')
  const seen = []
  // six stills (one per phase), and one more press ends the dive
  for (let i = 0; i < 7; i++) {
    await btn.click()
    await p.waitForTimeout(300)
    seen.push(await text(p, '.sandbox__fall-btn'))
  }
  check(
    'fall (reduced motion): six "Next step" stills then the result',
    seen.slice(0, 6).every((s) => s === 'Next step') &&
      seen[6] === 'Fall in' &&
      /28 seconds/.test(await text(p, '.sandbox__star-note')),
    seen.join(' | '),
  )
}

// ---- lab
{
  // A desktop-size viewport: Playwright's mobile emulation does not deliver mouse drags in WebKit and Firefox, and what is
  // tested here is the page's own logic (the phone layout is covered by the overflow checks below).
  const p = await newPage()
  await p.goto(BASE + '#/lab', { waitUntil: 'networkidle' })
  check('lab: hub lists the light-ray lab', (await p.locator('.lab__card').count()) >= 1)
  await p.locator('.lab__card').first().click()
  await p.waitForURL(/lab\/rays/)
  await p.waitForTimeout(800) // let the lazy page and its layout settle before measuring
  await p.locator('.raylab__canvas').scrollIntoViewIfNeeded()
  const box = await p.locator('.raylab__canvas').boundingBox()
  await p.mouse.move(box.x + box.width / 2, box.y + box.height * 0.2)
  await p.mouse.down()
  await p.mouse.move(box.x + box.width / 2, box.y + box.height * 0.5, { steps: 6 })
  await p.mouse.up()
  await p.waitForTimeout(200) // React flushes updates from fast pointer moves a moment later (seen in WebKit)
  check(
    'lab: dragging to the centre line aims into the hole (swallowed)',
    /Swallowed/.test(await text(p, '.raylab__outcome')),
  )
  await p.locator('#raylab-aim').fill('3')
  check(
    'lab: aim 3 bends about 98 degrees',
    /98°/.test(await text(p, '.raylab__outcome')),
    await text(p, '.raylab__outcome'),
  )
  const dark = () =>
    p.locator('.raylab__canvas').evaluate((c) => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 300) n++
      return n
    })
  const before = await dark()
  await p.locator('.raylab__actions .btn').first().click()
  await p.waitForTimeout(1800)
  check(
    'lab: firing the beam draws many more bright pixels',
    (await dark()) > before * 2,
    `${before} -> ${await dark()}`,
  )
  await p.locator('#raylab-aim').fill('2.65')
  await p.locator('#raylab-aim').fill('8')
  await p.waitForTimeout(300) // let the last state update land
  const done = await p.locator('.raychallenges__list li.is-done').count()
  check('lab: the three challenges complete', done === 3, `done=${done}`)
}

// ---- sandbox: photo mode saves a real PNG of the chosen size
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  await p.goto(BASE + '#/sandbox', { waitUntil: 'networkidle' })
  await p.waitForTimeout(1500)
  await p.locator('.photo select').selectOption('square')
  const [dl] = await Promise.all([
    p.waitForEvent('download', { timeout: 240000 }), // software GL can need minutes for a 1080 px frame
    // click inside the page: Playwright's own click waits on a page that is busy drawing and times out after 30 s
    p.locator('.photo .sandbox__reset').evaluate((el) => el.click(), undefined, { timeout: 240000 }),
  ])
  const stream = await dl.createReadStream()
  const chunks = []
  for await (const c of stream) chunks.push(c)
  const png = Buffer.concat(chunks)
  check('photo: a PNG file was downloaded', png.subarray(1, 4).toString() === 'PNG')
  check(
    'photo: it is 1080 x 1080',
    png.readUInt32BE(16) === 1080 && png.readUInt32BE(20) === 1080,
    `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`,
  )
}

// ---- sandbox: picture quality + look controls (labels EN/JA, persist across reload, toggling is error-free)
for (const lang of ['en', 'ja']) {
  const p = await newPage({ lang })
  p.setDefaultTimeout(240000) // High quality at native size can block a software-GL page for a long time
  await p.goto(BASE + '#/sandbox', { waitUntil: 'networkidle' })
  const before = errors.length
  const labels = lang === 'en' ? ['Picture quality', 'High', 'Cinematic'] : ['画質', '高画質', 'シネマ風']
  const body = await p.evaluate(() => document.querySelector('.prefs')?.textContent ?? '')
  check(
    `prefs ${lang}: controls and labels present`,
    labels.every((l) => body.includes(l)),
    body.slice(0, 80),
  )
  const q = p.locator('input[name="bhx-quality"][value="high"]')
  const l = p.locator('input[name="bhx-look"][value="cinematic"]')
  check(
    `prefs ${lang}: defaults are Auto and Real`,
    (await p.locator('input[name="bhx-quality"][value="auto"]').isChecked()) &&
      (await p.locator('input[name="bhx-look"][value="real"]').isChecked()),
  )
  await q.check({ force: true })
  await l.check({ force: true })
  await p.waitForTimeout(800)
  const stored = await p.evaluate(() => [localStorage.getItem('bhx-quality'), localStorage.getItem('bhx-look')])
  check(`prefs ${lang}: saved to bhx- keys`, stored[0] === 'high' && stored[1] === 'cinematic', String(stored))
  await p.reload({ waitUntil: 'networkidle' })
  check(`prefs ${lang}: remembered after reload`, (await q.isChecked()) && (await l.isChecked()))
  await p.locator('input[name="bhx-quality"][value="low"]').check({ force: true })
  check(`prefs ${lang}: Saver is saved`, (await p.evaluate(() => localStorage.getItem('bhx-quality'))) === 'low')
  await p.locator('input[name="bhx-quality"][value="auto"]').check({ force: true })
  await p.locator('input[name="bhx-look"][value="real"]').check({ force: true })
  // the old 'Show a star' switch is gone: the star exists only while Feed it a star runs
  check(
    `prefs ${lang}: no always-on star switch`,
    (await p.getByRole('switch', { name: /Show a star|星を表示/ }).count()) === 0,
  )
  await p.waitForTimeout(500)
  check(`prefs ${lang}: toggling raised no errors`, errors.length === before, errors.slice(before).join(' ; '))
}

// ---- lab: Einstein ring
{
  const p = await newPage({ device: devices['Pixel 7'] })
  await p.goto(BASE + '#/lab/ring', { waitUntil: 'networkidle' })
  await p.locator('#ring-x').fill('0')
  await p.locator('#ring-y').fill('0')
  check('ring: lined up says full ring', /full ring/.test(await text(p, '.ringlab__outcome')))
  await p.locator('#ring-x').fill('2')
  check('ring: far off says barely bent', /hardly bent|Far from/.test(await text(p, '.ringlab__outcome')))
  const lit = () =>
    p.locator('.ringlab__canvas').evaluate((c) => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 120) n++
      return n
    })
  check('ring: the picture has lit pixels', (await lit()) > 20)
}

// ---- lab: merger (sound is stubbed: we check that a buffer of the right length is started only when Play is pressed)
{
  const ctx = await browser.newContext({ ...devices['Pixel 7'] })
  await ctx.addInitScript(() => {
    window.__starts = 0
    const Orig = window.AudioContext
    window.__noAudio = !Orig // some test engines (Playwright WebKit) have no audio: the lab must still play its picture
    if (Orig)
      window.AudioContext = class extends Orig {
        createBufferSource() {
          const s = super.createBufferSource()
          const st = s.start.bind(s)
          s.start = (...a) => (window.__starts++, st(...a))
          return s
        }
      }
  })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  await p.goto(BASE + '#/lab/merger', { waitUntil: 'networkidle' })
  await p.waitForTimeout(500)
  check('merger: no sound before Play', (await p.evaluate(() => window.__starts)) === 0)
  await p.locator('.mergerlab__controls .btn').click()
  // wait (up to 8 s) for the 0.26 s signal to finish: a busy machine can be slow
  await p
    .waitForFunction(
      () => /again/i.test(document.querySelector('.mergerlab__controls .btn')?.textContent ?? ''),
      null,
      { timeout: 8000 },
    )
    .catch(() => {})
  const noAudio = await p.evaluate(() => window.__noAudio)
  check(
    'merger: Play starts exactly one sound (when the engine has audio) and ends on "Play again"',
    (noAudio || (await p.evaluate(() => window.__starts)) === 1) &&
      /again/.test(await text(p, '.mergerlab__controls .btn')),
  )
  await p.locator('#merger-time').fill('230')
  check(
    'merger: scrubbing past the merger describes the ringdown',
    /struck bell|rings/.test(await text(p, '.mergerlab__caption')),
  )
}

// ---- lab: scale ladder
{
  const p = await newPage({ device: devices['Pixel 7'] })
  await p.goto(BASE + '#/lab/scale', { waitUntil: 'networkidle' })
  await p.locator('.scalelab__preset').nth(1).click() // the Sun's mass
  check(
    "scale: the Sun's horizon reads about 3 km",
    /2\.95 km|2,95\d? km|2\.95/.test(await text(p, '.readouts')),
    await text(p, '.readouts'),
  )
  await p.locator('.scalelab__preset').nth(3).click() // M87*
  check(
    'scale: M87* is thinner than water',
    /thinner than water/.test(await text(p, '.readouts')),
    await text(p, '.readouts'),
  )
}

// ---- lab: spin and the shadow
{
  const p = await newPage({ device: devices['Pixel 7'] })
  await p.goto(BASE + '#/lab/spin', { waitUntil: 'networkidle' })
  await p.locator('#spin-a').fill('0')
  check('spin: no spin says round shadow', /perfectly round/.test(await text(p, '.spinlab__sentence')))
  await p.locator('#spin-a').fill('0.998')
  check(
    'spin: fast spin says shifted and the horizon is about 0.53 r_s',
    /shifted/.test(await text(p, '.spinlab__sentence')) && /0\.53 r_s/.test(await text(p, '.readouts')),
    await text(p, '.readouts'),
  )
}

// ---- Japanese pages render and do not overflow
{
  const p = await newPage({ device: devices['iPhone 15'], lang: 'ja' })
  for (const route of [
    '',
    '#/sandbox',
    '#/lab',
    '#/lab/rays',
    '#/lab/ring',
    '#/lab/merger',
    '#/lab/scale',
    '#/lab/spin',
    '#/quiz',
    '#/sources',
  ]) {
    await p.goto(BASE + route, { waitUntil: 'networkidle' })
    check(
      `ja ${route || '#/'}: no overflow`,
      !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)),
    )
  }
}

check('no console or page errors', errors.length === 0, errors.slice(0, 3).join(' ; '))
await browser.close()
process.exit(failures ? 1 : 0)
