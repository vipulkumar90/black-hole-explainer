# Black Hole Explainer · ブラックホール解説

An interactive, layperson-friendly explanation of black holes. Scroll through a guided story, then
play in a sandbox where a real-time gravitational-lensing shader bends light around a black hole.

**Live:** https://vipulkumar90.github.io/black-hole-explainer/

> 🚧 Work in progress. The live black hole render and the page layout are done; the chapters are being built one by one.

The black hole on the home page is ray-traced live on your GPU (WebGL2). The shader bends every ray of light around a
non-rotating black hole, so you see the far side of the glowing disk wrapped over the top and under the bottom.
The gas moving toward you looks brighter (Doppler beaming), and a thin photon ring marks light that circled the hole.

## What you'll be able to explore
- What a black hole is (escape velocity) and how one forms
- The event horizon: how small Earth or the Sun would have to be to become a black hole
- Gravitational lensing and the glowing accretion disk, rendered live on the GPU
- Time dilation: how much slower your clock ticks near the edge
- Spaghettification, real black holes (Sgr A*, M87*), Hawking radiation, and common myths
- A free **sandbox** with mass, distance and camera controls

Available in **English and 日本語**, in **light and dark** mode, and built for **phone, tablet and
desktop** with touch controls (drag to orbit, pinch to zoom).

## Tech
React · TypeScript · Vite · Three.js / React Three Fiber · GLSL · GSAP · react-i18next · GitHub Pages

## Run locally
```bash
npm install
npm run dev      # http://localhost:5173/black-hole-explainer/
npm run build    # production build into dist/
```

## License
Code: MIT. Images of real black holes are credited to their sources on the site's Sources page.
