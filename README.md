# Black Hole Explainer · ブラックホール解説

An interactive, layperson-friendly explanation of black holes. Scroll through a guided story, then
play in a sandbox where a real-time gravitational-lensing shader bends light around a black hole.

**Live:** https://vipulkumar90.github.io/black-hole-explainer/

![Dragging the light-bending slider in the sandbox: the disk flattens as gravity's grip on light is turned down to 0%, then wraps back over the shadow](docs/demo.gif)

| Story (desktop) | Story (phone) |
| --- | --- |
| ![The falling-in chapter on desktop: the live black hole beside the text and a tidal-stretch widget](docs/story-desktop.jpg) | ![The time-dilation chapter on a phone](docs/story-phone.jpg) |

The black hole on the home page is ray-traced live on your GPU (WebGL2). The shader bends every ray of light around a
non-rotating black hole, so you see the far side of the glowing disk wrapped over the top and under the bottom.
The gas moving toward you looks brighter (Doppler beaming), and a thin photon ring marks light that circled the hole.
Behind it is the real sky: the Milky Way with its nebulae and neighbour galaxies, and 21,000 real stars, all bent by the hole.

## What you can explore
- What a black hole is (escape velocity) and how one forms, with an interactive widget in every chapter
- The event horizon: how small Earth or the Sun would have to be to become a black hole
- Gravitational lensing and the glowing accretion disk, rendered live on the GPU
- A disk full of threads, dark lanes, knots and drifting sparks. Its detail is painted once and then only looked up, and each light ray is solved in the angle round the hole, so a picture takes about a sixth of the GPU time it used to
- Time dilation: how much slower your clock ticks near the edge
- Spaghettification, real black holes (Sgr A*, M87*, GW150914), Hawking radiation, and common myths
- A **Lab** of small experiments: a **light-ray lab** (aim rays and fire a beam past a black hole: which escape, loop or are swallowed), an **Einstein ring** toy (line a galaxy up behind a lens), **two black holes merge** (hear and see a chirp like LIGO's GW150914), a **scale ladder** (horizon size from planet to giant) and **spin and the shadow** (the exact outline of a spinning black hole's shadow)
- Tap-for-definition glossary terms, a 9-question **quiz**, and a **sources and credits** page (what is measured, what is simplified)
- A free **sandbox** to fly around the black hole, turn gravity's grip on light up and down, and **feed it a star** (watch a star stretch into a teardrop, tear into a long glowing ribbon, crash into itself and settle into the disk)
- **Fall in**: a 45-second first-person dive through the horizon to just short of the centre, with the bent sky, the colour shift and the clocks worked out for a free fall

| Light-ray lab | Einstein ring | Merger chirp |
| --- | --- | --- |
| ![The light-ray lab: a beam of rays bent past a black hole, coloured by what happens to each](docs/lab-rays.jpg) | ![An Einstein ring: a galaxy behind a lens, stretched into arcs](docs/lab-ring.jpg) | ![The merger lab: two black holes spiralling in above the growing waveform](docs/lab-merger.jpg) |

## The sandbox
Open **Sandbox** in the top bar to get the black hole to yourself:

| Sandbox (desktop) | Sandbox (phone) |
| --- | --- |
| ![The sandbox on desktop: the lensed disk wrapped over and under the shadow beside the controls for light bending, picture quality and look](docs/sandbox-desktop.jpg) | ![The sandbox on a phone: the black hole fills the stage with the controls in a bottom sheet](docs/sandbox-phone.jpg) |

- **Drag** to orbit, including underneath the disk and over its pole, where the disk shows face-on.
- **Pinch or scroll** to zoom (one wheel notch is a gentle step on any mouse or trackpad), and **double-tap or double-click** to reset. Keyboard: arrow keys orbit, `+`/`−` zoom, `0` resets.
- The **Light bending** slider scales how strongly gravity bends light. At 0% light travels straight: the disk
  is a flat ring and the shadow shrinks to the real event horizon. Turn it up and the far side lifts over the top;
  past about two thirds, light can orbit and the photon ring appears.
- **Feed it a star** plays a 37-second show made from a recorded gas simulation: one violent tear, a ribbon that wraps round the hole and hits itself, and a disk that flares as it is fed. Star and gas are drawn inside the ray tracer, so both are truly bent and doubled by the hole's gravity. The camera moves with the show until you touch it. The star is about five times as wide as the black shadow. It is a model: the star is far too heavy next to its hole, and time is sped up.
- **Fall in** puts you in the camera for 45 seconds. Drag or use the arrow keys to look around; double-tap, `0` or Home looks ahead again. A readout shows the distance, the time left to the centre around Sgr A*, and how fast you and a far-away friend see each other's watches. Gravity stays at its real strength during the dive.
- **Save a picture** downloads a PNG at phone-wallpaper, wide or square size, made on demand at full quality.
- **Picture quality** (Saver / Auto / High) and **Look** (Real / Cinematic), both remembered. Saver draws about a third of the pixels, at most 30 times a second, and also covers the story pages; Auto draws at your screen's native sharpness and eases detail while you move; High adds a 2×2 jittered redraw once the view is still, plus a gentle bloom and sharpen pass, at the cost of battery. Cinematic is the film-style even glow, not the real Doppler brightness asymmetry.
- An optional **soft hum** (off by default, remembered; space itself is silent, so it is made up) rises as you move the camera.

Available in **English and 日本語**, in **light and dark** mode, and built for **phone, tablet and
desktop** with touch controls (drag to orbit, pinch to zoom).

## How "Feed it a star" works
![Four moments of the show: a giant star stretched beside the black hole, torn into a ribbon of gas, the ribbon winding round and hitting itself, and the bright disk it leaves](docs/star-show.jpg)

- `src/physics/tdeSph.ts` is a small gas simulation (smoothed particle hydrodynamics) with Paczyński-Wiita gravity for the hole, the star's own gravity, pressure and shocks. Tests check that a lone star stays in balance, and that angular momentum is conserved and energy never grows while the star is torn.
- It is too slow to run live, so `node scripts/bake-tde.mjs` records it once (10,000 particles, about 15 to 20 minutes) into `src/assets/tde.bin`, 3.7 MB, which is downloaded on the first press. A gravity tree (Barnes-Hut) and separate short steps for the hole's pull keep that affordable. The particles act as guides: the GPU draws a soft body and three fine strands for each, 40,000 streaks in all.
- `src/scene/tde/` plays the recording back: the GPU paints the gas into a map seen from above, and a second copy of the scene shader reads that map along each bent light ray. The other pages never load any of it.
- Visitors who prefer reduced motion step through five still pictures instead.
- **Computed:** gravity, gas pressure, shocks, light bending, Doppler shift. **Made up:** the star's weight, a tight orbit, colours, the fine strands in the gas, and a drag that makes the gas sink in quickly. The usual disk is faded out so the star can be seen. The page says this in both languages.

## How "Fall in" works
![Four moments of the dive: the disk spreading out below, the black circle growing, the horizon with half the view still sky, and the sky as a bright band near the centre](docs/fall-in.jpg)

- The camera falls freely from rest far away into a non-rotating black hole. `src/physics/infall.ts` has the closed forms (infall speed, edge of the black circle, time left, the two clock rates), and tests compare the edge with a small ray tracer.
- A third copy of the scene shader traces each pixel's light ray backwards in the falling camera's frame, which stays well behaved through the horizon. Light from outside is shifted redder and dimmer, or bluer and brighter, by the fall.
- The black circle does not swallow the whole view. It is 42° in radius at the horizon and approaches half the view at the centre, so near the end the outside sky is a bright band around you.
- Visitors who prefer reduced motion step through still pictures instead.
- **Computed:** light bending, colour shift, clocks. **Made up:** toned-down colours and brightness, a time scale that is not the real one, a smooth start from your own camera, and no radiation. Sources: Andrew Hamilton, JILA, [Inside Black Holes](https://jila.colorado.edu/~ajsh/insidebh/schw.html).

## The real sky
![Four directions round the black hole: the bright core of the Milky Way bent under the disk, a full ring of Milky Way, the Andromeda galaxy bent into two arcs, and the dim outer Milky Way](docs/sky.jpg)

- `scripts/sky/build_sky.py` makes the sky files once from two open sources: the all-sky photo by [ESO/S. Brunier](https://www.eso.org/public/images/eso0932a/) and the [HYG star database](https://github.com/astronexus/HYG-Database). It lines the photo up with the star catalogue and takes its stars out.
- The shader looks the photo up along each bent ray, so clouds and galaxies smear into arcs. Stars are points, so they are drawn separately and stay sharp.
- It is the sky seen from Earth. The faintest stars are invented, and the colours are those of a long-exposure photo.
- About 0.3 MB in total; phones load a smaller photo.

## Known limits and what is next
- "Feed it a star" is a scale model: a realistic mass ratio, half of the gas escaping, and black hole spin are future work.
- The show has not been timed on a wide range of phones yet.
- The black hole in the live scene is non-rotating (spin appears in the Lab's shadow outline only).

## Tech
React · TypeScript · Vite · WebGL2 + GLSL (no 3D library) · react-i18next · react-router · self-hosted fonts (Fontsource) · Vitest · Playwright (smoke tests, three engines) · Web Workers · GitHub Pages

## How the code is organised
```
src/
├── main.tsx, App.tsx      entry point and app shell (router, top bar, footer)
├── pages/                 StoryPage (scrolling explainer), SandboxPage, LabPage + one page per experiment, QuizPage, SourcesPage
├── chapters/              one component per chapter: text plus an interactive widget
├── components/            UI pieces: TopBar, ChapterRail, ChapterSheet, Glossary, toggles, SceneBackdrop
│   ├── widgets/           shared chapter widgets: Slider, Picker, Meter, Clocks, ScenePanel, number formatting
│   └── lab/               the Lab experiments (RayLab, RingLab, MergerLab, ScaleLab, SpinLab), each with a pure, tested model
├── scene/                 the black hole renderer
│   ├── blackhole.frag.glsl   GPU shader: traces each pixel's light ray around the black hole (anti-aliased edges, film look)
│   ├── disk.frag.glsl        Paints the disk's threads, lanes and knots once, into a texture the scene looks up
│   ├── BlackHoleRenderer.ts  WebGL2 setup, animation loop, adaptive quality, pause/resume, context loss, photo snapshot
│   ├── postfx.ts, quality.ts bloom and sharpen pass; pure quality helpers (render scale, refinement guard)
│   ├── tde/                  the "Feed it a star" show: recording format and loading, timeline and camera, gas map
│   ├── fall/                 the "Fall in" dive: its timeline and camera path
│   ├── sky/                  loads the photo of the sky and the star catalogue
│   ├── camera.ts             orbit camera math (limits, zoom, smooth easing), unit-tested
│   ├── useOrbitControls.ts   drag / pinch / wheel / keyboard controls for the sandbox
│   └── view.ts               camera framing shared by the shader and the HTML callouts
├── physics/               pure, unit-tested formulas (horizon, time dilation, tides, Hawking, light rays, lensing, chirp, Kerr shadow, the tdeSph gas simulation…)
├── content/               chapter order and scene states, the quiz, cited facts and sources
├── locales/               all text, in English (en.json) and Japanese (ja.json)
├── i18n/, theme/, hooks/  language setup, light/dark theme, active-chapter tracking
└── styles/                design tokens (colours, type scale, spacing) and global CSS
```
Every source file starts with a short comment explaining what it does and how it fits in.

## Run locally
```bash
npm install
npm run dev      # http://localhost:5173/black-hole-explainer/
npm test         # unit tests (physics, tidal-disruption show, renderer helpers, formatting, quiz, translations)
npm run test:mobile   # phone scroll check in Chromium/WebKit/Firefox (needs `npm run preview` running)
npm run test:smoke   # browser check of the star, the dive, Lab, photo mode and Japanese pages (BROWSER=webkit|firefox to switch engine)
npm run build    # production build into dist/
```

Tip: add `?debug` to the address (e.g. `/#/?debug`) to see the render size and frame rate on screen.

## License
Code: MIT. `src/assets/sky-*.webp` are adapted from a photo by ESO/S. Brunier ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)); `src/assets/stars.bin` is adapted from the HYG database by David Nash ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), and stays under it). Images of real black holes are credited to their sources on the site's Sources page.
