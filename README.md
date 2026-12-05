# Black Hole Explainer · ブラックホール解説

An interactive, layperson-friendly explanation of black holes. Scroll through a guided story, then
play in a sandbox where a real-time gravitational-lensing shader bends light around a black hole.

**Live:** https://vipulkumar90.github.io/black-hole-explainer/

![Dragging the light-bending slider in the sandbox: the disk flattens as gravity's grip on light is turned down, then wraps back over the shadow](docs/demo.gif)

| Story (desktop) | Story (phone) |
| --- | --- |
| ![The falling-in chapter on desktop: the live black hole beside the text and a tidal-stretch widget](docs/story-desktop.jpg) | ![The time-dilation chapter on a phone](docs/story-phone.jpg) |

The black hole on the home page is ray-traced live on your GPU (WebGL2). The shader bends every ray of light around a
non-rotating black hole, so you see the far side of the glowing disk wrapped over the top and under the bottom.
The gas moving toward you looks brighter (Doppler beaming), and a thin photon ring marks light that circled the hole.

## What you can explore
- What a black hole is (escape velocity) and how one forms, with an interactive widget in every chapter
- The event horizon: how small Earth or the Sun would have to be to become a black hole
- Gravitational lensing and the glowing accretion disk, rendered live on the GPU
- Time dilation: how much slower your clock ticks near the edge
- Spaghettification, real black holes (Sgr A*, M87*, GW150914), Hawking radiation, and common myths
- A **Lab** of small experiments: a **light-ray lab** (aim rays and fire a beam past a black hole: which escape, loop or are swallowed), an **Einstein ring** toy (line a galaxy up behind a lens), **two black holes merge** (hear and see a chirp like LIGO's GW150914), a **scale ladder** (horizon size from planet to giant) and **spin and the shadow** (the exact outline of a spinning black hole's shadow)
- Tap-for-definition glossary terms, a 9-question **quiz**, and a **sources and credits** page (what is measured, what is simplified)
- A free **sandbox** to fly around the black hole, turn gravity's grip on light up and down, and **feed it a star** (watch a Sun-like star get stretched and torn apart)

| Light-ray lab | Einstein ring | Merger chirp |
| --- | --- | --- |
| ![The light-ray lab: a beam of rays bent past a black hole, coloured by what happens to each](docs/lab-rays.jpg) | ![An Einstein ring: a galaxy behind a lens, stretched into arcs](docs/lab-ring.jpg) | ![The merger lab: two black holes spiralling in above the growing waveform](docs/lab-merger.jpg) |

## The sandbox
Open **Sandbox** in the top bar to get the black hole to yourself:
- **Drag** to orbit, including underneath the disk and over its pole, where the disk shows face-on.
- **Pinch or scroll** to zoom, and **double-tap or double-click** to reset. Keyboard: arrow keys orbit, `+`/`−` zoom, `0` resets.
- The **Light bending** slider scales how strongly gravity bends light. At 0% light travels straight: the disk
  is a flat ring and the shadow shrinks to the real event horizon. Turn it up and the far side lifts over the top;
  past about two thirds, light can orbit and the photon ring appears.
- **Feed it a star** runs a particle simulation of a star on a tight orbit being eaten over four close passes: a narrow stream of gas leaves the side facing the hole, the star shrinks until it is gone, most of the gas falls in and the rest melts into the disk. The hole's gravity, the star's own gravity and the tides are computed; the gas release, collisions, heating, the tightening orbit and the star's heavy mass are made up, and time is sped up. It resembles the repeating partial disruptions seen in nature. The star is a scale model (about 1.5 times the shadow's size), not to scale, and exists only while this runs.
- **Save a picture** downloads a PNG at phone-wallpaper, wide or square size, made on demand at full quality.
- **Picture quality** (Auto / High) and **Look** (Real / Cinematic), both remembered. High is sharper and redraws detail when the view is still, at the cost of battery. Cinematic is the film-style even glow, not the real Doppler brightness asymmetry.
- An optional **soft hum** (off by default, remembered; space itself is silent, so it is made up) rises as you move the camera.

Available in **English and 日本語**, in **light and dark** mode, and built for **phone, tablet and
desktop** with touch controls (drag to orbit, pinch to zoom).

## Tech
React · TypeScript · Vite · WebGL2 + GLSL (no 3D library) · react-i18next · react-router · self-hosted fonts (Fontsource) · Vitest · GitHub Pages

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
│   ├── blackhole.frag.glsl   GPU shader: traces each pixel's light ray around the black hole
│   ├── BlackHoleRenderer.ts  WebGL2 setup, animation loop, adaptive quality, pause/resume, context loss
│   ├── camera.ts             orbit camera math (limits, zoom, smooth easing), unit-tested
│   ├── useOrbitControls.ts   drag / pinch / wheel / keyboard controls for the sandbox
│   └── view.ts               camera framing shared by the shader and the HTML callouts
├── physics/               pure, unit-tested formulas (horizon, time dilation, tides, Hawking, light rays, lensing, chirp, Kerr shadow…)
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
npm test         # unit tests (physics, formatting, quiz, translations)
npm run test:mobile   # phone scroll check in Chromium/WebKit/Firefox (needs `npm run preview` running)
npm run test:smoke   # browser check of the star, Lab, photo mode and Japanese pages (BROWSER=webkit|firefox to switch engine)
npm run build    # production build into dist/
```

Tip: add `?debug` to the address (e.g. `/#/?debug`) to see the render size and frame rate on screen.

## License
Code: MIT. Images of real black holes are credited to their sources on the site's Sources page.
